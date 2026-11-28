import { config } from 'dotenv';
import pool from '../src/db.mjs';

config();

const valueOf = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const FROM = valueOf('from', '2024-01-01');
const TO = valueOf('to', new Date().toISOString().slice(0, 10));
const TRAIN_FROM = valueOf('train-from', '2005-01-01');
const CALIBRATION_FROM = valueOf('calibration-from', '2023-01-01');
const PICKS = Math.max(1, Math.min(10, Number(valueOf('picks', '2')) || 2));
const SUMMARY_ONLY = process.argv.includes('--summary');

if (![FROM, TO, TRAIN_FROM, CALIBRATION_FROM].every((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))) {
  throw new Error('Ngày phải theo định dạng YYYY-MM-DD.');
}
if (TRAIN_FROM >= FROM || FROM > TO) throw new Error('Khoảng huấn luyện/đánh giá không hợp lệ.');

const sigmoid = (value) => 1 / (1 + Math.exp(-Math.max(-25, Math.min(25, value))));
const percent = (value) => Math.round(value * 1000) / 10;
const average = (rows, getter) => rows.length ? rows.reduce((sum, row) => sum + getter(row), 0) / rows.length : 0;
const wilsonLower = (wins, total, z = 1.96) => {
  if (!total) return 0;
  const rate = wins / total;
  const denominator = 1 + z * z / total;
  const centre = rate + z * z / (2 * total);
  const margin = z * Math.sqrt((rate * (1 - rate) + z * z / (4 * total)) / total);
  return (centre - margin) / denominator;
};
const addDays = (date, amount) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
};
const combinations = (n, k) => {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let index = 1; index <= k; index += 1) result = result * (n - k + index) / index;
  return result;
};
const randomHitProbability = (covered, picks) => covered && picks
  ? 1 - combinations(100 - covered, picks) / combinations(100, picks)
  : 0;

class OnlineLogisticModel {
  constructor({ name, learningRate = 0.08, l2 = 0.0002, weightDecay = 1, gradientDecay = 1 } = {}) {
    this.name = name;
    this.learningRate = learningRate;
    this.l2 = l2;
    this.weightDecay = weightDecay;
    this.gradientDecay = gradientDecay;
    this.weights = new Map();
    this.gradients = new Map();
  }

  beginDay() {
    // Suy giảm được áp dụng lười khi đặc trưng xuất hiện lại để không quét toàn bộ bảng trọng số mỗi ngày.
  }

  predict(features) {
    let score = 0;
    for (const [key, value] of features) score += (this.weights.get(key) || 0) * value;
    return sigmoid(score);
  }

  update(features, label) {
    const error = this.predict(features) - label;
    for (const [key, value] of features) {
      const weight = (this.weights.get(key) || 0) * this.weightDecay;
      const gradient = error * value + this.l2 * weight;
      const accumulated = (this.gradients.get(key) || 0) * this.gradientDecay + gradient * gradient;
      this.gradients.set(key, accumulated);
      this.weights.set(key, weight - this.learningRate * gradient / Math.sqrt(accumulated + 1e-8));
    }
  }
}

const duong = { 0: '5', 1: '6', 2: '7', 3: '8', 4: '9', 5: '0', 6: '1', 7: '2', 8: '3', 9: '4' };
const am = { 0: '7', 1: '4', 2: '9', 3: '6', 4: '1', 5: '8', 6: '3', 7: '0', 8: '5', 9: '2' };
const bacNhoRules = [
  { trigger: ['00'], targets: ['10', '99'] },
  { trigger: ['01', '10'], targets: ['06', '60', '89', '98'] },
  { trigger: ['02', '20'], targets: ['12', '21', '22'] },
  { trigger: ['03', '30'], targets: ['13', '31', '79', '97'] },
  { trigger: ['04', '40'], targets: ['14', '41', '59', '95'] },
  { trigger: ['05', '50'], targets: ['15', '51', '49', '94'] },
];
const mapNumber = (value, map) => value.split('').map((digit) => map[digit]).join('');

