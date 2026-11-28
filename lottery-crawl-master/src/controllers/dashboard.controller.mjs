import pool from '../db.mjs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const vipSnapshotWorkerPath = fileURLToPath(new URL('../vip-snapshot-worker.mjs', import.meta.url));

const prizeLabels = { db: 'Đặc biệt', g1: 'Giải nhất', g2: 'Giải nhì', g3: 'Giải ba', g4: 'Giải tư', g5: 'Giải năm', g6: 'Giải sáu', g7: 'Giải bảy' };

function isDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '');
}

function formatDraw(rows) {
  if (!rows.length) return null;
  return {
    date: rows[0].draw_date,
    prizes: Object.fromEntries(rows.map((row) => [row.prize_code, { label: prizeLabels[row.prize_code], numbers: row.numbers }])),
  };
}

async function getDraw(date) {
  const result = await pool.query(
    'SELECT draw_date::text AS draw_date, prize_code, numbers FROM lottery_prizes WHERE draw_date = $1 ORDER BY prize_code',
    [date],
  );
  return formatDraw(result.rows);
}

export async function latest(req, res, next) {
  try {
    const result = await pool.query('SELECT MAX(draw_date)::text AS date FROM lottery_draws');
    const draw = result.rows[0].date ? await getDraw(result.rows[0].date) : null;
    res.json(draw);
  } catch (error) { next(error); }
}

export async function byDate(req, res, next) {
  try {
    if (!isDate(req.params.date)) return res.status(400).json({ message: 'Ngày phải theo định dạng YYYY-MM-DD.' });
    const draw = await getDraw(req.params.date);
    if (!draw) return res.status(404).json({ message: 'Chưa có dữ liệu ngày này.' });
    res.json(draw);
  } catch (error) { next(error); }
}

export async function overview(req, res, next) {
  try {
    const [drawCount, newest, running] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS count, MIN(draw_date)::text AS first_date, MAX(draw_date)::text AS last_date FROM lottery_draws'),
      pool.query('SELECT MAX(draw_date)::text AS date FROM lottery_draws'),
      pool.query('SELECT successful_days, failed_days, finished_at FROM crawl_runs ORDER BY id DESC LIMIT 1'),
    ]);
    res.json({
      data: drawCount.rows[0],
      latest: newest.rows[0].date ? await getDraw(newest.rows[0].date) : null,
      crawl: running.rows[0] || null,
    });
  } catch (error) { next(error); }
}

export async function frequency(req, res, next) {
  try {
    const from = isDate(req.query.from) ? req.query.from : '2005-01-01';
    const to = isDate(req.query.to) ? req.query.to : new Date().toISOString().slice(0, 10);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
    const result = await pool.query(
      `SELECT RIGHT(number, 2) AS number, COUNT(*)::int AS frequency
       FROM lottery_prizes CROSS JOIN LATERAL UNNEST(numbers) AS number
       WHERE draw_date BETWEEN $1 AND $2
       GROUP BY RIGHT(number, 2) ORDER BY frequency DESC, number ASC LIMIT $3`,
      [from, to, limit],
    );
    res.json({ from, to, items: result.rows });
  } catch (error) { next(error); }
}

export async function refreshHomepageStatistics() {
  const result = await pool.query(
    `SELECT RIGHT(number, 2) AS number, COUNT(*)::int AS frequency
     FROM lottery_prizes CROSS JOIN LATERAL UNNEST(numbers) AS number
     GROUP BY RIGHT(number, 2) ORDER BY frequency DESC, number ASC LIMIT 10`,
  );
  await pool.query(
    `INSERT INTO homepage_statistics (statistic_key, payload, generated_at)
     VALUES ('top-loto', $1, NOW())
     ON CONFLICT (statistic_key) DO UPDATE SET payload = EXCLUDED.payload, generated_at = NOW()`,
    [JSON.stringify(result.rows)],
  );
}

export async function homepageStatistics(req, res, next) {
  try {
    const result = await pool.query(
      `SELECT payload, generated_at FROM homepage_statistics WHERE statistic_key = 'top-loto'`,
    );
    const row = result.rows[0];
    res.json({ items: row?.payload || [], generated_at: row?.generated_at || null });
  } catch (error) { next(error); }
}

export async function gaps(req, res, next) {
  try {
    const from = isDate(req.query.from) ? req.query.from : '2005-01-01';
    const to = isDate(req.query.to) ? req.query.to : new Date().toISOString().slice(0, 10);
    const result = await pool.query(
      `SELECT day::date::text AS date
       FROM generate_series($1::date, $2::date, INTERVAL '1 day') day
       LEFT JOIN lottery_draws ON draw_date = day::date
       WHERE draw_date IS NULL ORDER BY day DESC`,
      [from, to],
    );
    res.json({ from, to, items: result.rows });
  } catch (error) { next(error); }
}

