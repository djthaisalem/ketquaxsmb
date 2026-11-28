import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { backtestVip1SignalThresholds } from '../src/controllers/dashboard.controller.mjs';
import pool from '../src/db.mjs';

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const from = option('from', '2026-07-01');
const to = option('to', '2026-07-31');
const thresholds = option('thresholds', '30,120,180,365').split(',').map(Number).filter((value) => Number.isInteger(value) && value > 0);
if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to || !thresholds.length) {
  throw new Error('Tham số không hợp lệ. Dùng --from=YYYY-MM-DD --to=YYYY-MM-DD --thresholds=30,120,180,365.');
}

try {
  const report = await backtestVip1SignalThresholds({ from, to, thresholds, window: 2 });
  const reportDirectory = resolve('reports');
  await mkdir(reportDirectory, { recursive: true });
  const baseName = `vip1-thresholds-${from}-${to}`;
  const jsonPath = resolve(reportDirectory, `${baseName}.json`);
  const csvPath = resolve(reportDirectory, `${baseName}.csv`);
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  const header = ['date', 'threshold', 'from', 'targets', 'signals', 'historical_rate', 'matched_day_1', 'matched_day_2', 'win_day_1', 'win_within_2_days'];
  const lines = report.daily.map((row) => [
    row.targetDate, row.threshold, row.from || '', (row.targets || []).join(' '), row.signals || '', row.historicalRate ?? '',
    (row.matchedDay1 || []).join(' '), (row.matchedDay2 || []).join(' '), Boolean(row.winDay1), Boolean(row.winWithin2Days),
  ].map((value) => `"${String(value).replaceAll('"', '""')}"`).join(','));
  await writeFile(csvPath, `${header.join(',')}\n${lines.join('\n')}\n`, 'utf8');
  console.table(report.summary);
  console.log(`JSON: ${jsonPath}`);
  console.log(`CSV: ${csvPath}`);
} finally {
  await pool.end();
}
