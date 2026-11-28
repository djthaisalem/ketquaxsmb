param()
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'lottery-crawl-master'
$node = Join-Path $root '.runtime\node-v24.22.3-win-x64\node.exe'
if (!(Test-Path -LiteralPath $node)) { throw 'Missing project Node runtime.' }
$oldDatabaseUrl = $env:DATABASE_URL
Push-Location $backend
try {
    $inspect = @"
const fs = require('node:fs');
const {parse} = require('dotenv');
const {Client} = require('pg');
(async () => {
  const settings = parse(fs.readFileSync('.env','utf8'));
  const url = new URL(settings.DATABASE_URL);
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('Expected LOCAL database host');
  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const client = new Client({connectionString:settings.DATABASE_URL,connectionTimeoutMillis:10000});
  try {
    await client.connect();
    const latest = (await client.query('SELECT MAX(draw_date)::text AS date FROM lottery_draws')).rows[0].date;
    const from = today.slice(0,8)+'01';
    const missing = (await client.query("SELECT d::date::text AS date FROM generate_series(`$1::date,`$2::date,'1 day') d WHERE NOT EXISTS(SELECT 1 FROM lottery_draws WHERE draw_date=d::date) ORDER BY d",[from,today])).rows.map(row=>row.date);
    console.log(JSON.stringify({databaseUrl:settings.DATABASE_URL,today,from,latest,missing}));
  } finally { await client.end(); }
})().catch(error=>{console.error(error.message);process.exitCode=1;});
"@
    $json = $inspect | & $node -
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect local database.' }
    $state = $json | ConvertFrom-Json
    $env:DATABASE_URL = $state.databaseUrl
    Write-Host "LOCAL results through $($state.latest). Update through $($state.today)." -ForegroundColor Cyan
    $failed = @()
    foreach ($date in @($state.missing)) {
        Write-Host "Crawl $date" -ForegroundColor Cyan
        & $node '.\scripts\crawl-minhngoc-to-postgres.mjs' $date $date
        if ($LASTEXITCODE -ne 0) { $failed += $date }
    }
    $pastFailures = @($failed | Where-Object { $_ -ne $state.today })
    if ($pastFailures.Count) { throw "Crawl failed for past dates: $($pastFailures -join ', '). Re-run after fixing the source/network error." }
    if ($failed -contains $state.today) { Write-Warning 'Today may not have published results. Calculations use the latest saved draw.' }
    Write-Host 'Resume all missing VIP snapshots from 2026-09-06; skip complete days and refresh result history.' -ForegroundColor Cyan
    & $node '.\scripts\resume-vip-local.mjs'
    if ($LASTEXITCODE -ne 0) { throw 'VIP computation failed. Re-run to resume.' }
    & $node '.\scripts\refresh-homepage-forecasts.mjs' $state.today
    if ($LASTEXITCODE -ne 0) { throw 'Homepage refresh failed.' }
    $report = Join-Path $backend ('reports\vip-two-number-' + $state.from + '-to-' + $state.today + '.txt')
    New-Item -ItemType Directory -Path (Split-Path -Parent $report) -Force | Out-Null
    & $node '.\scripts\report-vip-two-number-month.mjs' "--from=$($state.from)" "--to=$($state.today)" | Tee-Object -FilePath $report
    if ($LASTEXITCODE -ne 0) { throw 'VIP report failed.' }
    Write-Host "DONE. Report: $report" -ForegroundColor Green
} finally {
    $env:DATABASE_URL = $oldDatabaseUrl
    Pop-Location
}