function formulaVotes(draw) {
  const votes = new Map();
  const add = (targets, group) => targets.forEach((target) => {
    const item = votes.get(target) || { votes: 0, groups: new Set() };
    item.votes += 1;
    item.groups.add(group);
    votes.set(target, item);
  });

  for (const rule of bacNhoRules) {
    if (rule.trigger.some((number) => draw.numbers.has(number))) add(rule.targets, 'bac-nho');
  }
  const db = draw.prizes.db?.[0];
  if (db) {
    const source = db.slice(-2);
    add([mapNumber(source, duong)], 'bong-duong');
    add([mapNumber(source, am)], 'bong-am');
  }
  const g7 = draw.prizes.g7 || [];
  if (g7.length >= 2) {
    const target = `${g7[0][0]}${g7[1].slice(-1)}`;
    add([target, target.split('').reverse().join('')], 'g7');
  }
  const g4 = draw.prizes.g4?.[0];
  const g5 = draw.prizes.g5?.[0];
  if (db && g4 && g5) {
    const tail = db.slice(-1);
    add([`${tail}${g4[0]}`, `${g4[0]}${tail}`], 'db-g4');
    add([`${tail}${g5[0]}`, `${g5[0]}${tail}`], 'db-g5');
  }
  return votes;
}

const result = await pool.query(
  `SELECT draw_date::text AS date, prize_code, numbers
   FROM lottery_prizes
   WHERE draw_date BETWEEN $1::date AND $2::date
   ORDER BY draw_date, prize_code`,
  [TRAIN_FROM, TO],
);

const grouped = new Map();
for (const row of result.rows) {
  if (!grouped.has(row.date)) grouped.set(row.date, { date: row.date, prizes: {}, numbers: new Set() });
  const draw = grouped.get(row.date);
  draw.prizes[row.prize_code] = row.numbers;
  for (const number of row.numbers || []) draw.numbers.add(String(number).padStart(2, '0').slice(-2));
}
const draws = [...grouped.values()].sort((left, right) => left.date.localeCompare(right.date));
if (!draws.length) throw new Error('Không có dữ liệu xổ số trong khoảng đã chọn.');

const models = [
  new OnlineLogisticModel({ name: 'dài hạn', learningRate: 0.07, weightDecay: 0.9998, gradientDecay: 0.999 }),
  new OnlineLogisticModel({ name: 'trung hạn', learningRate: 0.08, weightDecay: 0.997, gradientDecay: 0.995 }),
  new OnlineLogisticModel({ name: 'ngắn hạn', learningRate: 0.09, weightDecay: 0.985, gradientDecay: 0.97 }),
];
const masterWeights = new Map(models.map((model) => [model.name, 0]));
const history = [];
const occurrenceDates = Array.from({ length: 100 }, () => []);
const transitionDays = Array.from({ length: 100 }, () => 0);
const transitions = Array.from({ length: 100 }, () => new Uint32Array(100));
const rows = [];

function rollingRate(number, length) {
  const start = Math.max(0, history.length - length);
  let hits = 0;
  for (let index = start; index < history.length; index += 1) if (history[index].numbers.has(number)) hits += 1;
  return hits / Math.max(1, history.length - start);
}

function transitionLift(number, previous, baseRate) {
  if (!previous) return 0;
  const target = Number(number);
  const lifts = [...previous.numbers].map((source) => {
    const sourceIndex = Number(source);
    const probability = (transitions[sourceIndex][target] + 2 * baseRate) / (transitionDays[sourceIndex] + 2);
    return Math.log((probability + 0.001) / (baseRate + 0.001));
  }).sort((a, b) => b - a).slice(0, 3);
  return lifts.length ? lifts.reduce((sum, value) => sum + value, 0) / lifts.length : 0;
}

