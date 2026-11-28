import { roi3Targets } from './research-statistics.mjs';
import pool from './db.mjs';
import { salemTargetsFromHistory } from './salem-walk-forward.mjs';

const REPLAY_FROM = '2026-01-01';
const TRAILING = 60;
const labels = { vip1: 'VIP 1', vip2: 'VIP 2', salem: 'Salem', hot14: 'Tần suất 14 kỳ', gan: 'Lô gan', roi3: 'Lô rơi 3 kỳ' };
const pct = (n) => Math.round(Number(n || 0) * 1000) / 10;
const dec = (n) => Math.round(Number(n || 0) * 1000) / 1000;
const two = (n) => String(n).padStart(2, '0').slice(-2);
const choose = (n, k) => { let value = 1; for (let i = 1; i <= k; i += 1) value = value * (n - k + i) / i; return k < 0 || k > n ? 0 : value; };
const baseline = (covered) => 1 - choose(100 - covered, 2) / choose(100, 2);

function loadDays(rows) {
  const byDate = new Map();
  rows.forEach((row) => { if (!byDate.has(row.date)) byDate.set(row.date, { date: row.date, raw: [], unique: new Set() }); row.numbers.forEach((n) => { const v = two(n); byDate.get(row.date).raw.push(v); byDate.get(row.date).unique.add(v); }); });
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}
function snapshotMap(rows) {
  const out = new Map();
  rows.forEach((row) => { const targets = [...new Set((row.targets || []).map(two))]; if (!targets.length) return; const source = row.mode === 'vip1' ? 'vip1' : 'vip2'; if (!out.has(row.date)) out.set(row.date, []); out.get(row.date).push({ key: `${source}-khung${row.window}`, source, targets }); });
  return out;
}
function hot14(history) { const count = new Uint16Array(100); history.slice(-14).forEach((day) => day.unique.forEach((n) => { count[Number(n)] += 1; })); return history.length < 14 ? [] : [...Array(100).keys()].sort((a, b) => count[b] - count[a] || a - b).slice(0, 2).map(two); }
function gan(history) { const seen = Array(100).fill(-1); history.forEach((day, index) => day.unique.forEach((n) => { seen[Number(n)] = index; })); return history.length < 30 ? [] : [...Array(100).keys()].sort((a, b) => seen[a] - seen[b] || a - b).slice(0, 2).map(two); }

function experts(date, index, days, history, snapshots, selected) {
  const out = (snapshots.get(date) || []).filter((x) => selected.has(x.source));
  const add = (source, targets) => { if (selected.has(source) && targets.length) out.push({ key: source, source, targets }); };
  add('hot14', hot14(history)); add('gan', gan(history)); add('roi3', roi3Targets(history));
  add('salem', (salemTargetsFromHistory(days, index - 1)?.slice(0, 2).map((x) => x.number)) || []);
  return out;
}
function weight(replay, key) { const rows = replay.filter((r) => r.expertHits.has(key)).slice(-TRAILING); if (!rows.length) return 1; const wins = rows.reduce((s, r) => s + Number(r.expertHits.get(key)), 0); const base = rows.reduce((s, r) => s + r.baseline, 0); return Math.max(.35, Math.min(2.4, (wins + 8) / (base + 8))); }
function predict(expertList, replay) { const votes = new Map(); const leaders = []; expertList.forEach((expert) => { const w = weight(replay, expert.key); leaders.push({ key: expert.key, source: expert.source, weight: dec(w) }); expert.targets.forEach((n) => votes.set(n, (votes.get(n) || 0) + w)); }); return { targets: [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map(([n]) => n), leaders: leaders.sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key)).slice(0, 3) }; }
function summary(rows) { const wins = rows.filter((r) => r.hit).length; const base = rows.reduce((s, r) => s + r.baseline, 0) / Math.max(1, rows.length); const rate = wins / Math.max(1, rows.length); return { signals: rows.length, wins, hitRate: pct(rate), baseline: pct(base), lift: pct(rate / Math.max(.001, base)), averageMatched: dec(rows.reduce((s, r) => s + r.matched.length, 0) / Math.max(1, rows.length)) }; }

export async function calculateEnsembleWalkForward({ from, to, sources = Object.keys(labels) }) {
  const selected = new Set(sources.filter((source) => labels[source]));
  if (!selected.size) throw new Error('Chọn ít nhất một phương pháp để kết hợp.');
  const [snapshotsResult, prizesResult] = await Promise.all([
    pool.query(`SELECT target_date::text AS date, vip_mode AS mode, window_size AS window, payload -> 'recommendation' -> 'targets' AS targets FROM vip_strategy_snapshots WHERE number_size = 2 AND target_date >= $1::date ORDER BY target_date, vip_mode, window_size`, [REPLAY_FROM]),
    pool.query(`SELECT draw_date::text AS date, numbers FROM lottery_prizes WHERE draw_date >= '2005-01-01'::date ORDER BY draw_date`),
  ]);
  const days = loadDays(prizesResult.rows); const index = new Map(days.map((day, i) => [day.date, i])); const snapshots = snapshotMap(snapshotsResult.rows); const replay = [];
  [...snapshots.keys()].filter((date) => date >= REPLAY_FROM).sort().forEach((date) => { const i = index.get(date); if (i === undefined) return; const list = experts(date, i, days, days.slice(0, i), snapshots, selected); const forecast = predict(list, replay); if (forecast.targets.length !== 2) return; const actual = days[i].unique; const matched = forecast.targets.filter((n) => actual.has(n)); replay.push({ date, targets: forecast.targets, matched, hit: matched.length > 0, baseline: baseline(actual.size), leaders: forecast.leaders, expertHits: new Map(list.map((x) => [x.key, x.targets.some((n) => actual.has(n))])) }); });
  const rows = replay.filter((row) => row.date >= from && row.date <= to);
  const latest = days.at(-1); const nextDate = latest ? new Date(new Date(`${latest.date}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10) : null; const next = latest ? predict(experts(nextDate, days.length, days, days, snapshots, selected), replay) : null;
  return { meta: { policy: 'Mỗi ngày khóa cặp số trước khi biết kết quả. Trọng số từng phương pháp chỉ dựa trên tối đa 60 kỳ đã chấm trước đó; không chỉnh lại bằng kết quả ngày đang kiểm tra.', sources: [...selected].map((key) => ({ key, label: labels[key] })), researchOnly: true }, summary: summary(rows), future: next?.targets.length === 2 ? { date: nextDate, targets: next.targets, leaders: next.leaders, sourceThrough: latest.date } : null, rows: rows.slice().reverse().map(({ expertHits, ...row }) => row) };
}
