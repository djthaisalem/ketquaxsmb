import { readFile, writeFile } from 'node:fs/promises';

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const input = option('input', 'reports/vip-priority-learning-2026-01-01-2026-08-21.json');
const output = option('output', 'reports/vip-priority-soft-penalty-tournament-2026-01-01-2026-08-21.json');
const splitDate = option('split', '2026-06-01');
const percent = (value) => Math.round(Number(value || 0) * 1000) / 10;

function wilsonLower(wins, total) {
  if (!total) return 0;
  const z = 1.96;
  const rate = wins / total;
  const denominator = 1 + z * z / total;
  const centre = rate + z * z / (2 * total);
  const margin = z * Math.sqrt((rate * (1 - rate) + z * z / (4 * total)) / total);
  return (centre - margin) / denominator;
}

function sourceScore(state) {
  const baseline = 0.25;
  const prior = 20;
  const posterior = ((state?.wins || 0) + baseline * prior) / ((state?.signals || 0) + prior);
  const lower = wilsonLower(state?.wins || 0, state?.signals || 0);
  const recent = state?.recentSignals ? state.recentWins / state.recentSignals : baseline;
  return (0.5 * posterior) + (0.35 * lower) + (0.15 * recent);
}

function evaluate(predictions, filter) {
  const chosen = predictions.filter(filter);
  const wins = chosen.filter((row) => row.matched.length).length;
  return { predictions: chosen.length, wins, rate: percent(wins / chosen.length) };
}

function runPolicy(rows, { name, penalty = 0, cap = 0, confirmedFactor = 1 }) {
  const sourceState = new Map();
  const targetState = new Map();
  const predictions = [];
  for (const row of rows) {
    const candidates = new Map();
    row.sources.forEach((source) => source.targets.forEach((number) => {
      const key = `${source.rule}|${number}`;
      const item = candidates.get(number) || { number, base: 0, keys: new Set(), formulas: new Set() };
      item.base = Math.max(item.base, sourceScore(sourceState.get(key)));
      item.keys.add(key);
      item.formulas.add(source.formula);
      candidates.set(number, item);
    }));
    const ranked = [...candidates.values()].map((item) => {
      const streak = targetState.get(item.number)?.missStreak || 0;
      const factor = item.keys.size >= 2 ? confirmedFactor : 1;
      const softPenalty = Math.min(cap, streak * penalty * factor);
      return { ...item, streak, softPenalty, score: item.base - softPenalty };
    }).sort((a, b) => b.score - a.score || b.keys.size - a.keys.size || a.number.localeCompare(b.number));
    const targets = ranked.slice(0, 2).map((item) => item.number);
    const actual = new Set(row.days[0]?.actual || []);
    predictions.push({ targetDate: row.targetDate, targets, matched: targets.filter((number) => actual.has(number)), ranked: ranked.slice(0, 5).map((item) => ({ number: item.number, base: item.base, softPenalty: item.softPenalty, score: item.score, sources: item.keys.size })) });

    // D1 chỉ được dùng sau khi hai vị trí đã khóa.
    const sourceUpdates = new Map();
    row.sources.forEach((source) => source.targets.forEach((number) => {
      sourceUpdates.set(`${source.rule}|${number}`, Number(actual.has(number)));
    }));
    sourceUpdates.forEach((hit, key) => {
      const state = sourceState.get(key) || { signals: 0, wins: 0, recentSignals: 0, recentWins: 0 };
      state.signals += 1;
      state.wins += hit;
      state.recentSignals = (state.recentSignals * 0.97) + 1;
      state.recentWins = (state.recentWins * 0.97) + hit;
      sourceState.set(key, state);
    });
    targets.forEach((number) => {
      const state = targetState.get(number) || { missStreak: 0 };
      state.missStreak = actual.has(number) ? 0 : state.missStreak + 1;
      targetState.set(number, state);
    });
  }
  return {
    name,
    rule: penalty ? `Phạt ${penalty} × chuỗi trượt D1, tối đa ${cap}; số có ≥2 nguồn chỉ chịu ${confirmedFactor * 100}% phạt` : 'Không phạt chuỗi trượt',
    all: evaluate(predictions, () => true),
    train: evaluate(predictions, (row) => row.targetDate < splitDate),
    test: evaluate(predictions, (row) => row.targetDate >= splitDate),
    predictions,
  };
}

const report = JSON.parse(await readFile(input, 'utf8'));
const policies = [
  { name: 'Không phạt' },
  { name: 'Phạt nhẹ', penalty: 0.025, cap: 0.075, confirmedFactor: 0.5 },
  { name: 'Phạt vừa', penalty: 0.05, cap: 0.15, confirmedFactor: 0.5 },
  { name: 'Phạt mạnh', penalty: 0.08, cap: 0.16, confirmedFactor: 0.5 },
];
const variants = [];
for (const vipMode of ['vip1', 'vip2']) {
  for (const window of [1, 2, 3]) {
    const rows = report.rows.filter((row) => row.vipMode === vipMode && row.window === window).sort((a, b) => a.targetDate.localeCompare(b.targetDate));
    variants.push({ vipMode, window, policies: policies.map((policy) => runPolicy(rows, policy)) });
  }
}
const summary = variants.flatMap((variant) => variant.policies.map((policy) => ({
  vip: variant.vipMode,
  khung: variant.window,
  chinhSach: policy.name,
  'D1 huấn luyện': policy.train.rate,
  'D1 kiểm thử': policy.test.rate,
  'trúng/test': `${policy.test.wins}/${policy.test.predictions}`,
})));
await writeFile(output, JSON.stringify({
  meta: {
    input,
    splitDate,
    policy: 'Giải đấu phạt mềm walk-forward local: không dùng kết quả ngày D khi chốt D; xếp hạng theo kiểm thử D1. Không ghi database/snapshot.',
  },
  summary,
  variants,
}, null, 2), 'utf8');
console.table(summary);
console.log(`Đã lưu giải đấu: ${output}`);
