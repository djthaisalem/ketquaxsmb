import { circularBlockInterval } from './research-statistics.mjs';
import pool from './db.mjs';

const DAY = 24 * 60 * 60 * 1000;
const TRAIN_DAYS = 540;
const EMBARGO_DAYS = 7;
const MIN_TRAIN_DAYS = 180;
const TOP_K = 5;
const percent = (value) => Math.round(Number(value || 0) * 1000) / 10;
const decimal = (value) => Math.round(Number(value || 0) * 1000) / 1000;
const addDays = (date, days) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY).toISOString().slice(0, 10);

const configurations = [
  { key: 'stable', name: 'Ổn định', baseline: 0.42, recency: 0.12, transition: 0.28, similarity: 0.18 },
  { key: 'recent', name: 'Ưu tiên gần', baseline: 0.22, recency: 0.26, transition: 0.34, similarity: 0.18 },
  { key: 'conservative', name: 'Bảo thủ', baseline: 0.54, recency: 0.08, transition: 0.20, similarity: 0.18 },
];

function loadDays(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.date)) grouped.set(row.date, { date: row.date, raw: [], unique: new Set() });
    const day = grouped.get(row.date);
    for (const number of row.numbers || []) {
      const value = String(number).padStart(2, '0').slice(-2);
      day.raw.push(value); day.unique.add(value);
    }
  }
  return [...grouped.values()].filter(day=>day.raw.length===27).sort((a, b) => a.date.localeCompare(b.date));
}

function jaccard(left, right) {
  let common = 0;
  for (const value of left) if (right.has(value)) common += 1;
  return common / Math.max(1, left.size + right.size - common);
}

function rankTargets(days, sourceIndex, config) {
  const source = days[sourceIndex];
  const trainEnd = sourceIndex - EMBARGO_DAYS;
  const trainStart = Math.max(0, trainEnd - TRAIN_DAYS);
  const train = days.slice(trainStart, trainEnd);
  if (train.length < MIN_TRAIN_DAYS) return null;

  const baselineCount = new Float64Array(100);
  const recent7 = new Float64Array(100);
  const recent30 = new Float64Array(100);
  const antecedent = Array.from({ length: 100 }, () => 0);
  const transition = Array.from({ length: 100 }, () => new Float64Array(100));
  const sourceSet = source.unique;

  for (let index = 0; index < train.length; index += 1) {
    const day = train[index];
    for (const value of day.unique) baselineCount[Number(value)] += 1;
    if (index >= train.length - 7) for (const value of day.unique) recent7[Number(value)] += 1;
    if (index >= train.length - 30) for (const value of day.unique) recent30[Number(value)] += 1;
    const next = train[index + 1];
    if (!next) continue;
    for (const antecedentValue of day.unique) {
      const a = Number(antecedentValue); antecedent[a] += 1;
      for (const candidate of next.unique) transition[a][Number(candidate)] += 1;
    }
  }

  const baseline = Array.from({ length: 100 }, (_, value) => baselineCount[value] / train.length);
  const similarity = new Float64Array(100);
  const comparisons = train.slice(0, -1).map((day, index) => ({ day, next: train[index + 1], score: jaccard(sourceSet, day.unique) }))
    .filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 30);
  for (const item of comparisons) for (const candidate of item.next.unique) similarity[Number(candidate)] += item.score;
  const similarityTotal = comparisons.reduce((sum, item) => sum + item.score, 0) || 1;

  const rows = Array.from({ length: 100 }, (_, candidate) => {
    const p0 = baseline[candidate] || 0.001;
    let transitionScore = 0;
    let sourceVotes = 0;
    for (const sourceValue of sourceSet) {
      const a = Number(sourceValue); const support = antecedent[a];
      if (!support) continue;
      const posterior = (transition[a][candidate] + p0 * 12) / (support + 12);
      transitionScore += Math.max(-1, Math.min(1, Math.log((posterior + 0.001) / (p0 + 0.001))));
      sourceVotes += 1;
    }
    transitionScore /= Math.max(sourceVotes, 1);
    const recent = (recent7[candidate] / 7) * 0.55 + (recent30[candidate] / 30) * 0.45;
    const recencyEdge = Math.max(-1, Math.min(1, (recent - p0) / Math.max(p0, 0.08)));
    const similar = similarity[candidate] / similarityTotal;
    const score = config.baseline * p0 + config.recency * recencyEdge + config.transition * transitionScore + config.similarity * similar;
    return { number: String(candidate).padStart(2, '0'), score, baseline: p0, transition: transitionScore, similarity: similar };
  });
  return rows.sort((a, b) => b.score - a.score || a.number.localeCompare(b.number)).slice(0, TOP_K);
}

export function salemTargetsFromHistory(days, sourceIndex, configurationKey = 'stable') {
  const configuration = configurations.find((item) => item.key === configurationKey) || configurations[0];
  return rankTargets(days, sourceIndex, configuration);
}