function getRange(query) {
  return {
    from: isDate(query.from) ? query.from : '2005-01-01',
    to: isDate(query.to) ? query.to : new Date().toISOString().slice(0, 10),
    prize: ['all', 'db', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7'].includes(query.prize) ? query.prize : 'all',
  };
}

function parseLotos(value) {
  const numbers = (value || '').split(/[\s,;\-]+/).filter(Boolean);
  if (!numbers.length || numbers.some((number) => !/^\d{2}$/.test(number))) return null;
  return [...new Set(numbers)];
}

export async function numberQuery(req, res, next) {
  try {
    const from = isDate(req.query.from) ? req.query.from : '2005-01-01';
    const to = isDate(req.query.to) ? req.query.to : new Date().toISOString().slice(0, 10);
    const targets = parseLotos(req.query.numbers);
    const compare = req.query.compare ? parseLotos(req.query.compare) : [];
    if (!targets) return res.status(400).json({ message: 'Nhập lô gồm đúng 2 chữ số, cách nhau bởi dấu phẩy hoặc dấu gạch ngang.' });
    if (req.query.compare && !compare) return res.status(400).json({ message: 'Ô so sánh phải gồm các lô 2 chữ số.' });
    const draws = await rangeDraws({ from, to, prize: 'all' });
    const summaryFor = (numbers) => numbers.map((number) => {
      const dates = draws.flatMap((draw) => {
        const count = draw.numbers.filter((value) => value === number).length;
        return count ? [{ date: draw.date, count }] : [];
      });
      return { number, occurrences: dates.reduce((sum, item) => sum + item.count, 0), days: dates };
    });
    const targetItems = summaryFor(targets);
    const compareItems = compare.length ? summaryFor(compare) : [];
    const cooccurrences = compare.length ? draws.flatMap((draw) => {
      const targetHits = draw.numbers.filter((number) => targets.includes(number)).length;
      const compareHits = draw.numbers.filter((number) => compare.includes(number)).length;
      return targetHits && compareHits ? [{ date: draw.date, targetHits, compareHits }] : [];
    }) : [];
    res.json({ from, to, targets: targetItems, compare: compareItems, cooccurrences });
  } catch (error) { next(error); }
}

async function rangeDraws({ from, to, prize, digits = 2 }) {
  const result = await pool.query(
    `SELECT draw_date::text AS draw_date, prize_code, numbers
     FROM lottery_prizes WHERE draw_date BETWEEN $1 AND $2 AND ($3 = 'all' OR prize_code = $3)
     ORDER BY draw_date, prize_code`,
    [from, to, prize],
  );
  const draws = new Map();
  for (const row of result.rows) {
    if (!draws.has(row.draw_date)) draws.set(row.draw_date, []);
    draws.get(row.draw_date).push(...row.numbers.filter((number) => number.length >= digits).map((number) => number.slice(-digits)));
  }
  return [...draws.entries()].map(([date, numbers]) => ({ date, numbers }));
}

function frequencyFrom(draws) {
  const counts = new Map();
  draws.forEach(({ numbers }) => numbers.forEach((number) => counts.set(number, (counts.get(number) || 0) + 1)));
  return [...counts.entries()].map(([number, frequency]) => ({ number, frequency })).sort((a, b) => b.frequency - a.frequency || a.number.localeCompare(b.number));
}

function missingRuns(draws, position) {
  return Array.from({ length: 10 }, (_, digit) => {
    let currentMiss = 0;
    let longestMiss = 0;
    let run = 0;
    draws.forEach(({ numbers }) => {
      const appeared = numbers.some((number) => number[position] === String(digit));
      run = appeared ? 0 : run + 1;
      longestMiss = Math.max(longestMiss, run);
    });
    for (let index = draws.length - 1; index >= 0; index -= 1) {
      if (draws[index].numbers.some((number) => number[position] === String(digit))) break;
      currentMiss += 1;
    }
    return { digit: String(digit), currentMiss, longestMiss };
  }).sort((a, b) => b.currentMiss - a.currentMiss || a.digit.localeCompare(b.digit));
}

function repeats(draws, minimum) {
  return draws.flatMap(({ date, numbers }) => {
    const daily = frequencyFrom([{ numbers }]);
    return daily.filter((item) => item.frequency >= minimum).map((item) => ({ date, ...item }));
  }).sort((a, b) => b.frequency - a.frequency || b.date.localeCompare(a.date));
}

function combinations(frequency, size) {
  const candidates = frequency.slice(0, 12);
  const items = [];
  const build = (start, picked) => {
    if (picked.length === size) {
      items.push({ numbers: picked.map((item) => item.number), frequency: picked.reduce((sum, item) => sum + item.frequency, 0) });
      return;
    }
    for (let index = start; index < candidates.length; index += 1) build(index + 1, [...picked, candidates[index]]);
  };
  build(0, []);
  return items.sort((a, b) => b.frequency - a.frequency).slice(0, 20);
}

export async function advanced(req, res, next) {
  try {
    const range = getRange(req.query);
    const draws = await rangeDraws(range);
    const threeDigitDraws = await rangeDraws({ ...range, digits: 3 });
    const frequency = frequencyFrom(draws);
    const threeDigitFrequency = frequencyFrom(threeDigitDraws);
    res.json({
      ...range,
      drawCount: draws.length,
      frequency: frequency.slice(0, 30),
      frequencyThreeDigits: threeDigitFrequency.slice(0, 30),
      doubles: repeats(draws, 2).slice(0, 30),
      triples: repeats(draws, 3).slice(0, 30),
      missHeads: missingRuns(draws, 0),
      missTails: missingRuns(draws, 1),
      pairs: combinations(frequency, 2),
      triplesCombination: combinations(frequency, 3),
    });
  } catch (error) { next(error); }
}

function fiftyPairs() {
  const pairs = [['00', '55'], ['11', '66'], ['22', '77'], ['33', '88'], ['44', '99']];
  for (let tens = 0; tens <= 9; tens += 1) for (let units = tens + 1; units <= 9; units += 1) pairs.push([`${tens}${units}`, `${units}${tens}`]);
  return pairs;
}

export async function tripleReport(req, res, next) {
  try {
    if (!isDate(req.query.date)) return res.status(400).json({ message: 'Chọn ngày theo định dạng YYYY-MM-DD.' });
    const target = (req.query.numbers || '').split(',').map((number) => number.trim()).filter((number) => /^\d{2}$/.test(number));
    if (target.length !== 3) return res.status(400).json({ message: 'Nhập đúng ba lô, ví dụ 00,01,02 hoặc 01,01,10.' });
    const window = ['1', '2', '3'].includes(req.query.window) ? Number(req.query.window) : 3;
    const draws = await rangeDraws({ from: '2010-01-01', to: req.query.date, prize: 'all' });
    const index = draws.findIndex((draw) => draw.date === req.query.date);
    if (index < 0) return res.status(404).json({ message: 'Chưa có dữ liệu cho ngày đã chọn.' });
    const pairStats = fiftyPairs().map((numbers) => ({ numbers, wins: 0, misses: 0 }));
    let signals = 0;
    for (let position = 0; position < index; position += 1) {
      const available = new Map();
      draws[position].numbers.forEach((number) => available.set(number, (available.get(number) || 0) + 1));
      const required = new Map();
      target.forEach((number) => required.set(number, (required.get(number) || 0) + 1));
      if (![...required].every(([number, count]) => (available.get(number) || 0) >= count)) continue;
      signals += 1;
      const future = draws.slice(position + 1, position + 1 + window).flatMap((draw) => draw.numbers);
      pairStats.forEach((pair) => {
        if (future.some((number) => pair.numbers.includes(number))) pair.wins += 1;
        else pair.misses += 1;
      });
    }
    const items = pairStats.map((item) => ({ ...item, rate: signals ? Math.round((item.wins / signals) * 1000) / 10 : 0 })).sort((a, b) => b.rate - a.rate || b.wins - a.wins);
    res.json({ date: req.query.date, target, window, signals, items });
  } catch (error) { next(error); }
}

const bacNhoRules = [
  { trigger: ['00'], targets: ['10', '99'] },
  { trigger: ['01', '10'], targets: ['06', '60', '89', '98'] },
  { trigger: ['02', '20'], targets: ['12', '21', '22'] },
  { trigger: ['03', '30'], targets: ['13', '31', '79', '97'] },
  { trigger: ['04', '40'], targets: ['14', '41', '59', '95'] },
  { trigger: ['05', '50'], targets: ['15', '51', '49', '94'] },
];

const duong = { 0: '5', 1: '6', 2: '7', 3: '8', 4: '9', 5: '0', 6: '1', 7: '2', 8: '3', 9: '4' };
const am = { 0: '7', 1: '4', 2: '9', 3: '6', 4: '1', 5: '8', 6: '3', 7: '0', 8: '5', 9: '2' };

function mapNumber(value, map) {
  return value.split('').map((digit) => map[digit]).join('');
}

async function strategyDraws() {
  const result = await pool.query(
    `SELECT draw_date::text AS draw_date, prize_code, numbers FROM lottery_prizes
     ORDER BY draw_date, prize_code`,
  );
  const grouped = new Map();
  for (const row of result.rows) {
    if (!grouped.has(row.draw_date)) grouped.set(row.draw_date, { date: row.draw_date, prizes: {}, numbers: [] });
    const draw = grouped.get(row.draw_date);
    draw.prizes[row.prize_code] = row.numbers;
    draw.numbers.push(...row.numbers.map((number) => number.slice(-2)));
    draw.threeNumbers = [...(draw.threeNumbers || []), ...row.numbers.filter((number) => number.length >= 3).map((number) => number.slice(-3))];
  }
  return [...grouped.values()];
}

function fixedSignals(draw) {
  return bacNhoRules
    .filter((rule) => rule.trigger.some((number) => draw.numbers.includes(number)))
    .map((rule) => ({ formula: `Bạc nhớ: ${rule.trigger.join(' / ')}`, rule: `Bạc nhớ: ${rule.trigger.join(' / ')}`, targets: rule.targets }));
}

function bongSignals(draw) {
  const db = draw.prizes.db?.[0];
  if (!db) return [];
  const source = db.slice(-2);
  return [
    { formula: `Bóng dương GĐB ${source}`, rule: 'Bóng dương GĐB', targets: [mapNumber(source, duong)] },
    { formula: `Bóng âm GĐB ${source}`, rule: 'Bóng âm GĐB', targets: [mapNumber(source, am)] },
  ];
}

function g7Signals(draw) {
  const g7 = draw.prizes.g7 || [];
  if (g7.length < 2) return [];
  const target = `${g7[0][0]}${g7[1].slice(-1)}`;
  return [{ formula: `Ghép G7 (${g7[0]} · ${g7[1]})`, rule: 'Ghép G7', targets: [target, target.split('').reverse().join('')] }];
}

function specialSignals(draw) {
  const db = draw.prizes.db?.[0];
  const g4 = draw.prizes.g4?.[0];
  const g5 = draw.prizes.g5?.[0];
  if (!db || !g4 || !g5) return [];
  const tail = db.slice(-1);
  return [
    { formula: `GĐB đuôi ${tail} ghép G4.1 ${g4[0]}`, rule: 'GĐB ghép G4.1', targets: [`${tail}${g4[0]}`, `${g4[0]}${tail}`] },
    { formula: `GĐB đuôi ${tail} ghép G5.1 ${g5[0]}`, rule: 'GĐB ghép G5.1', targets: [`${tail}${g5[0]}`, `${g5[0]}${tail}`] },
  ];
}

function threeDigitSignals(derive) {
  return (draw) => derive(draw).map((signal) => ({
    ...signal,
    formula: `${signal.formula} · 3 số`,
    rule: `${signal.rule || signal.formula} · 3 số`,
    targets: signal.targets.flatMap((tail) => Array.from({ length: 10 }, (_, prefix) => `${prefix}${tail}`)),
  }));
}

function evaluateSignals(draws, index, derive, window, startIndex = 0, numberKey = 'numbers') {
  const totals = new Map();
  for (let position = startIndex; position + window < index; position += 1) {
    const future = draws.slice(position + 1, position + 1 + window).flatMap((draw) => draw[numberKey]);
    derive(draws[position]).forEach((signal) => {
      const item = totals.get(signal.rule || signal.formula) || { signals: 0, wins: 0, targetWins: signal.targets.map(() => 0) };
      item.signals += 1;
      if (signal.targets.some((number) => future.includes(number))) item.wins += 1;
      signal.targets.forEach((number, targetIndex) => {
        if (future.includes(number)) item.targetWins[targetIndex] += 1;
      });
      totals.set(signal.rule || signal.formula, item);
    });
  }
  return totals;
}

function ratesByDay(draws, index, derive, rule, targetIndexes, window, startIndex, numberKey = 'numbers') {
  let signals = 0;
  const wins = Array.from({ length: window }, () => 0);
  for (let position = startIndex; position + window < index; position += 1) {
    const signal = derive(draws[position]).find((item) => (item.rule || item.formula) === rule);
    const targets = signal ? targetIndexes.map((targetIndex) => signal.targets[targetIndex]).filter(Boolean) : [];
    if (!targets.length) continue;
    signals += 1;
    draws.slice(position + 1, position + 1 + window).forEach((draw, dayIndex) => {
      if (targets.some((target) => draw[numberKey].includes(target))) wins[dayIndex] += 1;
    });
  }
  return wins.map((value, index) => ({ day: index + 1, wins: value, rate: signals ? Math.round(value * 1000 / signals) / 10 : 0 }));
}

function targetDayOneRates(draws, index, derive, rule, startIndex, numberKey = 'numbers') {
  let signals = 0;
  const wins = [];
  for (let position = startIndex; position + 1 < index; position += 1) {
    const signal = derive(draws[position]).find((item) => (item.rule || item.formula) === rule);
    if (!signal) continue;
    signals += 1;
    signal.targets.forEach((target, targetIndex) => {
      if (draws[position + 1][numberKey].includes(target)) wins[targetIndex] = (wins[targetIndex] || 0) + 1;
    });
  }
  return { signals, wins };
}

function chanceOfAtLeastOneHit(universe, targetCount, actualCount) {
  if (!targetCount || !actualCount) return 0;
  let noHit = 1;
  for (let position = 0; position < actualCount; position += 1) {
    noHit *= Math.max(0, universe - targetCount - position) / Math.max(1, universe - position);
  }
  return 1 - noHit;
}

function buildStrategyReport(draws, index, definitions, numberKey, window, startIndex, options = {}) {
  const needsDayFirstMetrics = options.selectionMode === 'day-first-wilson';
  const wilsonLower = (wins, signals) => {
    if (!signals) return 0;
    const z = 1.96;
    const rate = wins / signals;
    const denominator = 1 + (z * z / signals);
    const center = rate + (z * z / (2 * signals));
    const margin = z * Math.sqrt((rate * (1 - rate) / signals) + (z * z / (4 * signals * signals)));
    return (center - margin) / denominator;
  };
  const candidateRepetitionCache = new WeakMap();
  const candidateRepetition = (derive, rule, targetIndex) => {
    const cacheKey = `${rule}::${targetIndex}`;
    const cache = candidateRepetitionCache.get(derive) || new Map();
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const outcomes = [];
    for (let position = startIndex + 1; position + 1 < index; position += 1) {
      const signal = derive(draws[position]).find((item) => (item.rule || item.formula) === rule);
      const previous = derive(draws[position - 1]).find((item) => (item.rule || item.formula) === rule);
      const target = signal?.targets[targetIndex];
      if (!target) continue;
      const repeatsPrevious = previous?.targets.includes(target) || false;
      outcomes.push({ repeatsPrevious, hit: draws[position + 1][numberKey].includes(target) });
    }
    const recentOutcomes = outcomes.slice(-60);
    const repeated = recentOutcomes.filter((outcome) => outcome.repeatsPrevious);
    const fresh = recentOutcomes.filter((outcome) => !outcome.repeatsPrevious);
    const repeatedWins = repeated.filter((outcome) => outcome.hit).length;
    const freshWins = fresh.filter((outcome) => outcome.hit).length;
    const current = derive(draws[index]).find((item) => (item.rule || item.formula) === rule)?.targets[targetIndex];
    const previous = index > startIndex ? derive(draws[index - 1]).find((item) => (item.rule || item.formula) === rule)?.targets || [] : [];
    const currentRepeatsPrevious = Boolean(current && previous.includes(current));
    let repeatMissStreak = 0;
    for (let position = outcomes.length - 1; position >= 0; position -= 1) {
      if (!outcomes[position].repeatsPrevious || outcomes[position].hit) break;
      repeatMissStreak += 1;
    }
    const repeatedWilson = wilsonLower(repeatedWins, repeated.length);
    const freshWilson = wilsonLower(freshWins, fresh.length);
    const repeatedIsProven = repeated.length >= 8 && repeatedWilson > freshWilson;
    const profile = {
      currentRepeatsPrevious,
      repeatSignals: repeated.length,
      repeatWins: repeatedWins,
      repeatWilson: repeatedWilson,
      freshSignals: fresh.length,
      freshWins,
      freshWilson,
      repeatMissStreak,
      repeatedIsProven,
      penalty: currentRepeatsPrevious && !repeatedIsProven
        ? Math.min(0.075, 0.025 + (0.0125 * Math.min(repeatMissStreak, 4)))
        : 0,
    };
    cache.set(cacheKey, profile);
    candidateRepetitionCache.set(derive, cache);
    return profile;
  };
  const items = definitions.flatMap(([group, derive]) => {
    const history = evaluateSignals(draws, index, derive, window, startIndex, numberKey);
    return derive(draws[index]).map((signal) => {
      const stats = history.get(signal.rule || signal.formula) || { signals: 0, wins: 0, targetWins: [] };
      const dayOne = needsDayFirstMetrics
        ? targetDayOneRates(draws, index, derive, signal.rule || signal.formula, startIndex, numberKey)
        : { signals: 0, wins: [] };
      const targetStats = signal.targets.map((number, targetIndex) => {
        const wins = stats.targetWins[targetIndex] || 0;
        const repetition = candidateRepetition(derive, signal.rule || signal.formula, targetIndex);
        return {
          number,
          index: targetIndex,
          wins,
          rate: stats.signals ? Math.round(wins * 1000 / stats.signals) / 10 : 0,
          day1Wins: dayOne.wins[targetIndex] || 0,
          day1Rate: dayOne.signals ? Math.round((dayOne.wins[targetIndex] || 0) * 1000 / dayOne.signals) / 10 : 0,
          repetition,
        };
      }).sort((a, b) => {
        const aScore = (options.selectionMode === 'day-first-wilson' ? a.day1Rate / 100 : a.rate / 100) - a.repetition.penalty;
        const bScore = (options.selectionMode === 'day-first-wilson' ? b.day1Rate / 100 : b.rate / 100) - b.repetition.penalty;
        if (Math.abs(bScore - aScore) > 0.0001) return bScore - aScore;
        if (options.selectionMode === 'day-first-wilson') return b.day1Wins - a.day1Wins || b.rate - a.rate || a.number.localeCompare(b.number);
        return b.wins - a.wins || a.number.localeCompare(b.number);
      }).slice(0, 2);
      return { group, ...signal, targets: targetStats.map((item) => item.number), targetStats, byDay: ratesByDay(draws, index, derive, signal.rule || signal.formula, targetStats.map((item) => item.index), window, startIndex, numberKey), signals: stats.signals, wins: targetStats[0]?.wins || 0, misses: stats.signals - (targetStats[0]?.wins || 0), rate: targetStats[0]?.rate || 0 };
    });
  });
  const models = definitions.flatMap(([group, derive]) => derive(draws[index]).map((signal) => {
    const item = items.find((value) => value.group === group && value.formula === signal.formula);
    return item?.targetStats[0] ? { group, derive, rule: signal.rule || signal.formula, item, targetIndex: item.targetStats[0].index } : null;
  }).filter(Boolean));
  const scorePlan = (modelsInPlan) => {
    let signals = 0;
    let wins = 0;
    let comboWins = 0;
    const dayWins = Array.from({ length: window }, () => 0);
    const cumulativeWins = Array.from({ length: window }, () => 0);
    const dayOneOutcomes = [];
    const repetitionOutcomes = [];
    const targetsFor = (position) => modelsInPlan.map((model) => model.derive(draws[position])
      .find((signal) => (signal.rule || signal.formula) === model.rule)?.targets[model.targetIndex]);
    for (let position = startIndex; position + window < index; position += 1) {
      const targets = targetsFor(position);
      if (targets.some((target) => !target)) continue;
      signals += 1;
      const futureDays = draws.slice(position + 1, position + 1 + window);
      const dayOneNumbers = [...new Set(futureDays[0]?.[numberKey] || [])];
      dayOneOutcomes.push({
        hit: targets.some((target) => dayOneNumbers.includes(target)),
        baseline: chanceOfAtLeastOneHit(numberKey === 'threeNumbers' ? 1000 : 100, new Set(targets).size, dayOneNumbers.length),
      });
      const previousTargets = position > startIndex ? targetsFor(position - 1) : [];
      const repeatsPrevious = previousTargets.some((target) => targets.includes(target));
      repetitionOutcomes.push({ repeatsPrevious, hit: targets.some((target) => dayOneNumbers.includes(target)) });
      const future = futureDays.flatMap((draw) => draw[numberKey]);
      if (targets.some((target) => future.includes(target))) wins += 1;
      if (targets.length > 1 && targets.every((target) => future.includes(target))) comboWins += 1;
      futureDays.forEach((draw, dayIndex) => {
        if (targets.some((target) => draw[numberKey].includes(target))) dayWins[dayIndex] += 1;
        const throughDay = futureDays.slice(0, dayIndex + 1).flatMap((futureDraw) => futureDraw[numberKey]);
        if (targets.some((target) => throughDay.includes(target))) cumulativeWins[dayIndex] += 1;
      });
    }
    const recentDayOne = dayOneOutcomes.slice(-60);
    const averageBaseline = (rows) => rows.length ? rows.reduce((total, row) => total + row.baseline, 0) / rows.length : 0;
    const day1Wins = dayWins[0] || 0;
    const recentDay1Wins = recentDayOne.filter((row) => row.hit).length;
    const recentRepetitionOutcomes = repetitionOutcomes.slice(-60);
    const repeated = recentRepetitionOutcomes.filter((row) => row.repeatsPrevious);
    const fresh = recentRepetitionOutcomes.filter((row) => !row.repeatsPrevious);
    const repeatedWins = repeated.filter((row) => row.hit).length;
    const freshWins = fresh.filter((row) => row.hit).length;
    const currentTargets = targetsFor(index).filter(Boolean);
    const previousTargets = index > startIndex ? targetsFor(index - 1).filter(Boolean) : [];
    const currentRepeatsPrevious = currentTargets.some((target) => previousTargets.includes(target));
    let repeatMissStreak = 0;
    for (let position = repetitionOutcomes.length - 1; position >= 0; position -= 1) {
      const outcome = repetitionOutcomes[position];
      if (!outcome.repeatsPrevious || outcome.hit) break;
      repeatMissStreak += 1;
    }
    const repeatedWilson = wilsonLower(repeatedWins, repeated.length);
    const freshWilson = wilsonLower(freshWins, fresh.length);
    const repeatedIsProven = repeated.length >= 8 && repeatedWilson > freshWilson;
    const repetitionPenalty = currentRepeatsPrevious && !repeatedIsProven
      ? Math.min(0.075, 0.025 + (0.0125 * Math.min(repeatMissStreak, 4)))
      : 0;
    return {
      models: modelsInPlan, signals, wins, comboWins, dayWins, cumulativeWins,
      rate: signals ? Math.round(wins * 1000 / signals) / 10 : 0,
      comboRate: signals ? Math.round(comboWins * 1000 / signals) / 10 : 0,
      day1Wins,
      day1Rate: signals ? day1Wins / signals : 0,
      day1Baseline: averageBaseline(dayOneOutcomes),
      recentDay1Signals: recentDayOne.length,
      recentDay1Wins,
      recentDay1Rate: recentDayOne.length ? recentDay1Wins / recentDayOne.length : 0,
      recentDay1Baseline: averageBaseline(recentDayOne),
      repetition: {
        currentRepeatsPrevious,
        repeatSignals: repeated.length,
        repeatWins: repeatedWins,
        repeatWilson: repeatedWilson,
        freshSignals: fresh.length,
        freshWins,
        freshWilson,
        repeatMissStreak,
        penalty: repetitionPenalty,
        repeatedIsProven,
      },
    };
  };
  const plans = models.flatMap((model, modelIndex) => [
    scorePlan([model]),
    ...models.slice(modelIndex + 1).filter((other) => other.group !== model.group).map((other) => scorePlan([model, other])),
  ]);
  const dayFirstScore = (plan) => plan.cumulativeWins.map((wins) => wilsonLower(wins, plan.signals));
  const dayFirstCompare = (a, b) => {
    const aScores = dayFirstScore(a);
    const bScores = dayFirstScore(b);
    aScores[0] = (aScores[0] || 0) - a.repetition.penalty;
    bScores[0] = (bScores[0] || 0) - b.repetition.penalty;
    for (let day = 0; day < Math.max(aScores.length, bScores.length); day += 1) {
      const difference = (bScores[day] || 0) - (aScores[day] || 0);
      if (Math.abs(difference) > 0.0001) return difference;
    }
    return b.signals - a.signals;
  };
  const planCompare = options.selectionMode === 'day-first-wilson'
    ? dayFirstCompare
    : (a, b) => (b.rate - b.repetition.penalty) - (a.rate - a.repetition.penalty) || b.signals - a.signals;
  const minimumPlanSignals = Number.isInteger(options.minimumPlanSignals) ? options.minimumPlanSignals : 30;
  const eligible = plans.filter((plan) => plan.signals >= minimumPlanSignals).sort(planCompare);
  const selectedPlan = eligible[0] || plans.sort(planCompare)[0];
  const onePlans = plans.filter((plan) => plan.models.length === 1);
  const eligibleOne = onePlans.filter((plan) => plan.signals >= 30).sort(planCompare);
  const selectedOne = eligibleOne[0] || onePlans.sort(planCompare)[0];
  const xienPlans = plans.filter((plan) => plan.models.length === 2);
  const eligibleXien = xienPlans.filter((plan) => plan.signals >= 30).sort((a, b) => b.comboRate - a.comboRate || b.signals - a.signals);
  const selectedXien = eligibleXien[0] || xienPlans.sort((a, b) => b.comboRate - a.comboRate || b.signals - a.signals)[0];
  const repeatPolicy = (plan) => plan ? {
    currentRepeatsPrevious: plan.repetition.currentRepeatsPrevious,
    repeatSignals: plan.repetition.repeatSignals,
    repeatWins: plan.repetition.repeatWins,
    repeatWilson: Math.round(plan.repetition.repeatWilson * 1000) / 10,
    freshSignals: plan.repetition.freshSignals,
    freshWins: plan.repetition.freshWins,
    freshWilson: Math.round(plan.repetition.freshWilson * 1000) / 10,
    repeatMissStreak: plan.repetition.repeatMissStreak,
    penalty: Math.round(plan.repetition.penalty * 1000) / 10,
    repeatedIsProven: plan.repetition.repeatedIsProven,
  } : null;
  const recommendation = selectedPlan ? {
    group: selectedPlan.models.length > 1 ? 'Kết hợp 2 phương pháp' : selectedPlan.models[0].group,
    formula: selectedPlan.models.map((model) => model.item.formula).join(' + '),
    targets: selectedPlan.models.map((model) => model.item.targetStats[0].number),
    signals: selectedPlan.signals,
    wins: selectedPlan.wins,
    misses: selectedPlan.signals - selectedPlan.wins,
    rate: selectedPlan.rate,
    cumulativeWins: selectedPlan.cumulativeWins,
    dayFirstWilson: selectedPlan.cumulativeWins.map((wins) => Math.round(wilsonLower(wins, selectedPlan.signals) * 1000) / 10),
    day1Rate: Math.round(selectedPlan.day1Rate * 1000) / 10,
    day1Baseline: Math.round(selectedPlan.day1Baseline * 1000) / 10,
    day1Wilson: Math.round(wilsonLower(selectedPlan.day1Wins, selectedPlan.signals) * 1000) / 10,
    recentDay1Signals: selectedPlan.recentDay1Signals,
    recentDay1Rate: Math.round(selectedPlan.recentDay1Rate * 1000) / 10,
    recentDay1Baseline: Math.round(selectedPlan.recentDay1Baseline * 1000) / 10,
    repeatPolicy: repeatPolicy(selectedPlan),
    byDay: selectedPlan.dayWins.map((wins, dayIndex) => ({ day: dayIndex + 1, wins, rate: selectedPlan.signals ? Math.round(wins * 1000 / selectedPlan.signals) / 10 : 0 })),
  } : null;
  const recommendationOne = selectedOne ? { targets: selectedOne.models.map((model) => model.item.targetStats[0].number), formula: selectedOne.models.map((model) => model.item.formula).join(' + '), signals: selectedOne.signals, wins: selectedOne.wins, rate: selectedOne.rate, repeatPolicy: repeatPolicy(selectedOne), byDay: selectedOne.dayWins.map((wins, dayIndex) => ({ day: dayIndex + 1, wins, rate: selectedOne.signals ? Math.round(wins * 1000 / selectedOne.signals) / 10 : 0 })) } : null;
  const recommendationXien = selectedXien ? { targets: selectedXien.models.map((model) => model.item.targetStats[0].number), formula: selectedXien.models.map((model) => model.item.formula).join(' + '), signals: selectedXien.signals, wins: selectedXien.comboWins, rate: selectedXien.comboRate } : null;
  return { items, recommendation, recommendationOne, recommendationXien };
}

function addDays(date, amount) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function homepageForecastRows(twoNumber, threeNumber) {
  const two = twoNumber.recommendation;
  const twoOne = twoNumber.recommendationOne;
  const twoXien = twoNumber.recommendationXien || two;
  const three = threeNumber.recommendation;
  const item = (category, numbers, source) => ({ category, numbers, formula: source.formula, rate: source.rate, wins: source.wins, signals: source.signals });
  return [
    item('2so', two.targets, two),
    item('3so', three.targets, three),
    item('lo-xien', twoXien.targets, twoXien),
    item('de', twoOne.targets.slice(0, 1), twoOne),
    item('cap-so', two.targets, two),
    item('dac-biet', three.targets.slice(0, 1), three),
  ];
}

export async function refreshHomepageForecasts(targetDates) {
  const draws = await strategyDraws();
  const definitions = [
    ['Bạc nhớ D+1', fixedSignals], ['Bóng âm – dương', bongSignals], ['Ghép giải bảy', g7Signals], ['Ghép GĐB – G4 – G5', specialSignals],
  ];
  const threeNumberDefinitions = definitions.map(([group, derive]) => [group, threeDigitSignals(derive)]);
  const from = '2019-01-01';
  const startIndex = Math.max(0, draws.findIndex((draw) => draw.date >= from));
  for (const targetDate of targetDates) {
    let signalIndex = -1;
    for (let index = draws.length - 1; index >= 0; index -= 1) {
      if (draws[index].date < targetDate) { signalIndex = index; break; }
    }
    if (signalIndex <= startIndex) continue;
    const twoNumber = buildStrategyReport(draws, signalIndex, definitions, 'numbers', 1, startIndex);
    const threeNumber = buildStrategyReport(draws, signalIndex, threeNumberDefinitions, 'threeNumbers', 1, startIndex);
    for (const row of homepageForecastRows(twoNumber, threeNumber)) {
      await pool.query(
        `INSERT INTO homepage_forecasts (target_date, category, numbers, formula, rate, wins, signals, generated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (target_date, category) DO UPDATE SET numbers = EXCLUDED.numbers, formula = EXCLUDED.formula, rate = EXCLUDED.rate, wins = EXCLUDED.wins, signals = EXCLUDED.signals, generated_at = NOW()`,
        [targetDate, row.category, JSON.stringify(row.numbers), row.formula, row.rate, row.wins, row.signals],
      );
    }
  }
}

export async function homepageForecasts(req, res, next) {
  try {
    const today = isDate(req.query.date) ? req.query.date : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const dates = [-2, -1, 0].map((offset) => addDays(today, offset));
    const [forecasts, vipHistory, vipSnapshots, actualPrizes] = await Promise.all([
      pool.query('SELECT target_date::text AS target_date, category, numbers, formula, rate::float AS rate, wins, signals, generated_at FROM homepage_forecasts WHERE target_date = ANY($1::date[]) ORDER BY target_date, category', [dates]),
      pool.query(`SELECT h.target_date::text AS target_date, h.vip_mode, h.number_size, h.window_size, h.payload AS history_payload, s.payload AS snapshot_payload
        FROM vip_result_history h
        JOIN vip_strategy_snapshots s ON s.target_date = h.target_date AND s.vip_mode = h.vip_mode AND s.number_size = h.number_size AND s.window_size = h.window_size
        WHERE h.target_date = ANY($1::date[])`, [dates.slice(0, 2)]),
      pool.query('SELECT vip_mode, number_size, window_size, payload, generated_at FROM vip_strategy_snapshots WHERE target_date = $1', [today]),
      pool.query('SELECT draw_date::text AS date, numbers FROM lottery_prizes WHERE draw_date = ANY($1::date[])', [dates.slice(0, 2)]),
    ]);

    const digitsForCategory = (category) => ['3so', 'dac-biet'].includes(category) ? 3 : 2;
    const historyByDateAndSize = new Map();
    vipHistory.rows.forEach((row) => {
      const recommendation = row.snapshot_payload?.recommendation;
      if (!recommendation) return;
      const key = `${row.target_date}-${row.number_size}`;
      const current = historyByDateAndSize.get(key);
      if (!current || recommendation.rate > current.recommendation.rate || (recommendation.rate === current.recommendation.rate && recommendation.signals > current.recommendation.signals)) {
        historyByDateAndSize.set(key, { ...row, recommendation });
      }
    });
    const actualByDate = new Map();
    actualPrizes.rows.forEach(row => actualByDate.set(row.date, [...(actualByDate.get(row.date) || []), ...row.numbers.map(String)]));
    const resultRows = forecasts.rows.map((row) => {
      if (!dates.slice(0, 2).includes(row.target_date)) return row;
      const digits = digitsForCategory(row.category);
      const history = historyByDateAndSize.get(`${row.target_date}-${digits}`);
      const firstDay = history?.history_payload?.byDay?.find((day) => day.day === 1);
      const actual = actualByDate.get(row.target_date) || [];
      if (!firstDay?.available && actual.length !== 27) return row;
      const hits = actual.filter(number => number.length >= digits && (row.numbers || []).map(String).includes(number.slice(-digits)));
      const matched = firstDay?.available ? firstDay.matched || [] : [...new Set(hits.map(number => number.slice(-digits)))];
      return {
        ...row,
        numbers: matched,
        formula: history ? `VIP ${history.vip_mode === 'vip1' ? '1' : '2'} · Khung ${history.window_size} ngày · ${history.recommendation.formula}` : row.formula,
        is_result: true,
        hits: firstDay?.available ? firstDay.hits || 0 : hits.length,
        rate: matched.length ? 100 : 0,
      };
    });

    const vipBySize = new Map();
    vipSnapshots.rows.forEach((row) => {
      const recommendation = row.payload?.recommendation;
      if (!recommendation?.targets?.length) return;
      const current = vipBySize.get(row.number_size);
      const better = !current || recommendation.rate > current.recommendation.rate || (recommendation.rate === current.recommendation.rate && recommendation.signals > current.recommendation.signals);
      if (better) vipBySize.set(row.number_size, { ...row, recommendation });
    });
    const vipRows = ['2so', '3so', 'lo-xien', 'de', 'cap-so', 'dac-biet'].map((category) => {
      const numberSize = digitsForCategory(category);
      const snapshot = vipBySize.get(numberSize);
      if (!snapshot) return null;
      const targets = snapshot.recommendation.targets.map(String);
      return {
        target_date: today,
        category,
        numbers: ['de', 'dac-biet'].includes(category) ? targets.slice(0, 1) : targets,
        formula: `VIP ${snapshot.vip_mode === 'vip1' ? '1' : '2'} · Khung ${snapshot.window_size} ngày · ${snapshot.recommendation.formula}`,
        rate: snapshot.recommendation.rate,
        wins: snapshot.recommendation.wins,
        signals: snapshot.recommendation.signals,
        generated_at: snapshot.generated_at,
        is_vip_best: true,
      };
    }).filter(Boolean);
    const items = [...resultRows.filter((row) => row.target_date !== today), ...vipRows];
    res.json({ dates, items, ready: items.length === dates.length * 6 });
  } catch (error) { next(error); }
}

function rangeCandidates(draws, index, definitions, numberKey, window, options = {}) {
  const yearStarts = [...new Set(draws.slice(0, index).map((draw) => draw.date.slice(0, 4)))].map((year) => `${year}-01-01`);
  return yearStarts.map((from) => {
    const startIndex = Math.max(0, draws.findIndex((draw) => draw.date >= from));
    const report = buildStrategyReport(draws, index, definitions, numberKey, window, startIndex, options);
    return { from, report };
  }).filter((item) => item.report.recommendation);
}

function practicalRangeCandidates(draws, index, definitions, numberKey, window) {
  return rangeCandidates(draws, index, definitions, numberKey, window, {
    selectionMode: 'day-first-wilson',
    minimumPlanSignals: 120,
  });
}

function practicalVipCompare(a, b) {
  const left = a.report.recommendation;
  const right = b.report.recommendation;
  return right.day1Wilson - left.day1Wilson
    || (right.recentDay1Rate - right.recentDay1Baseline) - (left.recentDay1Rate - left.recentDay1Baseline)
    || right.day1Rate - left.day1Rate
    || right.signals - left.signals;
}

function selectPracticalVip(candidates, vipMode, minimumSignals) {
  const usable = candidates.filter((item) => item.report.recommendation?.targets?.length);
  if (!usable.length) return { items: [], recommendation: null, recommendationOne: null, recommendationXien: null, auto: true, vipMode, minimumSignals, withheld: { reason: 'Không có dữ liệu đủ để kiểm định.' } };
  const qualified = usable.filter((item) => {
    const recommendation = item.report.recommendation;
    return recommendation.signals >= minimumSignals
      && recommendation.day1Wilson > recommendation.day1Baseline
      && recommendation.recentDay1Signals >= 60
      && recommendation.recentDay1Rate > recommendation.recentDay1Baseline;
  }).sort(practicalVipCompare);
  if (qualified.length) {
    const selected = qualified[0];
    return { ...selected.report, from: selected.from, auto: true, vipMode, minimumSignals, practical: true };
  }
  const diagnostic = [...usable].sort(practicalVipCompare)[0];
  return {
    ...diagnostic.report,
    recommendation: null,
    recommendationOne: null,
    recommendationXien: null,
    from: diagnostic.from,
    auto: true,
    vipMode,
    minimumSignals,
    practical: true,
    withheld: {
      reason: 'Chưa có cặp vượt baseline D+1 và duy trì tốt trong 60 kỳ gần nhất.',
      day1Wilson: diagnostic.report.recommendation.day1Wilson,
      day1Baseline: diagnostic.report.recommendation.day1Baseline,
      recentDay1Rate: diagnostic.report.recommendation.recentDay1Rate,
      recentDay1Baseline: diagnostic.report.recommendation.recentDay1Baseline,
    },
  };
}

function selectVipWinRate(candidates) {
  const eligible = candidates.filter((item) => item.report.recommendation.signals >= 30);
  const selected = (eligible.length ? eligible : candidates).sort((a, b) => b.report.recommendation.rate - a.report.recommendation.rate || b.report.recommendation.signals - a.report.recommendation.signals)[0];
  return { ...selected.report, from: selected.from, auto: true, vipMode: 'vip1' };
}

function selectVipSample(candidates) {
  const maxSignals = Math.max(...candidates.map((item) => item.report.recommendation.signals), 1);
  const minimumSignals = Math.max(120, Math.ceil(maxSignals * 0.45));
  const eligible = candidates.filter((item) => item.report.recommendation.signals >= minimumSignals);
  const selected = (eligible.length ? eligible : candidates).sort((a, b) => b.report.recommendation.rate - a.report.recommendation.rate || b.report.recommendation.signals - a.report.recommendation.signals)[0];
  return { ...selected.report, from: selected.from, auto: true, vipMode: 'vip2', minimumSignals };
}

// Replay local, tách biệt hoàn toàn với snapshot/VIP đang phục vụ người dùng.
// targetDate chỉ được chấm sau khi dự báo đã được tạo bằng sourceDate = D-1.
export async function replayLegacyVipPriorities({ from, to, windows = [1, 2, 3], onProgress = null }) {
  if (!isDate(from) || !isDate(to) || from > to) throw new Error('Khoảng ngày replay không hợp lệ.');
  const draws = await strategyDraws();
  const byDate = new Map(draws.map((draw) => [draw.date, draw]));
  const definitions = [
    ['Bạc nhớ D+1', fixedSignals], ['Bóng âm – dương', bongSignals], ['Ghép giải bảy', g7Signals], ['Ghép GĐB – G4 – G5', specialSignals],
  ];
  const targetDates = draws.filter((draw) => draw.date >= from && draw.date <= to).map((draw) => draw.date);
  const rows = [];
  for (let completed = 0; completed < targetDates.length; completed += 1) {
    const targetDate = targetDates[completed];
    const sourceDate = addDays(targetDate, -1);
    const sourceIndex = draws.findIndex((draw) => draw.date === sourceDate);
    if (sourceIndex < 0) continue;
    for (const window of windows.map(Number).filter((value) => [1, 2, 3].includes(value))) {
      const candidates = rangeCandidates(draws, sourceIndex, definitions, 'numbers', window);
      for (const [vipMode, select] of [['vip1', selectVipWinRate], ['vip2', selectVipSample]]) {
        const report = select(candidates);
        if (!report?.recommendation || !report?.recommendationOne) continue;
        const days = Array.from({ length: window }, (_, offset) => {
          const date = addDays(targetDate, offset);
          const draw = byDate.get(date);
          return { date, available: Boolean(draw), actual: [...new Set(draw?.numbers || [])] };
        });
        rows.push({
          targetDate,
          sourceDate,
          vipMode,
          window,
          sampleFrom: report.from,
          legacyOne: [...new Set(report.recommendationOne.targets.map(String))].slice(0, 1),
          legacyTwo: [...new Set(report.recommendation.targets.map(String))].slice(0, 2),
          sources: report.items.map((item) => ({
            group: item.group,
            rule: item.rule || item.formula,
            formula: item.formula,
            targets: [...new Set((item.targets || []).map(String))],
          })),
          days,
        });
      }
    }
    onProgress?.({ completed: completed + 1, total: targetDates.length, targetDate, rows: rows.length });
  }
  return { from, to, windows, rows };
}

function selectVipDayFirst(candidates) {
  const maxSignals = Math.max(...candidates.map((item) => item.report.recommendation.signals), 1);
  const minimumSignals = Math.max(120, Math.ceil(maxSignals * 0.45));
  const eligible = candidates.filter((item) => item.report.recommendation.signals >= minimumSignals);
  const compare = (a, b) => {
    const aScores = a.report.recommendation.dayFirstWilson || [];
    const bScores = b.report.recommendation.dayFirstWilson || [];
    for (let day = 0; day < Math.max(aScores.length, bScores.length); day += 1) {
      const difference = (bScores[day] || 0) - (aScores[day] || 0);
      if (Math.abs(difference) > 0.01) return difference;
    }
    return b.report.recommendation.signals - a.report.recommendation.signals;
  };
  const selected = (eligible.length ? eligible : candidates).sort(compare)[0];
  return { ...selected.report, from: selected.from, auto: true, vipMode: 'vip2-day-first', minimumSignals };
}

export async function backtestVip2DayFirst({ from, to, windows = [1, 2, 3], variant = 'range-only' }) {
  const draws = await strategyDraws();
  const drawsByDate = new Map(draws.map((draw) => [draw.date, draw]));
  const definitions = [
    ['Bạc nhớ D+1', fixedSignals], ['Bóng âm – dương', bongSignals], ['Ghép giải bảy', g7Signals], ['Ghép GĐB – G4 – G5', specialSignals],
  ];
  const dates = draws.filter((draw) => draw.date >= from && draw.date <= to).map((draw) => draw.date);
  const daily = [];
  for (const targetDate of dates) {
    let signalIndex = -1;
    for (let position = draws.length - 1; position >= 0; position -= 1) {
      if (draws[position].date < targetDate) { signalIndex = position; break; }
    }
    if (signalIndex < 0) continue;
    for (const window of windows) {
      const reportOptions = variant === 'plan-and-range'
        ? { selectionMode: 'day-first-wilson', minimumPlanSignals: 120 }
        : {};
      const candidates = rangeCandidates(draws, signalIndex, definitions, 'numbers', window, reportOptions);
      const selected = selectVipDayFirst(candidates);
      const recommendation = selected.recommendation;
      const targets = [...new Set(recommendation.targets.map(String))];
      const matched = [];
      const pending = new Set(targets);
      for (let offset = 0; offset < window; offset += 1) {
        const date = addDays(targetDate, offset);
        const actual = drawsByDate.get(date);
        const numbers = actual ? targets.filter((number) => pending.has(number) && actual.numbers.includes(number)) : [];
        numbers.forEach((number) => pending.delete(number));
        matched.push({ day: offset + 1, date, available: Boolean(actual), numbers });
      }
      daily.push({
        targetDate,
        window,
        from: selected.from,
        targets,
        signals: recommendation.signals,
        historicalRate: recommendation.rate,
        historicalPriorityRates: recommendation.dayFirstWilson,
        matched,
      });
    }
  }
  const summary = windows.map((window) => {
    const rows = daily.filter((row) => row.window === window);
    const dayAvailable = (day) => rows.filter((row) => row.matched[day - 1]?.available);
    const wonThrough = (row, day) => row.matched.slice(0, day).some((result) => result.numbers.length > 0);
    const result = { window, predictions: rows.length };
    for (let day = 1; day <= window; day += 1) {
      const available = dayAvailable(day);
      const wins = available.filter((row) => wonThrough(row, day)).length;
      result[`availableThroughDay${day}`] = available.length;
      result[`winsThroughDay${day}`] = wins;
      result[`winRateThroughDay${day}`] = available.length ? Math.round(wins * 1000 / available.length) / 10 : 0;
    }
    return result;
  });
  return { from, to, vipMode: 'vip2-day-first', variant, numberSize: 2, windows, summary, daily };
}

export async function backtestVip2FixedStarts({ from, to, starts, windows = [1, 2, 3], onProgress = null }) {
  const draws = await strategyDraws();
  const drawsByDate = new Map(draws.map((draw) => [draw.date, draw]));
  const definitions = [
    ['Báº¡c nhá»› D+1', fixedSignals], ['BÃ³ng Ã¢m â€“ dÆ°Æ¡ng', bongSignals], ['GhÃ©p giáº£i báº£y', g7Signals], ['GhÃ©p GÄB â€“ G4 â€“ G5', specialSignals],
  ];
  const dates = draws.filter((draw) => draw.date >= from && draw.date <= to).map((draw) => draw.date);
  const daily = [];
  let completed = 0;
  const total = dates.length * starts.length * windows.length;

  for (const targetDate of dates) {
    let signalIndex = -1;
    for (let position = draws.length - 1; position >= 0; position -= 1) {
      if (draws[position].date < targetDate) { signalIndex = position; break; }
    }
    if (signalIndex < 0) continue;
    for (const sampleFrom of starts) {
      const startIndex = draws.findIndex((draw) => draw.date >= sampleFrom);
      for (const window of windows) {
        completed += 1;
        if (startIndex < 0 || startIndex >= signalIndex || signalIndex - startIndex <= window + 1) {
          onProgress?.({ completed, total, targetDate, sampleFrom, window });
          continue;
        }
        const report = buildStrategyReport(draws, signalIndex, definitions, 'numbers', window, startIndex);
        const recommendation = report.recommendation;
        if (!recommendation?.targets?.length) {
          onProgress?.({ completed, total, targetDate, sampleFrom, window });
          continue;
        }
        const targets = [...new Set(recommendation.targets.map(String))];
        const matched = [];
        for (let offset = 0; offset < window; offset += 1) {
          const date = addDays(targetDate, offset);
          const actual = drawsByDate.get(date);
          matched.push({
            day: offset + 1,
            date,
            available: Boolean(actual),
            numbers: actual ? targets.filter((number) => actual.numbers.includes(number)) : [],
          });
        }
        daily.push({ targetDate, sampleFrom, window, targets, signals: recommendation.signals, historicalRate: recommendation.rate, matched });
        onProgress?.({ completed, total, targetDate, sampleFrom, window });
      }
    }
  }

  const summary = starts.flatMap((sampleFrom) => windows.map((window) => {
    const rows = daily.filter((row) => row.sampleFrom === sampleFrom && row.window === window);
    const result = { sampleFrom, window, predictions: rows.length };
    for (let day = 1; day <= window; day += 1) {
      const available = rows.filter((row) => row.matched[day - 1]?.available);
      const wins = available.filter((row) => row.matched.slice(0, day).some((item) => item.numbers.length > 0)).length;
      result[`availableThroughDay${day}`] = available.length;
      result[`winsThroughDay${day}`] = wins;
      result[`winRateThroughDay${day}`] = available.length ? Math.round(wins * 1000 / available.length) / 10 : 0;
    }
    return result;
  }));
  return { from, to, numberSize: 2, starts, windows, summary, daily };
}

const vip2ResearchStarts = { 1: '2019-07-01', 3: '2025-01-01' };

export async function vip2ResearchStrategy({ sourceDate, window }) {
  const draws = await strategyDraws();
  const index = draws.findIndex((draw) => draw.date === sourceDate);
  if (index < 0) throw Object.assign(new Error('Chưa có dữ liệu cho ngày nguồn đã chọn.'), { status: 404 });
  const definitions = [
    ['Bạc nhớ D+1', fixedSignals], ['Bóng âm – dương', bongSignals], ['Ghép giải bảy', g7Signals], ['Ghép GĐB – G4 – G5', specialSignals],
  ];
  let selected;
  let policy;
  if (window === 2) {
    selected = selectVipSample(practicalRangeCandidates(draws, index, definitions, 'numbers', window));
    policy = 'Giữ cách VIP 2 hiện tại vì mốc cố định chưa thắng ở ngày 1 ngoài mẫu.';
  } else {
    const sampleFrom = vip2ResearchStarts[window];
    const startIndex = draws.findIndex((draw) => draw.date >= sampleFrom);
    if (startIndex < 0 || startIndex >= index) throw Object.assign(new Error('Chưa đủ dữ liệu cho mốc mẫu VIP 2 đã chọn.'), { status: 400 });
    selected = { ...buildStrategyReport(draws, index, definitions, 'numbers', window, startIndex), from: sampleFrom, auto: true, vipMode: 'vip2' };
    policy = window === 1
      ? 'Challenger khung 1: cố định mẫu từ 01/07/2019 để ưu tiên kết quả ngày 1.'
      : 'Challenger khung 3: cố định mẫu từ 01/01/2025; ưu tiên ngày 1, sau đó ngày 2 và ngày 3.';
  }
  return {
    ...selected,
    date: addDays(sourceDate, 1),
    sourceDate,
    from: selected.from,
    window,
    numberSize: 2,
    vipMode: 'vip2',
    researchOnly: true,
    policy,
  };
}

export async function backtestVip1SignalThresholds({ from, to, thresholds = [30, 120, 180, 365], window = 2 }) {
  const draws = await strategyDraws();
  const drawsByDate = new Map(draws.map((draw) => [draw.date, draw]));
  const definitions = [
    ['Bạc nhớ D+1', fixedSignals], ['Bóng âm – dương', bongSignals], ['Ghép giải bảy', g7Signals], ['Ghép GĐB – G4 – G5', specialSignals],
  ];
  const dates = draws.filter((draw) => draw.date >= from && draw.date <= to).map((draw) => draw.date);
  const daily = [];

  for (const targetDate of dates) {
    let signalIndex = -1;
    for (let position = draws.length - 1; position >= 0; position -= 1) {
      if (draws[position].date < targetDate) { signalIndex = position; break; }
    }
    if (signalIndex < 0) continue;
    const candidates = rangeCandidates(draws, signalIndex, definitions, 'numbers', window);
    const day1 = drawsByDate.get(targetDate);
    const day2Date = addDays(targetDate, 1);
    const day2 = drawsByDate.get(day2Date);

    for (const threshold of thresholds) {
      const eligible = candidates.filter((candidate) => candidate.report.recommendation.signals >= threshold);
      const selected = [...eligible].sort((a, b) => b.report.recommendation.rate - a.report.recommendation.rate
        || b.report.recommendation.signals - a.report.recommendation.signals)[0];
      if (!selected) {
        daily.push({ targetDate, threshold, available: false, reason: `Không có mẫu đủ ${threshold} tín hiệu` });
        continue;
      }
      const recommendation = selected.report.recommendation;
      const targets = [...new Set(recommendation.targets.map(String))];
      const matchedDay1 = day1 ? targets.filter((number) => day1.numbers.includes(number)) : [];
      const matchedDay2 = day2 ? targets.filter((number) => day2.numbers.includes(number) && !matchedDay1.includes(number)) : [];
      daily.push({
        targetDate,
        threshold,
        available: Boolean(day1),
        day2Available: Boolean(day2),
        from: selected.from,
        targets,
        signals: recommendation.signals,
        historicalRate: recommendation.rate,
        matchedDay1,
        matchedDay2,
        winDay1: matchedDay1.length > 0,
        winWithin2Days: matchedDay1.length > 0 || matchedDay2.length > 0,
      });
    }
  }

  const summary = thresholds.map((threshold) => {
    const rows = daily.filter((row) => row.threshold === threshold);
    const predicted = rows.filter((row) => row.available);
    const completeTwoDays = predicted.filter((row) => row.day2Available);
    const winsDay1 = predicted.filter((row) => row.winDay1).length;
    const winsWithin2Days = completeTwoDays.filter((row) => row.winWithin2Days).length;
    const rescuedDay2 = completeTwoDays.filter((row) => !row.winDay1 && row.matchedDay2.length > 0).length;
    const average = (values) => values.length ? Math.round(values.reduce((total, value) => total + value, 0) * 10 / values.length) / 10 : 0;
    return {
      threshold,
      requestedDates: rows.length,
      predictions: predicted.length,
      coverage: rows.length ? Math.round(predicted.length * 1000 / rows.length) / 10 : 0,
      winsDay1,
      winRateDay1: predicted.length ? Math.round(winsDay1 * 1000 / predicted.length) / 10 : 0,
      completeTwoDays: completeTwoDays.length,
      winsWithin2Days,
      winRateWithin2Days: completeTwoDays.length ? Math.round(winsWithin2Days * 1000 / completeTwoDays.length) / 10 : 0,
      rescuedDay2,
      averageSignals: average(predicted.map((row) => row.signals)),
      averageHistoricalRate: average(predicted.map((row) => row.historicalRate)),
    };
  });
  return { from, to, window, numberSize: 2, vipMode: 'vip1', thresholds, summary, daily };
}

function bestRangeReport(draws, index, definitions, numberKey, window) {
  return selectVipWinRate(rangeCandidates(draws, index, definitions, numberKey, window));
}

export async function strategies(req, res, next) {
  try {
    if (!isDate(req.query.date)) return res.status(400).json({ message: 'Chọn ngày YYYY-MM-DD.' });
    const from = isDate(req.query.from) ? req.query.from : '2005-01-01';
    const window = ['1', '2', '3'].includes(req.query.window) ? Number(req.query.window) : 3;
    const draws = await strategyDraws();
    const index = draws.findIndex((draw) => draw.date === req.query.date);
    if (index < 0) return res.status(404).json({ message: 'Chưa có dữ liệu ngày đã chọn.' });
    const startIndex = Math.max(0, draws.findIndex((draw) => draw.date >= from));
    const definitions = [
      ['Bạc nhớ D+1', fixedSignals], ['Bóng âm – dương', bongSignals], ['Ghép giải bảy', g7Signals], ['Ghép GĐB – G4 – G5', specialSignals],
    ];
    if (req.query.auto === 'true') {
      const threeNumberDefinitions = definitions.map(([group, derive]) => [group, threeDigitSignals(derive)]);
      const twoNumber = bestRangeReport(draws, index, definitions, 'numbers', window);
      const threeNumber = bestRangeReport(draws, index, threeNumberDefinitions, 'threeNumbers', window);
      return res.json({ date: req.query.date, from: twoNumber.from, window, ...twoNumber, threeNumber: { ...threeNumber, date: req.query.date } });
    }
    const twoNumber = buildStrategyReport(draws, index, definitions, 'numbers', window, startIndex);
    const threeNumberDefinitions = definitions.map(([group, derive]) => [group, threeDigitSignals(derive)]);
    const threeNumber = buildStrategyReport(draws, index, threeNumberDefinitions, 'threeNumbers', window, startIndex);
    res.json({ date: req.query.date, from, window, ...twoNumber, threeNumber });
  } catch (error) { next(error); }
}

function cacheSignals(derive) {
  const cache = new WeakMap();
  return (draw) => {
    if (!cache.has(draw)) cache.set(draw, derive(draw));
    return cache.get(draw);
  };
}

export async function refreshVipStrategySnapshots(targetDate, { modes = ['vip1', 'vip2'], windows = [1, 2, 3], numberSizes = [2, 3], onProgress = null } = {}) {
  const draws = await strategyDraws();
  let index = -1;
  for (let position = draws.length - 1; position >= 0; position -= 1) {
    if (draws[position].date < targetDate) { index = position; break; }
  }
  if (index < 0) throw new Error(`Chưa có dữ liệu trước ngày ${targetDate} để tạo VIP snapshot.`);
  const definitions = [
    ['Bạc nhớ D+1', fixedSignals], ['Bóng âm – dương', bongSignals], ['Ghép giải bảy', g7Signals], ['Ghép GĐB – G4 – G5', specialSignals],
  ].map(([group, derive]) => [group, cacheSignals(derive)]);
  const definitions3 = definitions.map(([group, derive]) => [group, cacheSignals(threeDigitSignals(derive))]);
  const total = windows.length * [2, 3].filter((size) => numberSizes.includes(size)).length;
  let completed = 0;
  for (const window of windows) {
    for (const [numberSize, list, numberKey] of [[2, definitions, 'numbers'], [3, definitions3, 'threeNumbers']].filter(([numberSize]) => numberSizes.includes(numberSize))) {
      onProgress?.({ targetDate, completed, total, window, numberSize, stage: 'calculating' });
      const candidates = rangeCandidates(draws, index, list, numberKey, window);
      const reports = { vip1: selectVipWinRate(candidates), vip2: selectVipSample(candidates) };
      for (const mode of modes) {
        const report = reports[mode];
        await pool.query(`INSERT INTO vip_strategy_snapshots (target_date, vip_mode, number_size, window_size, from_date, payload, generated_at)
          VALUES ($1, $2, $3, $4, $5, $6, NOW())
          ON CONFLICT (target_date, vip_mode, number_size, window_size) DO UPDATE SET from_date = EXCLUDED.from_date, payload = EXCLUDED.payload, generated_at = NOW()`,
        [targetDate, report.vipMode, numberSize, window, report.from, JSON.stringify(report)]);
      }
      completed += 1;
      onProgress?.({ targetDate, completed, total, window, numberSize, stage: 'saved' });
    }
  }
  const { refreshVipPlanRankings } = await import('../vip-plan-rankings.mjs');
  await refreshVipPlanRankings();
}

const vipSnapshotJobs = new Set();

async function ensureVipStrategySnapshots(targetDate, mode, window) {
  const existing = await pool.query(`SELECT COUNT(*)::int AS count
    FROM vip_strategy_snapshots
    WHERE target_date = $1 AND vip_mode = $2 AND window_size = $3
      AND number_size IN (2, 3)`, [targetDate, mode, window]);
  if (existing.rows[0].count === 2) return false;

  const jobKey = `${targetDate}:${mode}:${window}`;
  if (vipSnapshotJobs.has(jobKey)) return true;
  vipSnapshotJobs.add(jobKey);
  const worker = spawn(process.execPath, [vipSnapshotWorkerPath, targetDate, JSON.stringify({ modes: [mode], windows: [window], numberSizes: [2, 3] })], {
    detached: true,
    env: process.env,
    stdio: 'ignore',
    windowsHide: true,
  });
  worker.once('exit', () => vipSnapshotJobs.delete(jobKey));
  worker.once('error', (error) => { vipSnapshotJobs.delete(jobKey); console.error(`VIP worker failed: ${error.message}`); });
  worker.unref();
  return true;
}

export async function vipStrategies(req, res, next) {
  try {
    const mode = ['vip1', 'vip2'].includes(req.query.mode) ? req.query.mode : 'vip1';
    const window = ['1', '2', '3'].includes(req.query.window) ? Number(req.query.window) : 3;
    const requestedDate = isDate(req.query.date) ? req.query.date : null;
    if (requestedDate && addDays(requestedDate, 1) < req.vipMember.history_from) return res.status(403).json({ error: 'Ngày này nằm ngoài lịch sử được xem của gói hiện tại.' });
    const latest = requestedDate ? null : await pool.query(`SELECT GREATEST(
      (SELECT MAX(target_date) FROM vip_strategy_snapshots WHERE vip_mode = $1 AND window_size = $2),
      (SELECT MAX(draw_date) + 1 FROM lottery_draws)
    )::text AS target_date`, [mode, window]);
    const targetDate = requestedDate ? addDays(requestedDate, 1) : latest.rows[0].target_date;
    if (targetDate && targetDate < req.vipMember.history_from) return res.status(403).json({ error: 'Chưa có snapshot trong khoảng lịch sử của gói hiện tại.' });
    const generated = targetDate ? await ensureVipStrategySnapshots(targetDate, mode, window) : false;
    if (!targetDate) return res.status(404).json({ message: 'VIP đang chuẩn bị dữ liệu. Vui lòng thử lại sau.' });
    const rows = await pool.query('SELECT number_size, from_date::text AS from_date, payload FROM vip_strategy_snapshots WHERE target_date = $1 AND vip_mode = $2 AND window_size = $3 ORDER BY number_size', [targetDate, mode, window]);
    const two = rows.rows.find((row) => row.number_size === 2);
    const three = rows.rows.find((row) => row.number_size === 3);
    if (!two || !three) return res.status(202).json({ pending: true, date: targetDate, message: `Đang tạo kết quả VIP cho ngày ${targetDate}.` });
    return res.json({ date: targetDate, sourceDate: requestedDate, from: two.from_date, window, vipMode: mode, snapshotGenerated: generated, ...(two.payload), threeNumber: { ...(three.payload), date: targetDate } });
  } catch (error) { return next(error); }
}
