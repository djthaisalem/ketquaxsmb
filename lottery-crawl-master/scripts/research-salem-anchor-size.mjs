import pool from '../src/db.mjs';

const DAY = 86400000;
const TRAIN_DAYS = 540;
const EMBARGO_DAYS = 7;
const TOP_NUMBERS = 4;
const PRIOR = 12;
const MIN_SUPPORT = { 1: 45, 2: 12, 3: 4 };
const addDays = (date, offset) => new Date(new Date(`${date}T00:00:00Z`).getTime() + offset * DAY).toISOString().slice(0, 10);
const round = (value, digits = 1) => Math.round(value * (10 ** digits)) / (10 ** digits);

function combinations(values, size, start = 0, prefix = [], output = []) {
  if (prefix.length === size) { output.push(prefix); return output; }
  for (let index = start; index <= values.length - (size - prefix.length); index += 1) {
    combinations(values, size, index + 1, [...prefix, values[index]], output);
  }
  return output;
}

function lowerBound(values, value) {
  let low = 0; let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle] < value) low = middle + 1; else high = middle;
  }
  return low;
}

function randomAnyHitBaseline(actualCount, picks = TOP_NUMBERS) {
  let miss = 1;
  for (let index = 0; index < picks; index += 1) miss *= (100 - actualCount - index) / (100 - index);
  return 1 - miss;
}

function bootstrapAnyHitLift(rows) {
  let seed = 20260821;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const samples = [];
  for (let sample = 0; sample < 600; sample += 1) {
    let observed = 0; let expected = 0;
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[Math.floor(random() * rows.length)];
      observed += row.matched.length > 0 ? 1 : 0;
      expected += randomAnyHitBaseline(row.actualCount);
    }
    samples.push(observed / Math.max(expected, 0.001) * 100);
  }
  samples.sort((left, right) => left - right);
  return { lower: round(samples[Math.floor(samples.length * 0.025)]), upper: round(samples[Math.floor(samples.length * 0.975)]) };
}

function buildDays(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.date)) grouped.set(row.date, new Set());
    for (const number of row.numbers || []) grouped.get(row.date).add(String(number).padStart(2, '0').slice(-2));
  }
  return [...grouped.entries()].map(([date, values]) => ({ date, values })).sort((a, b) => a.date.localeCompare(b.date));
}

function chooseTargets({ source, days, positions, low, high, anchorSize }) {
  const sourceValues = [...source.values].sort();
  const candidates = combinations(sourceValues, anchorSize);
  let selected = null;

  for (const anchor of candidates) {
    const lists = anchor.map((value) => positions[Number(value)] || []);
    const smallest = lists.reduce((best, list) => list.length < best.length ? list : best, lists[0]);
    const counts = new Uint16Array(100);
    let support = 0;
    for (let pointer = lowerBound(smallest, low); pointer < smallest.length; pointer += 1) {
      const index = smallest[pointer];
      if (index >= high) break;
      const historical = days[index];
      if (!anchor.every((value) => historical.values.has(value))) continue;
      support += 1;
      for (const value of days[index + 1].values) counts[Number(value)] += 1;
    }
    if (support < MIN_SUPPORT[anchorSize]) continue;
    const targets = Array.from({ length: 100 }, (_, value) => ({
      number: String(value).padStart(2, '0'),
      probability: (counts[value] + PRIOR * 0.2) / (support + PRIOR),
    })).sort((left, right) => right.probability - left.probability || left.number.localeCompare(right.number)).slice(0, TOP_NUMBERS);
    const expected = targets.reduce((sum, item) => sum + item.probability, 0);
    const score = expected - 0.75 / Math.sqrt(support);
    if (!selected || score > selected.score || (score === selected.score && support > selected.support)) {
      selected = { anchor, support, score, targets };
    }
  }
  return selected;
}

function summarize(rows) {
  const signals = rows.length;
  const dayOneHit = rows.filter((row) => row.matched.length > 0).length;
  const totalHits = rows.reduce((sum, row) => sum + row.matched.length, 0);
  const baselineAny = rows.reduce((sum, row) => sum + randomAnyHitBaseline(row.actualCount), 0) / Math.max(signals, 1);
  const baselineHits = rows.reduce((sum, row) => sum + TOP_NUMBERS * row.actualCount / 100, 0) / Math.max(signals, 1);
  return {
    signals,
    anyHit: dayOneHit,
    anyHitRate: round(dayOneHit * 100 / Math.max(signals, 1)),
    baselineAnyHitRate: round(baselineAny * 100),
    anyHitLift: round(dayOneHit / Math.max(signals * baselineAny, 0.001) * 100),
    anyHitLiftConfidence95: bootstrapAnyHitLift(rows),
    averageHits: round(totalHits / Math.max(signals, 1), 3),
    baselineHits: round(baselineHits, 3),
    lift: round(totalHits / Math.max(signals * baselineHits, 0.001) * 100),
  };
}

async function run({ from, to }) {
  const result = await pool.query(`SELECT draw_date::text AS date, numbers FROM lottery_prizes WHERE draw_date <= $1::date ORDER BY draw_date`, [to]);
  const days = buildDays(result.rows);
  const positions = Array.from({ length: 100 }, () => []);
  days.forEach((day, index) => day.values.forEach((value) => positions[Number(value)].push(index)));
  const variants = {};

  for (const anchorSize of [1, 2, 3]) {
    const rows = [];
    for (let sourceIndex = 0; sourceIndex < days.length - 1; sourceIndex += 1) {
      const source = days[sourceIndex];
      const target = days[sourceIndex + 1];
      if (target.date < from || target.date > to) continue;
      const high = sourceIndex - EMBARGO_DAYS;
      const low = Math.max(0, high - TRAIN_DAYS);
      if (high - low < 180) continue;
      const picked = chooseTargets({ source, days, positions, low, high, anchorSize });
      if (!picked) continue;
      const numbers = picked.targets.map((item) => item.number);
      rows.push({ sourceDate: source.date, targetDate: target.date, anchor: picked.anchor, support: picked.support, pairs: [numbers.slice(0, 2), numbers.slice(2, 4)], matched: numbers.filter((value) => target.values.has(value)), actualCount: target.values.size });
    }
    variants[`target_${anchorSize}`] = { anchorSize, summary: summarize(rows), rows: rows.slice(-8).reverse() };
  }
  return { from, to, rule: 'Mỗi kỳ chỉ dùng lịch sử trước ngày nguồn, cách 7 ngày embargo; chọn một tổ hợp kích hoạt gồm 1/2/3 số của ngày nguồn, rồi dự báo đúng hai cặp = bốn số.', variants };
}

const args = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')));
const report = await run({ from: args.from || '2026-01-01', to: args.to || new Date().toISOString().slice(0, 10) });
if (args.summary !== undefined) {
  for (const variant of Object.values(report.variants)) delete variant.rows;
}
console.log(JSON.stringify(report, null, 2));
await pool.end();