function featuresFor(number, draw, previous) {
  const numeric = Number(number);
  const dates = occurrenceDates[numeric];
  const gap = dates.length ? history.length - 1 - dates.at(-1) : 365;
  const baseRate = average(history.slice(-90), (item) => item.numbers.size / 100) || 0.25;
  const votes = previous ? formulaVotes(previous).get(number) : null;
  const weekday = new Date(`${draw.date}T00:00:00Z`).getUTCDay();
  const previousDb = previous?.prizes.db?.[0]?.slice(-2) || '';
  const previousNumbers = previous ? [...previous.numbers] : [];
  const prizeTail = (code) => previous?.prizes[code]?.[0]?.slice(-2);
  return [
    ['bias', 1],
    [`number:${number}`, 1],
    [`weekday:${weekday}:number:${number}`, 1],
    ['rate7', rollingRate(number, 7) - baseRate],
    ['rate14', rollingRate(number, 14) - baseRate],
    ['rate30', rollingRate(number, 30) - baseRate],
    ['rate90', rollingRate(number, 90) - baseRate],
    ['lag1', Number(Boolean(previous?.numbers.has(number)))],
    ['lag2', Number(Boolean(history.at(-2)?.numbers.has(number)))],
    ['lag3', Number(Boolean(history.at(-3)?.numbers.has(number)))],
    ['lag7', Number(Boolean(history.at(-7)?.numbers.has(number)))],
    ['gap-log', Math.min(Math.log1p(gap) / 5, 1.5)],
    ['transition-lift', Math.max(-2, Math.min(2, transitionLift(number, previous, baseRate)))],
    ['formula-votes', Math.min(votes?.votes || 0, 4) / 4],
    ['formula-groups', Math.min(votes?.groups.size || 0, 3) / 3],
    ['db-same-head', Number(Boolean(previousDb && number[0] === previousDb[0]))],
    ['db-same-tail', Number(Boolean(previousDb && number[1] === previousDb[1]))],
    ...previousNumbers.map((source) => [`transition:${source}->${number}`, 1 / Math.sqrt(Math.max(previousNumbers.length, 1))]),
    ...['db', 'g1', 'g4', 'g5', 'g7'].flatMap((code) => {
      const source = prizeTail(code);
      return source ? [[`prize:${code}:${source}->${number}`, 1]] : [];
    }),
  ].filter(([, value]) => value !== 0);
}

for (let drawIndex = 0; drawIndex < draws.length; drawIndex += 1) {
  const draw = draws[drawIndex];
  const previous = history.at(-1);
  if (!previous) {
    history.push(draw);
    for (const number of draw.numbers) occurrenceDates[Number(number)].push(0);
    continue;
  }

  models.forEach((model) => model.beginDay());
  const candidates = Array.from({ length: 100 }, (_, number) => String(number).padStart(2, '0'));
  const candidatesWithFeatures = candidates.map((number) => ({
    number,
    features: featuresFor(number, draw, previous),
  }));
  const expertPredictions = models.map((model) => candidatesWithFeatures.map((candidate) => ({
    ...candidate,
    probability: model.predict(candidate.features),
  })).sort((left, right) => right.probability - left.probability || left.number.localeCompare(right.number)));
  const masterTotal = models.reduce((sum, model) => sum + Math.exp(Math.max(-10, Math.min(10, masterWeights.get(model.name) || 0))), 0);
  const predictions = candidatesWithFeatures.map((candidate) => {
    const probability = models.reduce((sum, model) => {
      const weight = Math.exp(Math.max(-10, Math.min(10, masterWeights.get(model.name) || 0)));
      return sum + weight * model.predict(candidate.features);
    }, 0) / masterTotal;
    return { ...candidate, probability };
  }).sort((left, right) => right.probability - left.probability || left.number.localeCompare(right.number));
  const targets = predictions.slice(0, PICKS).map((item) => item.number);

  if (draw.date >= CALIBRATION_FROM && draw.date <= TO) {
    const matched = targets.filter((number) => draw.numbers.has(number));
    rows.push({
      date: draw.date,
      dataThrough: previous.date,
      targets,
      probabilities: predictions.slice(0, PICKS).map((item) => percent(item.probability)),
      matched,
      hit: matched.length > 0,
      covered: draw.numbers.size,
      baseline: randomHitProbability(draw.numbers.size, PICKS),
      confidence: average(predictions.slice(0, PICKS), (item) => item.probability) - average(predictions, (item) => item.probability),
      modelWeights: Object.fromEntries(models.map((model) => [model.name, Math.round(Math.exp(masterWeights.get(model.name) || 0) * 1000) / 1000])),
    });
  }

  // Chỉ sau khi dự báo đã được tạo và khóa mới dùng kết quả ngày hiện tại để học.
  const fairMissCost = draw.numbers.size < 100 ? randomHitProbability(draw.numbers.size, PICKS) / (1 - randomHitProbability(draw.numbers.size, PICKS)) : 1;
  models.forEach((model, modelIndex) => {
    const expertTargets = expertPredictions[modelIndex].slice(0, PICKS).map((item) => item.number);
    const hit = expertTargets.some((number) => draw.numbers.has(number));
    const reward = hit ? 1 : -fairMissCost;
    masterWeights.set(model.name, 0.98 * (masterWeights.get(model.name) || 0) + 0.12 * reward);
    for (const prediction of expertPredictions[modelIndex]) model.update(prediction.features, Number(draw.numbers.has(prediction.number)));
  });

  for (const source of previous.numbers) {
    const sourceIndex = Number(source);
    transitionDays[sourceIndex] += 1;
    for (const target of draw.numbers) transitions[sourceIndex][Number(target)] += 1;
  }
  history.push(draw);
  for (const number of draw.numbers) occurrenceDates[Number(number)].push(history.length - 1);
}

