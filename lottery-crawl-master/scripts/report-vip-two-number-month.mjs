import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';

const settings = config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
if (settings.error) throw settings.error;
Object.assign(process.env, settings.parsed);
const { default: pool } = await import('../src/db.mjs');
const option = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const from = option('from', today.slice(0, 8) + '01');
const requestedTo = option('to', today);
const shift = (date, days) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
if (![from, requestedTo].every(date => /^\d{4}-\d{2}-\d{2}$/.test(date)) || from > requestedTo) throw new Error('Khoảng ngày không hợp lệ.');

try {
  const latest = (await pool.query('SELECT MAX(draw_date)::text AS date FROM lottery_draws')).rows[0].date;
  const to = latest && latest < requestedTo ? latest : requestedTo;
  if (!latest || to < from) throw new Error('Chưa có kết quả trong khoảng yêu cầu.');
  const days = [];
  for (let date = from; date <= to; date = shift(date, 1)) days.push(date);
  const snapshots = (await pool.query(`SELECT target_date::text AS date, vip_mode AS mode, window_size AS window, payload,
    generated_at::text FROM vip_strategy_snapshots WHERE number_size=2 AND target_date BETWEEN $1 AND $2
    ORDER BY target_date`, [from, to])).rows;
  const prizes = (await pool.query('SELECT draw_date::text AS date, numbers FROM lottery_prizes WHERE draw_date BETWEEN $1 AND $2', [from, to])).rows;
  const actual = new Map();
  for (const row of prizes) {
    if (!actual.has(row.date)) actual.set(row.date, []);
    actual.get(row.date).push(...row.numbers.map(number => String(number).slice(-2)));
  }
  const groups = new Map();
  for (const row of snapshots) {
    for (const [method, signal] of [
      ...(row.payload.items || []).map(item => [item.rule || item.group, item]),
      ['Đề xuất ưu tiên 2 số (tự chọn phương pháp)', row.payload.recommendation],
    ]) {
      if (!signal) continue;
      const key = JSON.stringify([row.mode, row.window, method]);
      if (!groups.has(key)) groups.set(key, { mode: row.mode, window: row.window, method, dates: new Map() });
      const targets = [...new Set((signal.targets || []).map(String))];
      if (targets.length === 2 && targets.every(value => /^\d{2}$/.test(value))) groups.get(key).dates.set(row.date, targets);
    }
  }
  const summaries = [];
  for (const group of groups.values()) {
    let active = null;
    let betDays = 0, hitDays = 0, occurrences = 0, wins = 0, losses = 0, missed = 0, streak = 0, maxMiss = 0;
    const detail = [];
    for (const date of days) {
      if (!actual.has(date)) throw new Error(`Thiếu kết quả ${date}; không chấm vượt qua ngày thiếu.`);
      if (!active) {
        const targets = group.dates.get(date);
        if (!targets) { missed += 1; continue; }
        active = { start: date, targets, age: 0 };
      }
      active.age += 1;
      betDays += 1;
      const hits = actual.get(date).filter(number => active.targets.includes(number)).length;
      occurrences += hits;
      if (hits) { hitDays += 1; wins += 1; streak = 0; }
      else { streak += 1; maxMiss = Math.max(maxMiss, streak); }
      detail.push({ date, start: active.start, targets: active.targets, hits });
      if (hits || active.age === group.window) {
        if (!hits) losses += 1;
        active = null;
      }
    }
    if (!betDays) continue;
    summaries.push({ mode: group.mode, window: group.window, method: group.method,
      days: betDays, totalDays: days.length, skipped: missed, hitDays, wins, losses,
      open: active ? 1 : 0, maxMiss, occurrences,
      hitRate: Number((100 * hitDays / betDays).toFixed(1)),
      cycleRate: wins + losses ? Number((100 * wins / (wins + losses)).toFixed(1)) : null,
      detail });
  }
  const coverage = ['vip1', 'vip2'].flatMap(mode => [1, 2, 3].map(window => ({ mode, window,
    snapshots: snapshots.filter(row => row.mode === mode && row.window === window).length, expected: days.length })));
  console.log(`Kết quả local: ${latest}. Khoảng chấm: ${from} → ${to} (${days.length} ngày).`);
  console.table(coverage);
  console.log('Mỗi chu kỳ giữ nguyên đúng 2 số, dừng khi có ít nhất 1 số xuất hiện hoặc hết khung; chu kỳ tiếp theo bắt đầu ngày sau.');
  const ranked = summaries.sort((a,b) => b.hitRate-a.hitRate || a.maxMiss-b.maxMiss);
  for (const window of [1,2,3]) {
    console.log(`\nKHUNG ${window} NGÀY: chỉ xếp hạng phương pháp đủ cặp 2 số trong toàn kỳ`);
    console.table(ranked.filter(row => row.window === window && row.skipped === 0).map(({detail,...row}) => row));
  }
  console.log('\nPhương pháp có ngày không đủ 2 số (không so ngang với theo đủ mỗi ngày):');
  console.table(ranked.filter(row => row.skipped > 0).map(({detail,...row}) => row));
  const dailyBest = ranked.find(row => row.window === 1 && row.skipped === 0 && !row.method.startsWith('Đề xuất'));
  if (dailyBest) {
    console.log('\nCHI TIẾT PHƯƠNG PHÁP ĐƠN DẪN ĐẦU KHUNG 1 NGÀY:');
    console.log(dailyBest.mode, dailyBest.method);
    console.table(dailyBest.detail.map(row => ({ ...row, targets: row.targets.join(' / ') })));
  }
  console.log('Đây là đối chiếu hồi cứu snapshot hiện có, không phải bằng chứng dự báo tương lai hay lợi nhuận. Chưa tính tiền vì chưa có mức chi/trả thưởng.');
  if (coverage.some(row => row.snapshots !== row.expected)) console.log('CHƯA ĐỦ VIP trong khoảng chấm: cần hoàn tất tính trước khi kết luận toàn kỳ.');
  if (to < requestedTo) console.log(`CHƯA ĐỦ kết quả đến ${requestedTo}: nhận định chỉ có giá trị đến ${to}.`);
} finally {
  await pool.end();
}
