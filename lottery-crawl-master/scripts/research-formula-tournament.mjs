import { config } from 'dotenv';
import pool from '../src/db.mjs';

config();

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const FROM = option('from', '2024-01-01');
const TO = option('to', new Date().toISOString().slice(0, 10));
const TRAIN_FROM = option('train-from', '2005-01-01');
const SUMMARY_ONLY = process.argv.includes('--summary');
if (![FROM, TO, TRAIN_FROM].every((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))) throw new Error('Ngày phải theo YYYY-MM-DD.');

const percent = (value) => Math.round(Number(value || 0) * 1000) / 10;
const average = (rows, getter) => rows.length ? rows.reduce((sum, row) => sum + getter(row), 0) / rows.length : 0;
const combinations = (n, k) => {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let index = 1; index <= k; index += 1) result = result * (n - k + index) / index;
  return result;
};
const baseline = (covered, picks) => covered && picks ? 1 - combinations(100 - covered, picks) / combinations(100, picks) : 0;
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

const duong = { 0: '5', 1: '6', 2: '7', 3: '8', 4: '9', 5: '0', 6: '1', 7: '2', 8: '3', 9: '4' };
const am = { 0: '7', 1: '4', 2: '9', 3: '6', 4: '1', 5: '8', 6: '3', 7: '0', 8: '5', 9: '2' };
const mapNumber = (value, map) => value.split('').map((digit) => map[digit]).join('');
const bacNhoRules = [
  { key: '00', trigger: ['00'], targets: ['10', '99'] },
  { key: '01-10', trigger: ['01', '10'], targets: ['06', '60', '89', '98'] },
  { key: '02-20', trigger: ['02', '20'], targets: ['12', '21', '22'] },
  { key: '03-30', trigger: ['03', '30'], targets: ['13', '31', '79', '97'] },
  { key: '04-40', trigger: ['04', '40'], targets: ['14', '41', '59', '95'] },
  { key: '05-50', trigger: ['05', '50'], targets: ['15', '51', '49', '94'] },
];

const dbResult = await pool.query(
  `SELECT draw_date::text AS date, prize_code, numbers FROM lottery_prizes
   WHERE draw_date BETWEEN $1::date AND $2::date ORDER BY draw_date, prize_code`,
  [TRAIN_FROM, TO],
);
const grouped = new Map();
for (const row of dbResult.rows) {
  if (!grouped.has(row.date)) grouped.set(row.date, { date: row.date, prizes: {}, numbers: new Set() });
  const draw = grouped.get(row.date);
  draw.prizes[row.prize_code] = row.numbers.map(String);
  row.numbers.forEach((number) => draw.numbers.add(String(number).padStart(2, '0').slice(-2)));
}
const draws = [...grouped.values()].sort((left, right) => left.date.localeCompare(right.date));

const histories = new Map();
const targetHistories = new Map();
const transitionDays = Array.from({ length: 100 }, () => 0);
const transitions = Array.from({ length: 100 }, () => new Uint32Array(100));
const weekdayCounts = Array.from({ length: 7 }, () => new Uint32Array(100));
const historyDraws = [];
const championRows = [];
const drawByDate = new Map(draws.map((draw) => [draw.date, draw]));

const expertNames = new Map([
  ['bong-duong', 'Bóng dương GĐB'], ['bong-am', 'Bóng âm GĐB'], ['g7', 'Ghép giải bảy'],
  ['db-g4', 'GĐB ghép G4.1'], ['db-g5', 'GĐB ghép G5.1'], ['hot-7', 'Tần suất 7 kỳ'],
  ['hot-14', 'Tần suất 14 kỳ'], ['hot-30', 'Tần suất 30 kỳ'], ['hot-90', 'Tần suất 90 kỳ'],
  ['overdue', 'Khoảng vắng dài'], ['weekday', 'Tần suất theo thứ'], ['transition', 'Chuyển tiếp Bayesian'],
]);
bacNhoRules.forEach((rule) => expertNames.set(`bac-nho:${rule.key}`, `Bạc nhớ ${rule.key}`));

expertNames.set('hot-14-numeric', 'Tần suất 14 kỳ (phá hòa cố định)');