function bootstrapLift(rows) {
  const evaluated=rows.filter(row=>row.available);
  const interval=circularBlockInterval(evaluated,part=>{
    const hits=part.reduce((sum,row)=>sum+row.matched.length,0);
    const expected=part.reduce((sum,row)=>sum+TOP_K*row.actualCount/100,0);
    return hits/Math.max(expected,.001);
  });
  return interval ? {...interval,lower:percent(interval.lower),upper:percent(interval.upper)} : null;
}

function summarize(rows) {
  const evaluated = rows.filter((row) => row.available);
  const hits = evaluated.map((row) => row.matched.length);
  const averageHits = hits.reduce((sum, value) => sum + value, 0) / Math.max(1, hits.length);
  const baseline = evaluated.reduce((sum, row) => sum + TOP_K * row.actualCount / 100, 0) / Math.max(1, evaluated.length);
  return {
    evaluated: evaluated.length,
    averageHits: decimal(averageHits),
    baseline: decimal(baseline),
    lift: percent(averageHits / Math.max(baseline, 0.001)),
    liftConfidence95: bootstrapLift(evaluated),
    atLeastOne: percent(evaluated.filter((row) => row.matched.length >= 1).length / Math.max(1, evaluated.length)),
    atLeastThree: percent(evaluated.filter((row) => row.matched.length >= 3).length / Math.max(1, evaluated.length)),
  };
}

export async function calculateSalemWalkForward({ from, to, windowDays = 1 }) {
  const horizon = Number(windowDays);
  if (![1, 2, 3].includes(horizon)) throw new Error('Khung Salem chỉ hỗ trợ 1, 2 hoặc 3 ngày.');
  const result = await pool.query(`SELECT draw_date::text AS date, numbers FROM lottery_prizes
    WHERE draw_date <= $1::date ORDER BY draw_date`, [to]);
  const days = loadDays(result.rows);
  const byDate = new Map(days.map((day) => [day.date, day]));
  const selected=configurations.find(config=>config.key==='conservative');
  const activeConfigurations=[selected];
  const allRows = { [selected.key]: [] };

  for (let sourceIndex = 0; sourceIndex < days.length; sourceIndex += 1) {
    const source = days[sourceIndex];
    const targetDate = addDays(source.date, 1);
    if (targetDate < from || targetDate > to) continue;
    const evaluations = Array.from({ length: horizon }, (_, offset) => {
      const date = addDays(source.date, offset + 1);
      return { date, actual: byDate.get(date) };
    });
    const actualNumbers = new Set(evaluations.flatMap(({ actual }) => actual ? [...actual.unique] : []));
    const available = evaluations.every(({ actual }) => Boolean(actual));
    for (const config of activeConfigurations) {
      const targets = rankTargets(days, sourceIndex, config);
      if (!targets) continue;
      const matched = targets.map((target) => target.number).filter((number) => actualNumbers.has(number));
      const byDay = evaluations.map(({ date, actual }) => ({
        date,
        matched: actual ? targets.map((target) => target.number).filter((number) => actual.unique.has(number)) : [],
      }));
      allRows[config.key].push({ sourceDate: source.date, targetDate, targets, matched, byDay, available, actualCount: actualNumbers.size });
    }
  }

  const selectedRows = allRows[selected.key];
  const holdoutStart = Math.floor(selectedRows.length * 0.7);
  const latest = days.at(-1);
  const futureTargets = latest ? rankTargets(days, days.length - 1, selected) : null;
  const holdout = summarize(selectedRows.slice(holdoutStart));
  return {
    topK: TOP_K,
    windowDays: horizon,
    meta: {
      name: 'Salem - Walk-forward kiểm định',
      version: 'salem-conservative-v2',
      evaluation: 'historical-replay',
      policy: 'Cố định cấu hình Bảo thủ, không chọn lại theo tỷ lệ đẹp trong khoảng đang xem. Giữ embargo 7 ngày; bootstrap khối 7 ngày, hiệu chỉnh 3 khung. 30% cuối là đoạn kiểm tra mô tả đã từng xem, không gọi là holdout độc lập. Cần forward-test mới để xác nhận.',
      features: ['Baseline tần suất thực tế', 'Tần suất 7/30 kỳ', 'Chuyển tiếp có Bayesian shrinkage', 'Ngày lịch sử tương đồng Jaccard'],
    },
    selected: { key: selected.key, name: selected.name },
    holdout,
    configurations: activeConfigurations.map((config) => ({ key: config.key, name: config.name, summary: summarize(allRows[config.key]) })),
    future: futureTargets ? { sourceDate: latest.date, targetDate: addDays(latest.date, 1), windowDays: horizon, targets: futureTargets } : null,
    rows: selectedRows.reverse(),
  };
}
