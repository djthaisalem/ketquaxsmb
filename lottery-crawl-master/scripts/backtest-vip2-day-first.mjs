import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { backtestVip2DayFirst } from '../src/controllers/dashboard.controller.mjs';
import pool from '../src/db.mjs';

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const from = option('from', '2026-07-01');
const to = option('to', '2026-07-31');
const windows = option('windows', '1,2,3').split(',').map(Number).filter((value) => [1, 2, 3].includes(value));
const variant = option('variant', 'range-only');
if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to || !windows.length) {
  throw new Error('Dùng --from=YYYY-MM-DD --to=YYYY-MM-DD --windows=1,2,3.');
}

try {
  const report = await backtestVip2DayFirst({ from, to, windows, variant });
  const reportDirectory = resolve('reports');
  await mkdir(reportDirectory, { recursive: true });
  const filePath = resolve(reportDirectory, `vip2-day-first-${variant}-${from}-${to}.json`);
  await writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.table(report.summary);
  console.log(`JSON: ${filePath}`);
} finally {
  await pool.end();
}