function rankBacTargets(expertKey, targets) {
  return [...targets].sort((left, right) => {
    const leftRows = targetHistories.get(`${expertKey}:${left}`) || [];
    const rightRows = targetHistories.get(`${expertKey}:${right}`) || [];
    const leftScore = (leftRows.filter(Boolean).length + 1) / (leftRows.length + 2);
    const rightScore = (rightRows.filter(Boolean).length + 1) / (rightRows.length + 2);
    return rightScore - leftScore || left.localeCompare(right);
  }).slice(0, 2);
}

function hotTargets(history, length, stableTie = true) {
  const counts = new Uint32Array(100);
  const mediumCounts = new Uint32Array(100);
  const lastSeen = new Int32Array(100).fill(-1);
  history.slice(-length).forEach((draw) => draw.numbers.forEach((number) => { counts[Number(number)] += 1; }));
  if (!stableTie) return Array.from({ length: 100 }, (_, index) => index)
    .sort((left, right) => counts[right] - counts[left] || left - right)
    .slice(0, 2).map((number) => String(number).padStart(2, '0'));
  history.slice(-30).forEach((draw) => draw.numbers.forEach((number) => { mediumCounts[Number(number)] += 1; }));
  history.slice(-Math.max(length, 30)).forEach((draw, index) => draw.numbers.forEach((number) => { lastSeen[Number(number)] = index; }));
  return Array.from({ length: 100 }, (_, index) => index).sort((left, right) => counts[right] - counts[left]
    || mediumCounts[right] - mediumCounts[left]
    || lastSeen[right] - lastSeen[left]
    || left - right).slice(0, 2).map((number) => String(number).padStart(2, '0'));
}

function overdueTargets(history) {
  const lastSeen = new Int32Array(100).fill(-1);
  history.forEach((draw, index) => draw.numbers.forEach((number) => { lastSeen[Number(number)] = index; }));
  return Array.from({ length: 100 }, (_, number) => number).sort((left, right) => lastSeen[left] - lastSeen[right] || left - right).slice(0, 2).map((number) => String(number).padStart(2, '0'));
}

function transitionTargets(previous, baseRate) {
  return Array.from({ length: 100 }, (_, target) => {
    const scores = [...previous.numbers].map((source) => {
      const sourceIndex = Number(source);
      return (transitions[sourceIndex][target] + 4 * baseRate) / (transitionDays[sourceIndex] + 4);
    }).sort((left, right) => right - left).slice(0, 5);
    return { target, score: average(scores, (value) => value) };
  }).sort((left, right) => right.score - left.score || left.target - right.target).slice(0, 2).map((row) => String(row.target).padStart(2, '0'));
}

function signalsFor(history, draw) {
  const previous = history.at(-1);
  if (!previous) return [];
  const signals = [];
  const add = (key, targets) => {
    const normalized = [...new Set(targets.filter((value) => /^\d{2}$/.test(value)))].slice(0, 2);
    if (normalized.length) signals.push({ key, name: expertNames.get(key) || key, targets: normalized });
  };
  for (const rule of bacNhoRules) {
    if (rule.trigger.some((number) => previous.numbers.has(number))) {
      const key = `bac-nho:${rule.key}`;
      add(key, rankBacTargets(key, rule.targets));
    }
  }
  const db = previous.prizes.db?.[0];
  if (db) {
    const source = db.slice(-2);
    add('bong-duong', [mapNumber(source, duong)]);
    add('bong-am', [mapNumber(source, am)]);
  }
  const g7 = previous.prizes.g7 || [];
  if (g7.length >= 2) {
    const target = `${g7[0][0]}${g7[1].slice(-1)}`;
    add('g7', [target, target.split('').reverse().join('')]);
  }
  const g4 = previous.prizes.g4?.[0];
  const g5 = previous.prizes.g5?.[0];
  if (db && g4) add('db-g4', [`${db.slice(-1)}${g4[0]}`, `${g4[0]}${db.slice(-1)}`]);
  if (db && g5) add('db-g5', [`${db.slice(-1)}${g5[0]}`, `${g5[0]}${db.slice(-1)}`]);
  [7, 14, 30, 90].forEach((length) => add(`hot-${length}`, hotTargets(history, length)));
  add('hot-14-numeric', hotTargets(history, 14, false));
  add('overdue', overdueTargets(history));
  const day = new Date(`${draw.date}T00:00:00Z`).getUTCDay();
  add('weekday', Array.from({ length: 100 }, (_, number) => number).sort((left, right) => weekdayCounts[day][right] - weekdayCounts[day][left] || left - right).slice(0, 2).map((number) => String(number).padStart(2, '0')));
  add('transition', transitionTargets(previous, average(history.slice(-90), (item) => item.numbers.size / 100)));
  return signals;
}

