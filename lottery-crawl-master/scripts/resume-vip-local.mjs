import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';

const env = config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
if (env.error) throw env.error;
Object.assign(process.env, env.parsed);
const { default: pool } = await import('../src/db.mjs');
const { refreshVipStrategySnapshots } = await import('../src/controllers/dashboard.controller.mjs');
const { storeVipResultHistory } = await import('../src/vip-result-history.mjs');

const shift = (date, days) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const elapsed = (started) => `${((Date.now() - started) / 1000).toFixed(1)} giây`;

try {
  const result = await pool.query('SELECT MAX(draw_date)::text AS date FROM lottery_draws');
  const latest = result.rows[0].date;
  if (!latest) throw new Error('Database chưa có kết quả.');
  const end = shift(latest, 1);
  const dates = [];
  for (let date = '2026-09-06'; date <= end; date = shift(date, 1)) dates.push(date);
  console.log(`Kết quả local đến ${latest}. Tính VIP đến ${end}.`);
  const batchStarted = Date.now();
  for (const [dayIndex, date] of dates.entries()) {
    const existing = await pool.query(`SELECT COUNT(*)::int AS count
      FROM vip_strategy_snapshots WHERE target_date = $1
      AND vip_mode IN ('vip1', 'vip2') AND number_size IN (2, 3)
      AND window_size IN (1, 2, 3)`, [date]);
    const started = Date.now();
    if (existing.rows[0].count === 12) {
      console.log(`${date}: đã đủ snapshot, bỏ qua tính lại.`);
    } else {
      await refreshVipStrategySnapshots(date, {
        onProgress: ({ completed, total, window, numberSize, stage }) => {
          const percent = (completed * 100 / total).toFixed(1);
          const batch = ((dayIndex + completed / total) * 100 / dates.length).toFixed(1);
          const action = stage === 'saved' ? 'Đã lưu' : 'Đang tính';
          console.log(`${date} | Ngày: ${percent}% (${completed}/${total}) | Toàn đợt snapshot: ${batch}% | ${action} ${numberSize} số, khung ${window} ngày | ${elapsed(started)}`);
        },
      });
    }
    await storeVipResultHistory(date);
    console.log(`${date}: hoàn tất snapshot và lịch sử | Toàn đợt: ${((dayIndex + 1) * 100 / dates.length).toFixed(1)}% | ${elapsed(started)}`);
  }
  console.log(`HOÀN TẤT VIP LOCAL sau ${elapsed(batchStarted)}.`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
