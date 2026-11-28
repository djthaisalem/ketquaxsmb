import { writeFile } from 'node:fs/promises';
import pool from '../src/db.mjs';
import { replayLegacyVipPriorities } from '../src/controllers/dashboard.controller.mjs';

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const from = option('from', '2026-01-01');
const to = option('to', new Date().toISOString().slice(0, 10));
const output = option('output', `reports/vip-priority-learning-${from}-${to}.json`);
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

function score(state, baseline) {
  const prior = 20;
  const posterior = ((state?.wins || 0) + baseline * prior) / ((state?.signals || 0) + prior);
  const lower = wilsonLower(state?.wins || 0, state?.signals || 0);
  const recentRate = state?.recentSignals ? state.recentWins / state.recentSignals : baseline;
  return (0.5 * posterior) + (0.35 * lower) + (0.15 * recentRate);
}

function markDays(targets, days) {
  return days.map((day) => ({
    date: day.date,
    available: day.available,
    matched: day.actual.filter((number) => targets.includes(number)),
  }));
}

function summarize(rows, field, window) {
  const result = { predictions: rows.length };
  for (let through = 1; through <= window; through += 1) {
    const available = rows.filter((row) => row[field][through - 1]?.available);
    const wins = available.filter((row) => row[field].slice(0, through).some((day) => day.matched.length)).length;
    result[`throughDay${through}`] = {
      predictions: available.length,
      wins,
      rate: percent(available.length ? wins / available.length : 0),
    };
  }
  return result;
}

function learnerRows(rows) {
  const state = new Map();
  const output = [];
  const byDate = new Map();
  rows.forEach((row) => {
    if (!byDate.has(row.targetDate)) byDate.set(row.targetDate, []);
    byDate.get(row.targetDate).push(row);
  });
  for (const date of [...byDate.keys()].sort()) {
    const current = byDate.get(date);
    for (const row of current) {
      // Dùng prior cố định, tuyệt đối không đọc bất kỳ đặc điểm nào của kết quả ngày đang dự báo.
      const baseline = 0.25;
      const candidates = new Map();
      row.sources.forEach((source) => source.targets.forEach((number) => {
        const key = `${source.rule}|${number}`;
        const item = candidates.get(number) || { number, score: 0, sources: [] };
        item.score = Math.max(item.score, score(state.get(key), baseline));
        item.sources.push({ key, formula: source.formula });
        candidates.set(number, item);
      }));
      const ranked = [...candidates.values()].sort((left, right) => right.score - left.score || right.sources.length - left.sources.length || left.number.localeCompare(right.number));
      const eligible = ranked.filter((item) => {
        const best = item.sources.map((source) => state.get(source.key)?.signals || 0).sort((a, b) => b - a)[0] || 0;
        return best >= 30;
      });
      // Không bịa số: thiếu 30 tín hiệu thì giữ ưu tiên cũ, chỉ học cho kỳ sau.
      const selected = eligible.length ? eligible : ranked;
      const one = selected.slice(0, 1).map((item) => item.number);
      const two = selected.slice(0, 2).map((item) => item.number);
      const actualDay1 = new Set(row.days[0]?.actual || []);
      const missed = ranked.filter((item) => actualDay1.has(item.number) && !two.includes(item.number)).slice(0, 8)
        .map((item) => ({ number: item.number, formulas: item.sources.map((source) => source.formula) }));
      output.push({
        ...row,
        learnerOne: markDays(one, row.days),
        learnerTwo: markDays(two, row.days),
        learnerOneTargets: one,
        learnerTwoTargets: two,
        lesson: {
          legacyTwoMatchedDay1: row.legacyTwo.filter((number) => actualDay1.has(number)),
          learnerTwoMatchedDay1: two.filter((number) => actualDay1.has(number)),
          missedActiveSignalsDay1: missed,
          note: missed.length
            ? 'Có tín hiệu đang hoạt động trúng ngày 1 nhưng không nằm trong 2 số đã chọn; chỉ được dùng để cập nhật trọng số cho ngày sau.'
            : 'Không có tín hiệu nguồn khác trúng ngày 1 bị bỏ qua trong tập tín hiệu đang hoạt động.',
        },
      });
    }
    // Cả nhóm cùng ngày được dự báo trước; kết quả ngày này chỉ cập nhật sau khi đã khóa toàn bộ dự báo.
    // Một nguồn/số chỉ được học đúng một lần cho mỗi ngày. Sáu biến thể VIP/khung
    // cùng dùng một tín hiệu gốc, nên không được nhân trọng số lên sáu lần.
    const updates = new Map();
    for (const row of current) {
      const actual = new Set(row.days[0]?.actual || []);
      row.sources.forEach((source) => source.targets.forEach((number) => {
        const key = `${source.rule}|${number}`;
        if (!updates.has(key)) updates.set(key, Number(actual.has(number)));
      }));
    }
    for (const [key, hit] of updates) {
      const currentState = state.get(key) || { signals: 0, wins: 0, recentSignals: 0, recentWins: 0 };
      currentState.signals += 1;
      currentState.wins += hit;
      currentState.recentSignals = (currentState.recentSignals * 0.97) + 1;
      currentState.recentWins = (currentState.recentWins * 0.97) + hit;
      state.set(key, currentState);
    }
  }
  return output;
}

try {
  const replay = await replayLegacyVipPriorities({
    from,
    to,
    windows: [1, 2, 3],
    onProgress: ({ completed, total, targetDate }) => console.log(`[${completed}/${total}] Đã khóa dự báo trước kết quả ${targetDate}`),
  });
  const rows = learnerRows(replay.rows);
  const variants = [1, 2, 3].flatMap((window) => ['vip1', 'vip2'].map((vipMode) => {
    const selected = rows.filter((row) => row.window === window && row.vipMode === vipMode);
    return {
      vipMode,
      window,
      legacyOne: summarize(selected.map((row) => ({ legacy: markDays(row.legacyOne, row.days) })), 'legacy', window),
      legacyTwo: summarize(selected.map((row) => ({ legacy: markDays(row.legacyTwo, row.days) })), 'legacy', window),
      learnerOne: summarize(selected, 'learnerOne', window),
      learnerTwo: summarize(selected, 'learnerTwo', window),
    };
  }));
  const report = {
    meta: {
      from,
      to,
      policy: 'Replay walk-forward: mỗi targetDate tạo dự báo từ dữ liệu đến D-1; kết quả D chỉ cập nhật trọng số sau khi dự báo đã khóa. Không ghi snapshot, không thay đổi VIP hoặc database.',
      limitation: '“Lý do” là dấu vết tín hiệu đã kích hoạt/trúng, không phải khẳng định nguyên nhân số xuất hiện.',
    },
    variants,
    rows,
  };
  await writeFile(output, JSON.stringify(report, null, 2), 'utf8');
  console.table(variants.map((row) => ({
    vip: row.vipMode,
    khung: row.window,
    'cũ 1 số D1': row.legacyOne.throughDay1?.rate,
    'học 1 số D1': row.learnerOne.throughDay1?.rate,
    'cũ 2 số D1': row.legacyTwo.throughDay1?.rate,
    'học 2 số D1': row.learnerTwo.throughDay1?.rate,
  })));
  console.log(`Đã lưu replay: ${output}`);
} finally {
  await pool.end();
}