function expertScore(key) {
  const rows = histories.get(key) || [];
  const recent90 = rows.slice(-90);
  const recent30 = rows.slice(-30);
  const recent14 = rows.slice(-14);
  if (recent90.length < 30) return -Infinity;
  const lift = (selected) => average(selected, (row) => Number(row.hit) - row.baseline);
  return 0.55 * (wilsonLower(recent90.filter((row) => row.hit).length, recent90.length) - average(recent90, (row) => row.baseline))
    + 0.30 * lift(recent30)
    + 0.15 * lift(recent14);
}

for (const draw of draws) {
  const previous = historyDraws.at(-1);
  const signals = signalsFor(historyDraws, draw);
  const rankedActive = signals.map((signal) => ({ ...signal, score: expertScore(signal.key) })).sort((left, right) => right.score - left.score || left.key.localeCompare(right.key));
  const champion = rankedActive.find((signal) => Number.isFinite(signal.score));

  for (const signal of signals) {
    const matched = signal.targets.filter((number) => draw.numbers.has(number));
    const row = { date: draw.date, dataThrough: previous?.date, key: signal.key, name: signal.name, targets: signal.targets, matched, hit: matched.length > 0, baseline: baseline(draw.numbers.size, signal.targets.length) };
    if (!histories.has(signal.key)) histories.set(signal.key, []);
    histories.get(signal.key).push(row);
  }
  for (const rule of bacNhoRules) {
    if (!previous || !rule.trigger.some((number) => previous.numbers.has(number))) continue;
    const expertKey = `bac-nho:${rule.key}`;
    rule.targets.forEach((target) => {
      const targetKey = `${expertKey}:${target}`;
      if (!targetHistories.has(targetKey)) targetHistories.set(targetKey, []);
      targetHistories.get(targetKey).push(draw.numbers.has(target));
    });
  }
  if (champion) {
    const matched = champion.targets.filter((number) => draw.numbers.has(number));
    championRows.push({ date: draw.date, dataThrough: previous?.date, expert: champion.key, name: champion.name, targets: champion.targets, matched, hit: matched.length > 0, baseline: baseline(draw.numbers.size, champion.targets.length), scoreBeforeResult: champion.score });
  }

  if (previous) {
    previous.numbers.forEach((source) => {
      const sourceIndex = Number(source);
      transitionDays[sourceIndex] += 1;
      draw.numbers.forEach((target) => { transitions[sourceIndex][Number(target)] += 1; });
    });
  }
  const weekday = new Date(`${draw.date}T00:00:00Z`).getUTCDay();
  draw.numbers.forEach((number) => { weekdayCounts[weekday][Number(number)] += 1; });
  historyDraws.push(draw);
}

function longestMiss(rows) {
  let longest = 0;
  let current = 0;
  rows.forEach((row) => { current = row.hit ? 0 : current + 1; longest = Math.max(longest, current); });
  return longest;
}

function evaluateWindow(row) {
  const outcomes = [0, 1, 2].map((offset) => {
    const draw = drawByDate.get(addDays(row.date, offset));
    if (!draw) return null;
    return {
      hit: row.targets.some((number) => draw.numbers.has(number)),
      baseline: baseline(draw.numbers.size, row.targets.length),
    };
  });
  const firstHit = outcomes.findIndex((outcome) => outcome?.hit);
  const cumulativeBaseline = (days) => 1 - outcomes.slice(0, days)
    .filter(Boolean)
    .reduce((missChance, outcome) => missChance * (1 - outcome.baseline), 1);
  return {
    completeDay2: Boolean(outcomes[1]),
    completeDay3: Boolean(outcomes[2]),
    firstHit,
    baselineDay2: cumulativeBaseline(2),
    baselineDay3: cumulativeBaseline(3),
  };
}

