param(
    [string]$ProjectRoot = 'C:\sites\ketquaxsmb'
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
$backend = Join-Path $ProjectRoot 'lottery-crawl-master'
$frontend = Join-Path $ProjectRoot 'lottery-frontend-master'
$envFile = Join-Path $backend '.env'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $ProjectRoot ".deploy-backups\$stamp"

foreach ($file in @("$backend\package-lock.json", "$frontend\package-lock.json", $envFile)) {
    if (!(Test-Path -LiteralPath $file)) { throw "Missing required file: $file" }
}
$pm2Command = (Get-Command pm2.cmd -ErrorAction Stop).Source
$pm2Json = & $pm2Command jlist
if ($LASTEXITCODE -ne 0) { throw 'Cannot read PM2 process list.' }
# Summarize PM2 JSON using Node before handing it to Windows PowerShell 5.1.
$pm2Filter = @'
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const rows = JSON.parse(input.replace(/^\uFEFF/, ''));
  const summary = rows.filter(p => p.name === 'ketquaxsmb').map(p => ({
    name: p.name,
    pm2_env: {
      pm_cwd: p.pm2_env.pm_cwd,
      PORT: p.pm2_env.PORT,
      exec_interpreter: p.pm2_env.exec_interpreter,
    },
  }));
  if (summary.length !== 1) throw new Error('Expected exactly one ketquaxsmb process');
  console.log(JSON.stringify(summary[0]));
});
'@
$pm2Summary = ($pm2Json -join "`n") | & node -e $pm2Filter
if ($LASTEXITCODE -ne 0) { throw 'Cannot parse PM2 state with Node.' }
$app = @($pm2Summary | ConvertFrom-Json | Where-Object { $_.name -eq 'ketquaxsmb' })
if ($app.Count -ne 1) { throw 'Expected exactly one PM2 app named ketquaxsmb.' }
$app = $app[0]
if ([IO.Path]::GetFullPath($app.pm2_env.pm_cwd).TrimEnd('\') -ine $backend.TrimEnd('\')) {
    throw 'PM2 app directory differs from the requested project.'
}
if ($app.pm2_env.PORT -and [string]$app.pm2_env.PORT -ne '3101') {
    throw 'PM2 PORT differs from IIS upstream 3101. Check configuration first.'
}
$previousInterpreter = $app.pm2_env.exec_interpreter
New-Item -ItemType Directory -Path $backup -Force | Out-Null
Copy-Item -LiteralPath $envFile -Destination (Join-Path $backup 'backend.env')
$pm2Json | Set-Content -LiteralPath (Join-Path $backup 'pm2-before.json') -Encoding UTF8
$webConfig = Join-Path $ProjectRoot 'web.config'
if (Test-Path -LiteralPath $webConfig) {
    Copy-Item -LiteralPath $webConfig -Destination (Join-Path $backup 'web.config')
}
$build = Join-Path $frontend 'build'
if (Test-Path -LiteralPath $build) {
    Copy-Item -LiteralPath $build -Destination (Join-Path $backup 'build') -Recurse
}

$version = '24.22.3'
$archiveName = "node-v$version-win-x64.zip"
$expectedHash = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'
$runtimeRoot = Join-Path $ProjectRoot '.runtime'
$runtimeDir = Join-Path $runtimeRoot "node-v$version-win-x64"
New-Item -ItemType Directory -Path $runtimeRoot -Force | Out-Null
$archive = Join-Path $runtimeRoot $archiveName
Invoke-WebRequest "https://nodejs.org/dist/v$version/$archiveName" -OutFile $archive -UseBasicParsing
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedHash) {
    throw 'Node archive SHA256 mismatch.'
}
Expand-Archive -LiteralPath $archive -DestinationPath $runtimeRoot -Force
$node = Join-Path $runtimeDir 'node.exe'
$npmCli = Join-Path $runtimeDir 'node_modules\npm\bin\npm-cli.js'
$env:Path = "$runtimeDir;$env:Path"
& $node --version

# Ensure production dependencies and build use this application's runtime.
Set-Location $backend
& $node $npmCli ci --omit=dev --ignore-scripts --no-fund
if ($LASTEXITCODE -ne 0) { throw 'Backend dependency installation failed.' }
& $node $npmCli audit --omit=dev --audit-level=low
if ($LASTEXITCODE -ne 0) { throw 'Backend security audit failed.' }
Set-Location $frontend
& $node $npmCli ci --include=dev --ignore-scripts --no-fund
if ($LASTEXITCODE -ne 0) { throw 'Frontend dependency installation failed.' }
& $node $npmCli audit --audit-level=low
if ($LASTEXITCODE -ne 0) { throw 'Frontend security audit failed.' }
$env:NODE_OPTIONS = '--max-old-space-size=2048'
& $node $npmCli run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed. Previous build backup: $backup\build" }

