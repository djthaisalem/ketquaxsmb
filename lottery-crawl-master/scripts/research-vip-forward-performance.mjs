import pool from '../src/db.mjs';

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const from = option('from', '2026-01-01');
const to = option('to', '9999-12-31');

const addDays = (date, amount) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
};

const wilson = (wins, samples) => {
  if (!samples) return { low: 0, high: 0 };
  const z = 1.959963984540054;
  const rate = wins / samples;
  const denominator = 1 + (z * z) / samples;
  const centre = rate + (z * z) / (2 * samples);
  const margin = z * Math.sqrt((rate * (1 - rate) / samples) + (z * z / (4 * samples * samples)));
  return { low: (centre - margin) / denominator, high: (centre + margin) / denominator };
};

const combinations = (n, k) => {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let index = 1; index <= k; index += 1) result = result * (n - k + index) / index;
  return result;
};

const randomHitProbability = (covered, picks) => {
  if (!picks || !covered) return 0;
  if (covered >= 100) return 1;
  return 1 - (combinations(100 - covered, picks) / combinations(100, picks));
};

const percent = (value) => Math.round(value * 1000) / 10;

function summarize(rows, mode, window, rangeFrom, rangeTo) {
  const selected = rows.filter((row) => row.mode === mode && row.window === window && row.date >= rangeFrom && row.date <= rangeTo);
  const result = { period: `${rangeFrom}..${rangeTo}`, mode, window, predictions: selected.length };
  for (let through = 1; through <= window; through += 1) {
    const available = selected.filter((row) => row.days[through - 1]?.available);
    const wins = available.filter((row) => row.days.slice(0, through).some((day) => day.hit)).length;
    const baseline = available.length
      ? available.reduce((total, row) => {
        const covered = new Set(row.days.slice(0, through).flatMap((day) => day.actual));
        return total + randomHitProbability(covered.size, row.targets.length);
      }, 0) / available.length
      : 0;
    const interval = wilson(wins, available.length);
    result[`n${through}`] = available.length;
    result[`wins${through}`] = wins;
    result[`rate${through}`] = percent(available.length ? wins / available.length : 0);
    result[`baseline${through}`] = percent(baseline);
    result[`lift${through}`] = percent((available.length ? wins / available.length : 0) - baseline);
    result[`wilsonLow${through}`] = percent(interval.low);
    result[`wilsonHigh${through}`] = percent(interval.high);
  }
  return result;
}

try {
  const snapshots = await pool.query(`SELECT target_date::text AS date, vip_mode AS mode, window_size AS window,
      payload -> 'recommendation' -> 'targets' AS targets,
      COALESCE((payload -> 'recommendation' ->> 'rate')::numeric, 0) AS historical_rate
    FROM vip_strategy_snapshots
    WHERE number_size = 2 AND target_date BETWEEN $1 AND $2
    ORDER BY target_date, vip_mode, window_size`, [from, to]);
  const prizes = await pool.query(`SELECT draw_date::text AS date, numbers
    FROM lottery_prizes
    WHERE draw_date BETWEEN $1 AND ($2::date + 2)
    ORDER BY draw_date`, [from, to]);
  const actual = new Map();
  for (const row of prizes.rows) {
    if (!actual.has(row.date)) actual.set(row.date, []);
    actual.get(row.date).push(...row.numbers.map((number) => String(number).slice(-2)));
  }
  const rows = snapshots.rows.map((snapshot) => {
    const targets = [...new Set((snapshot.targets || []).map(String))];
    const days = Array.from({ length: snapshot.window }, (_, offset) => {
      const date = addDays(snapshot.date, offset);
      const values = actual.get(date) || [];
      return { date, available: actual.has(date), actual: values, hit: targets.some((target) => values.includes(target)) };
    });
    return { ...snapshot, historicalRate: Number(snapshot.historical_rate), targets, days };
  });
  const latest = rows.at(-1)?.date || to;
  const periods = [
    [from, latest],
    ['2026-07-01', '2026-08-04'],
    ['2026-08-05', latest],
  ];
  const summaries = periods.flatMap(([rangeFrom, rangeTo]) => ['vip1', 'vip2'].flatMap((mode) => [1, 2, 3].map((window) => summarize(rows, mode, window, rangeFrom, rangeTo))));
  console.table(summaries);
} finally {
  await pool.end();
}