function summarizeExpert(key, sourceRows) {
  const rows = sourceRows.filter((row) => row.date >= FROM && row.date <= TO);
  const evaluated = rows.map((row) => ({ ...row, window: evaluateWindow(row) }));
  const wins = rows.filter((row) => row.hit).length;
  const base = average(rows, (row) => row.baseline);
  const months = [...new Set(rows.map((row) => row.date.slice(0, 7)))];
  const positiveMonths = months.filter((month) => {
    const selected = rows.filter((row) => row.date.startsWith(month));
    return average(selected, (row) => Number(row.hit) - row.baseline) > 0;
  }).length;
  const recent60 = rows.slice(-60);
  const recentLift = average(recent60, (row) => Number(row.hit) - row.baseline);
  const day2Rows = evaluated.filter((row) => row.window.completeDay2);
  const day3Rows = evaluated.filter((row) => row.window.completeDay3);
  const day2Wins = day2Rows.filter((row) => row.window.firstHit >= 0 && row.window.firstHit <= 1).length;
  const day3Wins = day3Rows.filter((row) => row.window.firstHit >= 0 && row.window.firstHit <= 2).length;
  const day2OnlyWins = day2Rows.filter((row) => row.window.firstHit === 1).length;
  const day3OnlyWins = day3Rows.filter((row) => row.window.firstHit === 2).length;
  const yearly = [...new Set(rows.map((row) => row.date.slice(0, 4)))].map((year) => {
    const selected = rows.filter((row) => row.date.startsWith(year));
    const selectedWins = selected.filter((row) => row.hit).length;
    const selectedBase = average(selected, (row) => row.baseline);
    return {
      year,
      signals: selected.length,
      day1Rate: percent(selectedWins / Math.max(selected.length, 1)),
      baseline: percent(selectedBase),
      lift: percent(selectedWins / Math.max(selected.length, 1) - selectedBase),
    };
  });
  return {
    key,
    name: key === 'adaptive-champion' ? 'Nhà vô địch thích nghi' : (expertNames.get(key) || key),
    signals: rows.length,
    wins,
    day1Rate: percent(wins / Math.max(rows.length, 1)),
    baseline: percent(base),
    lift: percent(wins / Math.max(rows.length, 1) - base),
    wilsonLift: percent(wilsonLower(wins, rows.length) - base),
    positiveMonths: `${positiveMonths}/${months.length}`,
    positiveMonthRate: percent(positiveMonths / Math.max(months.length, 1)),
    recent60Lift: percent(recentLift),
    longestMiss: longestMiss(rows),
    throughDay2: `${day2Wins}/${day2Rows.length}`,
    throughDay2Rate: percent(day2Wins / Math.max(day2Rows.length, 1)),
    throughDay2Baseline: percent(average(day2Rows, (row) => row.window.baselineDay2)),
    day2OnlyWins,
    throughDay3: `${day3Wins}/${day3Rows.length}`,
    throughDay3Rate: percent(day3Wins / Math.max(day3Rows.length, 1)),
    throughDay3Baseline: percent(average(day3Rows, (row) => row.window.baselineDay3)),
    day3OnlyWins,
    yearly,
  };
}

const summaries = [...histories.entries()].map(([key, rows]) => summarizeExpert(key, rows));
summaries.push(summarizeExpert('adaptive-champion', championRows));
const eligible = summaries.filter((row) => row.signals >= 100);
eligible.sort((left, right) => right.wilsonLift - left.wilsonLift || right.positiveMonthRate - left.positiveMonthRate || right.recent60Lift - left.recent60Lift);

const report = {
  meta: { trainFrom: TRAIN_FROM, from: FROM, to: TO, policy: 'Mỗi công thức dự báo bằng dữ liệu tới D-1; kết quả D chỉ được dùng để cập nhật bảng xếp hạng từ D+1.' },
  winner: eligible[0] || null,
  ranking: summaries.sort((left, right) => right.wilsonLift - left.wilsonLift || right.signals - left.signals),
  champion: summarizeExpert('adaptive-champion', championRows),
  championRows: SUMMARY_ONLY ? undefined : championRows.filter((row) => row.date >= FROM && row.date <= TO),
};

console.log(JSON.stringify(report, null, 2));
await pool.end();