for (const row of rows) {
  row.hitDay2 = !row.hit && row.targets.some((number) => grouped.get(addDays(row.date, 1))?.numbers.has(number));
  row.hitDay3 = !row.hit && !row.hitDay2 && row.targets.some((number) => grouped.get(addDays(row.date, 2))?.numbers.has(number));
}

const calibration = rows.filter((row) => row.date < FROM);
const evaluationRows = rows.filter((row) => row.date >= FROM && row.date <= TO);
const sortedConfidence = calibration.map((row) => row.confidence).sort((a, b) => a - b);
const quantile = (fraction) => sortedConfidence[Math.min(sortedConfidence.length - 1, Math.floor(sortedConfidence.length * fraction))] || 0;
const gateCandidates = [0, 0.25, 0.5, 0.65, 0.75, 0.85, 0.9].map((fraction) => {
  const threshold = quantile(fraction);
  const selected = calibration.filter((row) => row.confidence >= threshold);
  const wins = selected.filter((row) => row.hit).length;
  const baseline = average(selected, (row) => row.baseline);
  return { fraction, threshold, days: selected.length, wins, rate: selected.length ? wins / selected.length : 0, baseline, score: wilsonLower(wins, selected.length) - baseline };
}).filter((candidate) => candidate.days >= 60).sort((left, right) => right.score - left.score || right.days - left.days);
const selectedGate = gateCandidates[0] || { fraction: 0, threshold: 0, days: calibration.length };
const issuedRows = evaluationRows.filter((row) => row.confidence >= selectedGate.threshold);
const day1Wins = evaluationRows.filter((row) => row.hit).length;
const throughDay2 = evaluationRows.filter((row) => row.hit || row.hitDay2).length;
const throughDay3 = evaluationRows.filter((row) => row.hit || row.hitDay2 || row.hitDay3).length;
const baseline = average(evaluationRows, (row) => row.baseline);
const issuedWins = issuedRows.filter((row) => row.hit).length;
const byMonth = [...new Set(evaluationRows.map((row) => row.date.slice(0, 7)))].map((month) => {
  const selected = evaluationRows.filter((row) => row.date.startsWith(month));
  const wins = selected.filter((row) => row.hit).length;
  return { month, days: selected.length, day1Wins: wins, day1Rate: percent(wins / selected.length), baseline: percent(average(selected, (row) => row.baseline)) };
});

const report = {
  meta: {
    trainFrom: TRAIN_FROM,
    from: FROM,
    to: TO,
    picks: PICKS,
    calibrationFrom: CALIBRATION_FROM,
    calibrationThrough: addDays(FROM, -1),
    policy: 'Mỗi ngày chỉ nhìn dữ liệu tới ngày liền trước; dự báo được tạo trước, kết quả hiện tại chỉ dùng để chấm và học cho ngày kế tiếp.',
  },
  summary: {
    days: evaluationRows.length,
    day1Wins,
    day1Rate: percent(day1Wins / evaluationRows.length),
    throughDay2,
    throughDay2Rate: percent(throughDay2 / evaluationRows.length),
    throughDay3,
    throughDay3Rate: percent(throughDay3 / evaluationRows.length),
    averageRandomBaseline: percent(baseline),
    day1Lift: percent(day1Wins / evaluationRows.length - baseline),
    issuedDays: issuedRows.length,
    issuedWins,
    issuedDay1Rate: percent(issuedWins / Math.max(issuedRows.length, 1)),
    issuedBaseline: percent(average(issuedRows, (row) => row.baseline)),
    issuedLift: percent(issuedWins / Math.max(issuedRows.length, 1) - average(issuedRows, (row) => row.baseline)),
    gatePercentile: Math.round(selectedGate.fraction * 100),
  },
  byMonth,
  rows: SUMMARY_ONLY ? undefined : evaluationRows.map((row) => ({ ...row, issued: row.confidence >= selectedGate.threshold })),
};

console.log(JSON.stringify(report, null, 2));
await pool.end();
