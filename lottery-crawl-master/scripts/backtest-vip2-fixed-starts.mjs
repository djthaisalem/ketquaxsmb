import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { backtestVip2FixedStarts } from '../src/controllers/dashboard.controller.mjs';
import pool from '../src/db.mjs';

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const from = option('from', '2026-01-01');
const to = option('to', '2026-08-11');
const starts = option('starts', '2015-01-01,2016-01-01,2018-01-01,2019-01-01,2021-01-01,2022-01-01,2024-01-01,2025-01-01').split(',');
const windows = option('windows', '1,2,3').split(',').map(Number).filter((value) => [1, 2, 3].includes(value));
let lastPercent = -1;

try {
  const report = await backtestVip2FixedStarts({
    from,
    to,
    starts,
    windows,
    onProgress: ({ completed, total }) => {
      const percent = Math.floor(completed * 100 / total);
      if (percent >= lastPercent + 5) {
        lastPercent = percent;
        console.log(`Tiến độ: ${percent}% (${completed}/${total})`);
      }
    },
  });
  const reportDirectory = resolve('reports');
  await mkdir(reportDirectory, { recursive: true });
  const startKey = starts.map((value) => value.slice(0, 4)).join('-');
  const filePath = resolve(reportDirectory, `vip2-fixed-starts-${startKey}-${from}-${to}.json`);
  await writeFile(filePath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.table(report.summary);
  console.log(`JSON: ${filePath}`);
} finally {
  await pool.end();
}
