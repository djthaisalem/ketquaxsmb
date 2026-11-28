import pool from '../src/db.mjs';

const addDays = (date, amount) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
};

const wilsonLow = (wins, samples) => {
  if (!samples) return 0;
  const z = 1.959963984540054;
  const rate = wins / samples;
  const denominator = 1 + (z * z) / samples;
  const centre = rate + (z * z) / (2 * samples);
  const margin = z * Math.sqrt((rate * (1 - rate) / samples) + (z * z / (4 * samples * samples)));
  return (centre - margin) / denominator;
};

const combinations = (n, k) => {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let index = 1; index <= k; index += 1) result = result * (n - k + index) / index;
  return result;
};

const baseline = (actual, picks) => actual.size ? 1 - combinations(100 - actual.size, picks) / combinations(100, picks) : 0;
const pct = (value) => Math.round(value * 1000) / 10;

function result(rows, from, to) {
  const selected = rows.filter((row) => row.date >= from && row.date <= to && row.predict);
  const wins = selected.filter((row) => row.hit).length;
  const expected = selected.reduce((total, row) => total + row.baseline, 0);
  const variance = selected.reduce((total, row) => total + row.baseline * (1 - row.baseline), 0);
  return {
    period: `${from}..${to}`,
    bets: selected.length,
    wins,
    rate: pct(selected.length ? wins / selected.length : 0),
    baseline: pct(selected.length ? expected / selected.length : 0),
    excessWins: Math.round((wins - expected) * 10) / 10,
    z: variance ? Math.round(((wins - expected) / Math.sqrt(variance)) * 100) / 100 : 0,
  };
}

function adaptive(data, window, lookback, priorStrength, gate) {
  const rows = [];
  const byMode = Object.fromEntries(['vip1', 'vip2'].map((mode) => [mode, data.filter((row) => row.window === window && row.mode === mode)]));
  const dates = [...new Set(data.filter((row) => row.window === window).map((row) => row.date))].sort();
  for (const date of dates) {
    const choices = ['vip1', 'vip2'].map((mode) => {
      const current = byMode[mode].find((row) => row.date === date);
      const history = byMode[mode].filter((row) => row.date < date).slice(-lookback);
      const wins = history.filter((row) => row.hit).length;
      const meanBaseline = history.length ? history.reduce((total, row) => total + row.baseline, 0) / history.length : 0.42;
      const posterior = (wins + priorStrength * meanBaseline) / (history.length + priorStrength);
      return { mode, current, history, wins, meanBaseline, posterior, lower: wilsonLow(wins, history.length) };
    }).filter((choice) => choice.current);
    choices.sort((left, right) => right.posterior - left.posterior || right.lower - left.lower);
    const choice = choices[0];
    const predict = Boolean(choice) && (!gate || (choice.history.length >= 30 && choice.lower > choice.meanBaseline));
    rows.push({ ...choice.current, predict, selectedMode: choice.mode, trainingN: choice.history.length, score: choice.posterior });
  }
  return rows;
}

try {
  const snapshots = await pool.query(`SELECT target_date::text AS date, vip_mode AS mode, window_size AS window,
      payload -> 'recommendation' -> 'targets' AS targets
    FROM vip_strategy_snapshots
    WHERE number_size = 2 AND target_date BETWEEN DATE '2026-01-01' AND CURRENT_DATE
    ORDER BY target_date, vip_mode, window_size`);
  const prizes = await pool.query(`SELECT draw_date::text AS date, numbers FROM lottery_prizes
    WHERE draw_date BETWEEN DATE '2026-01-01' AND CURRENT_DATE ORDER BY draw_date`);
  const actual = new Map();
  for (const row of prizes.rows) {
    if (!actual.has(row.date)) actual.set(row.date, new Set());
    row.numbers.forEach((number) => actual.get(row.date).add(String(number).slice(-2)));
  }
  const data = snapshots.rows.map((row) => {
    const targets = [...new Set((row.targets || []).map(String))];
    const values = actual.get(row.date) || new Set();
    return { ...row, targets, hit: targets.some((target) => values.has(target)), baseline: baseline(values, targets.length) };
  }).filter((row) => row.targets.length && actual.has(row.date));

  const train = ['2026-01-01', '2026-06-30'];
  const validation = ['2026-07-01', '2026-08-04'];
  const forward = ['2026-08-05', '2026-08-15'];
  const candidates = [];
  for (const window of [1, 2, 3]) {
    for (const lookback of [30, 60, 90, 120, 180, 9999]) {
      for (const priorStrength of [10, 30, 60, 120]) {
        for (const gate of [false, true]) {
          const rows = adaptive(data, window, lookback, priorStrength, gate);
          const training = result(rows, ...train);
          candidates.push({ window, lookback, priorStrength, gate, rows, training });
        }
      }
    }
  }
  const selected = [];
  for (const window of [1, 2, 3]) {
    for (const gate of [false, true]) {
      const eligible = candidates.filter((candidate) => candidate.window === window && candidate.gate === gate
        && candidate.training.bets >= (gate ? 30 : 120));
      eligible.sort((left, right) => right.training.z - left.training.z || right.training.excessWins - left.training.excessWins);
      const best = eligible[0];
      if (!best) continue;
      selected.push({
        window,
        policy: gate ? 'adaptive-gated' : 'adaptive-forced',
        lookback: best.lookback,
        priorStrength: best.priorStrength,
        train: best.training,
        validation: result(best.rows, ...validation),
        forward: result(best.rows, ...forward),
      });
    }
  }
  console.dir(selected, { depth: null });
} finally {
  await pool.end();
}
