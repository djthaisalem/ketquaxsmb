param([string]$ProjectRoot = 'C:\sites\ketquaxsmb')
$ErrorActionPreference = 'Stop'
$node = Join-Path $ProjectRoot '.runtime\node-v24.22.3-win-x64\node.exe'
$backend = Join-Path $ProjectRoot 'lottery-crawl-master'
if (!(Test-Path -LiteralPath $node)) { throw 'Application Node runtime is missing.' }
Set-Location $backend
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
$repairCode = @'
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('dotenv');
const source = fs.readFileSync('.env', 'utf8');
const settings = parse(source);
const match = source.match(/^ADMIN_PASSWORD=(.*)$/m);
let password = settings.ADMIN_PASSWORD;
if (match && match[1].trim().startsWith(String.fromCharCode(34))) {
  try {
    const decoded = JSON.parse(match[1].trim());
    if (typeof decoded === 'string') password = decoded;
  } catch {}
}
if (!password || /[\r\n]/.test(password)) throw new Error('Missing or invalid CMS password in .env');
const candidates = [39, 34, 96].map(code => {
  const quote = String.fromCharCode(code);
  return quote + password + quote;
});
candidates.push(password);
const value = candidates.find(candidate => parse('ADMIN_PASSWORD=' + candidate).ADMIN_PASSWORD === password);
if (value === undefined) throw new Error('Cannot safely encode password in .env');
const backup = path.resolve('..', '.deploy-backups', 'cms-login-' + Date.now());
fs.mkdirSync(backup, { recursive: true });
fs.copyFileSync('.env', path.join(backup, 'backend.env'));
const line = 'ADMIN_PASSWORD=' + value;
const updated = match ? source.replace(/^ADMIN_PASSWORD=.*$/m, () => line) : source + '\n' + line + '\n';
fs.writeFileSync('.env', updated, 'utf8');
console.log(JSON.stringify({username: settings.ADMIN_USERNAME || 'admin', password, backup}));
'@
$json = & $node -e $repairCode
if ($LASTEXITCODE -ne 0) { throw 'Could not repair CMS configuration.' }
$config = $json | ConvertFrom-Json
$env:ADMIN_USERNAME = $config.username
$env:ADMIN_PASSWORD = $config.password
$env:PORT = '3101'
$env:HOST = '127.0.0.1'
$env:NODE_ENV = 'production'
$env:Path = (Split-Path -Parent $node) + ';' + $env:Path
& pm2.cmd restart ketquaxsmb --interpreter $node --update-env
if ($LASTEXITCODE -ne 0) { throw 'PM2 restart failed.' }
$login = $null
for ($attempt = 0; $attempt -lt 12; $attempt++) {
    Start-Sleep -Seconds 3
    try {
        $body = @{ username = $config.username; password = $config.password } | ConvertTo-Json -Compress
        $login = Invoke-RestMethod 'http://127.0.0.1:3101/api/admin/login' -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 10
        if ($login.token) { break }
    } catch {
        $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
        if ($status -ge 400 -and $status -lt 500) { throw }
    }
}
if (!$login.token) { throw 'CMS login health check failed. Send the error without sharing passwords.' }
& pm2.cmd save
if ($LASTEXITCODE -ne 0) { throw 'Login is working but PM2 save failed.' }
Write-Host "CMS login verified. Username: $($config.username)" -ForegroundColor Green
Write-Host 'Use the password you entered during the security upgrade.'
Write-Host "Configuration backup: $($config.backup)"
