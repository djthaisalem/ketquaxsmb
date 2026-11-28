import pool from '../src/db.mjs';

const combinations = (n, k) => {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let index = 1; index <= k; index += 1) result = result * (n - k + index) / index;
  return result;
};

const randomHitProbability = (covered, picks = 2) => covered
  ? 1 - combinations(100 - covered, picks) / combinations(100, picks)
  : 0;

const pct = (value) => Math.round(value * 1000) / 10;

function evaluate(rows, from, to) {
  const selected = rows.filter((row) => row.date >= from && row.date <= to);
  const wins = selected.filter((row) => row.hit).length;
  const expected = selected.reduce((sum, row) => sum + row.baseline, 0);
  const variance = selected.reduce((sum, row) => sum + row.baseline * (1 - row.baseline), 0);
  return {
    period: `${from}..${to}`,
    predictions: selected.length,
    wins,
    rate: pct(selected.length ? wins / selected.length : 0),
    baseline: pct(selected.length ? expected / selected.length : 0),
    excessWins: Math.round((wins - expected) * 10) / 10,
    z: variance ? Math.round((wins - expected) / Math.sqrt(variance) * 100) / 100 : 0,
  };
}

function replay(days, expertFilter, { decay, eta }) {
  const expertKeys = [...new Set(days.flatMap((day) => day.experts.map((expert) => expert.key)).filter(expertFilter))];
  const logWeights = new Map(expertKeys.map((key) => [key, 0]));
  const output = [];
  for (const day of days) {
    // Feedback from the previous draw is applied only now, before today's prediction.
    const previous = output.at(-1);
    if (previous) {
      for (const expert of previous.experts) {
        if (!logWeights.has(expert.key)) continue;
        const hit = expert.targets.some((target) => previous.actual.has(target));
        const centredReward = hit ? 1 : -previous.baseline / (1 - previous.baseline);
        logWeights.set(expert.key, decay * logWeights.get(expert.key) + eta * centredReward);
      }
    }

    const active = day.experts.filter((expert) => logWeights.has(expert.key));
    const votes = new Map();
    for (const expert of active) {
      const weight = Math.exp(Math.max(-20, Math.min(20, logWeights.get(expert.key))));
      for (const target of expert.targets) votes.set(target, (votes.get(target) || 0) + weight);
    }
    const targets = [...votes.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .slice(0, 2)
      .map(([number]) => number);
    const baseline = randomHitProbability(day.actual.size, targets.length);
    output.push({
      date: day.date,
      targets,
      actual: day.actual,
      experts: active,
      baseline,
      hit: targets.some((target) => day.actual.has(target)),
      weights: Object.fromEntries([...logWeights.entries()]),
    });
  }
  return output;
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
  const byDate = new Map();
  for (const row of snapshots.rows) {
    if (!actual.has(row.date)) continue;
    if (!byDate.has(row.date)) byDate.set(row.date, { date: row.date, actual: actual.get(row.date), experts: [] });
    const targets = [...new Set((row.targets || []).map(String))];
    if (targets.length) byDate.get(row.date).experts.push({ key: `${row.mode}-w${row.window}`, targets });
  }
  const days = [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date));
  const scopes = [
    { name: 'global', filter: () => true },
    ...[1, 2, 3].map((window) => ({ name: `window-${window}`, filter: (key) => key.endsWith(`w${window}`) })),
  ];
  const candidates = [];
  for (const scope of scopes) {
    for (const decay of [0.9, 0.95, 0.97, 0.99, 1]) {
      for (const eta of [0.1, 0.25, 0.5, 0.75, 1]) {
        const rows = replay(days, scope.filter, { decay, eta });
        const train = evaluate(rows, '2026-01-01', '2026-06-30');
        candidates.push({ scope: scope.name, decay, eta, rows, train });
      }
    }
  }
  const report = scopes.map((scope) => {
    const ranked = candidates.filter((candidate) => candidate.scope === scope.name)
      .sort((left, right) => right.train.z - left.train.z || right.train.excessWins - left.train.excessWins);
    const selected = ranked[0];
    return {
      scope: scope.name,
      decay: selected.decay,
      eta: selected.eta,
      train: selected.train,
      validation: evaluate(selected.rows, '2026-07-01', '2026-08-04'),
      forward: evaluate(selected.rows, '2026-08-05', '2026-08-15'),
    };
  });
  console.dir(report, { depth: null });
} finally {
  await pool.end();
}