Set-Location $backend
$envText = [IO.File]::ReadAllText($envFile)
$passwordMatch = [regex]::Match($envText, '(?m)^ADMIN_PASSWORD=(.*)$')
if (!$passwordMatch.Success -or $passwordMatch.Groups[1].Value.Trim().Length -lt 12) {
    $securePassword = Read-Host 'Set a new CMS admin password (12+ characters)' -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    try { $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($password.Length -lt 12 -or $password -match '[\r\n]') { throw 'Password must contain at least 12 characters.' }
    $dotenvEncoder = @'
const { parse } = require('dotenv');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const password = JSON.parse(input.replace(/^\uFEFF/, ''));
  const candidates = [39, 34, 96].map(code => {
    const quote = String.fromCharCode(code);
    return quote + password + quote;
  });
  candidates.push(password);
  const value = candidates.find(candidate => parse('ADMIN_PASSWORD=' + candidate).ADMIN_PASSWORD === password);
  if (value === undefined) throw new Error('Cannot safely represent this password in .env');
  console.log('ADMIN_PASSWORD=' + value);
});
'@
    $passwordLine = ($password | ConvertTo-Json -Compress) | & $node -e $dotenvEncoder
    if ($LASTEXITCODE -ne 0) { throw 'Password encoding failed.' }
    if ($passwordMatch.Success) {
        $envText = $envText.Remove($passwordMatch.Index, $passwordMatch.Length).Insert($passwordMatch.Index, $passwordLine)
    } else { $envText += "`r`n$passwordLine`r`n" }
    [IO.File]::WriteAllText($envFile, $envText, $utf8)
}

Set-Location $backend
# Only the ketquaxsmb process receives the new interpreter and environment.
$env:PORT = '3101'
$env:HOST = '127.0.0.1'
$env:NODE_ENV = 'production'
# Explicitly replace any stale credentials retained in PM2's environment.
$serverConfigJson = & $node --input-type=module -e "import { config } from 'dotenv'; const result = config({ quiet: true }); if (result.error) throw result.error; process.stdout.write(JSON.stringify(result.parsed));"
if ($LASTEXITCODE -ne 0) { throw 'Cannot parse server .env.' }
$serverConfig = $serverConfigJson | ConvertFrom-Json
foreach ($key in @('ADMIN_USERNAME', 'ADMIN_PASSWORD', 'DATABASE_URL')) {
    $value = $serverConfig.$key
    if ($key -eq 'ADMIN_USERNAME' -and !$value) { $value = 'admin' }
    if (!$value) { throw "Missing server configuration: $key" }
    [Environment]::SetEnvironmentVariable($key, [string]$value, 'Process')
}
& $node '.\scripts\migrate-vip-packages.mjs'
if ($LASTEXITCODE -ne 0) { throw 'VIP package migration failed.' }
& $node '.\scripts\sync-test-members.mjs'
if ($LASTEXITCODE -ne 0) { throw 'Test membership synchronization failed.' }
& $pm2Command restart ketquaxsmb --interpreter $node --update-env
if ($LASTEXITCODE -ne 0) { throw 'PM2 restart failed.' }
$healthy = $false
for ($attempt = 0; $attempt -lt 12; $attempt++) {
    Start-Sleep -Seconds 5
    try {
        foreach ($path in @('/', '/app', '/admin', '/api/lottery/dashboard')) {
            $response = Invoke-WebRequest "http://127.0.0.1:3101$path" -UseBasicParsing -TimeoutSec 15
            if ($response.StatusCode -ne 200) { throw "Health check failed: $path" }
        }
        $healthy = $true
        break
    } catch { Write-Host "Waiting for application ($($attempt + 1)/12)..." }
}
if (!$healthy) {
    & $pm2Command logs ketquaxsmb --lines 50 --nostream
    throw "Deployment health check failed. Backups: $backup. Previous interpreter: $previousInterpreter"
}
& $pm2Command save
if ($LASTEXITCODE -ne 0) { throw 'Application is healthy but PM2 save failed.' }
Write-Host "Updated ketquaxsmb with Node $version. Backend and frontend health checks passed." -ForegroundColor Green
Write-Host "Backups: $backup"
Write-Host 'Check the public website and CMS login. Other server runtimes require separate version inventory.'
