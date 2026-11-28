import { readFile, writeFile } from 'node:fs/promises';

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const input = option('input', 'reports/vip-priority-learning-2026-01-01-2026-08-21.json');
const output = option('output', 'reports/vip-priority-cooldown-tournament-2026-01-01-2026-08-21.json');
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

function predictedHit(targets, actual) {
  return targets.some((number) => actual.has(number));
}

function runVariant(rows, { name, afterMisses = Infinity, cooldownDays = 0 }) {
  const sourceState = new Map();
  const targetState = new Map();
  const predictions = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const candidates = new Map();
    row.sources.forEach((source) => source.targets.forEach((number) => {
      const key = `${source.rule}|${number}`;
      const item = candidates.get(number) || { number, score: 0, sourceKeys: [], formulas: [] };
      item.score = Math.max(item.score, sourceScore(sourceState.get(key)));
      item.sourceKeys.push(key);
      item.formulas.push(source.formula);
      candidates.set(number, item);
    }));
    const ranked = [...candidates.values()]
      .filter((item) => (targetState.get(item.number)?.cooldownUntil || -1) < index)
      .sort((a, b) => b.score - a.score || b.sourceKeys.length - a.sourceKeys.length || a.number.localeCompare(b.number));
    const selected = ranked.slice(0, 2).map((item) => item.number);
    const actual = new Set(row.days[0]?.actual || []);
    const matched = selected.filter((number) => actual.has(number));
    predictions.push({
      targetDate: row.targetDate,
      targets: selected,
      matched,
      skippedByCooldown: [...candidates.keys()].filter((number) => !ranked.some((item) => item.number === number)),
    });

    // Chỉ sau khi đã khóa dự báo mới học kết quả của ngày hiện tại.
    const uniqueSourceTargets = new Map();
    row.sources.forEach((source) => source.targets.forEach((number) => {
      const key = `${source.rule}|${number}`;
      uniqueSourceTargets.set(key, Number(actual.has(number)));
    }));
    uniqueSourceTargets.forEach((hit, key) => {
      const state = sourceState.get(key) || { signals: 0, wins: 0, recentSignals: 0, recentWins: 0 };
      state.signals += 1;
      state.wins += hit;
      state.recentSignals = (state.recentSignals * 0.97) + 1;
      state.recentWins = (state.recentWins * 0.97) + hit;
      sourceState.set(key, state);
    });
    selected.forEach((number) => {
      const state = targetState.get(number) || { misses: 0, cooldownUntil: -1 };
      state.misses = actual.has(number) ? 0 : state.misses + 1;
      if (state.misses >= afterMisses) {
        state.cooldownUntil = index + cooldownDays;
        state.misses = 0;
      }
      targetState.set(number, state);
    });
  }
  const summarize = (filter) => {
    const selected = predictions.filter(filter);
    const wins = selected.filter((row) => row.matched.length).length;
    return { predictions: selected.length, wins, rate: percent(wins / selected.length) };
  };
  return {
    name,
    rule: Number.isFinite(afterMisses) ? `Sau ${afterMisses} lần trượt D1, nghỉ ${cooldownDays} kỳ` : 'Không cooldown',
    all: summarize(() => true),
    train: summarize((row) => row.targetDate < splitDate),
    test: summarize((row) => row.targetDate >= splitDate),
    predictions,
  };
}

const report = JSON.parse(await readFile(input, 'utf8'));
const policies = [
  { name: 'Không cooldown' },
  { name: 'Trượt 2, nghỉ 1', afterMisses: 2, cooldownDays: 1 },
  { name: 'Trượt 2, nghỉ 2', afterMisses: 2, cooldownDays: 2 },
  { name: 'Trượt 3, nghỉ 1', afterMisses: 3, cooldownDays: 1 },
  { name: 'Trượt 3, nghỉ 2', afterMisses: 3, cooldownDays: 2 },
];
const variants = [];
for (const vipMode of ['vip1', 'vip2']) {
  for (const window of [1, 2, 3]) {
    const rows = report.rows.filter((row) => row.vipMode === vipMode && row.window === window).sort((a, b) => a.targetDate.localeCompare(b.targetDate));
    variants.push({ vipMode, window, policies: policies.map((policy) => runVariant(rows, policy)) });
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
const result = {
  meta: {
    input,
    splitDate,
    policy: 'Giải đấu walk-forward local. Mỗi dự báo chỉ dùng dữ liệu trước ngày dự báo. Chính sách được so bằng tập kiểm thử từ splitDate, ưu tiên D1. Không ghi database hay snapshot.',
  },
  summary,
  variants,
};
await writeFile(output, JSON.stringify(result, null, 2), 'utf8');
console.table(summary);
console.log(`Đã lưu giải đấu: ${output}`);
