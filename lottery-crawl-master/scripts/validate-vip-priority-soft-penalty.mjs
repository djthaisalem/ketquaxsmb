import { readFile, writeFile } from 'node:fs/promises';

const option = (name, fallback) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const input = option('input', 'reports/vip-priority-soft-penalty-tournament-2026-01-01-2026-08-21.json');
const legacyInput = option('legacy', 'reports/vip-priority-learning-2026-01-01-2026-08-21.json');
const output = option('output', 'reports/vip-priority-soft-penalty-validation-2026-01-01-2026-08-21.json');
const cutoffs = ['2026-04-01', '2026-05-01', '2026-06-01', '2026-07-01'];
const percent = (value) => Math.round(Number(value || 0) * 1000) / 10;

function metric(rows) {
  const wins = rows.filter((row) => row.matched.length).length;
  return { predictions: rows.length, wins, rate: percent(wins / rows.length) };
}

const source = JSON.parse(await readFile(input, 'utf8'));
const legacyReport = JSON.parse(await readFile(legacyInput, 'utf8'));
const rows = [];
for (const variant of source.variants) {
  const baseline = variant.policies.find((policy) => policy.name === 'Không phạt');
  for (const cutoff of cutoffs) {
    const trained = variant.policies.map((policy) => ({
      policy,
      train: metric(policy.predictions.filter((row) => row.targetDate < cutoff)),
    })).filter((item) => item.train.predictions >= 60);
    const winner = trained.sort((a, b) => b.train.rate - a.train.rate || b.train.wins - a.train.wins || a.policy.name.localeCompare(b.policy.name))[0];
    const test = metric(winner.policy.predictions.filter((row) => row.targetDate >= cutoff));
    const baselineTest = metric(baseline.predictions.filter((row) => row.targetDate >= cutoff));
    const legacyRows = legacyReport.rows
      .filter((row) => row.vipMode === variant.vipMode && row.window === variant.window && row.targetDate >= cutoff)
      .map((row) => ({ matched: row.legacyTwo.some((number) => row.days[0]?.actual.includes(number)) ? [true] : [] }));
    const legacyTest = metric(legacyRows);
    rows.push({
      vip: variant.vipMode,
      khung: variant.window,
      cutoff,
      chinhSachDuocChon: winner.policy.name,
      trainRate: winner.train.rate,
      testRate: test.rate,
      testWins: `${test.wins}/${test.predictions}`,
      baselineRate: baselineTest.rate,
      baselineWins: `${baselineTest.wins}/${baselineTest.predictions}`,
      chenhLechKy: test.wins - baselineTest.wins,
      legacyRate: legacyTest.rate,
      legacyWins: `${legacyTest.wins}/${legacyTest.predictions}`,
      chenhLechSoVoiCu: test.wins - legacyTest.wins,
    });
  }
}
const vip1Window3 = rows.filter((row) => row.vip === 'vip1' && row.khung === 3);
const result = {
  meta: {
    input,
    policy: 'Mỗi cutoff: chọn chính sách có D1 tốt nhất trước cutoff, chỉ chấm từ cutoff trở đi. Không chọn chính sách bằng chính dữ liệu kiểm thử.',
  },
  rows,
  vip1Window3,
};
await writeFile(output, JSON.stringify(result, null, 2), 'utf8');
console.table(rows);
console.log(`Đã lưu kiểm định: ${output}`);
