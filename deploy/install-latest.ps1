param([string]$ProjectRoot='C:\sites\ketquaxsmb')
$SourceRoot=Split-Path -Parent $PSScriptRoot
$ErrorActionPreference='Stop'
$ProjectRoot=(Resolve-Path -LiteralPath $ProjectRoot).Path.TrimEnd('\')
$node=Join-Path $ProjectRoot '.runtime\node-v24.22.3-win-x64\node.exe'
$frontend=Join-Path $ProjectRoot 'lottery-frontend-master'
$backend=Join-Path $ProjectRoot 'lottery-crawl-master'
if(!(Test-Path -LiteralPath $node)){throw 'Node runtime missing; nothing changed'}
$pm2=(Get-Command pm2.cmd -ErrorAction Stop).Source
$raw=& $pm2 jlist
if($LASTEXITCODE -ne 0){throw 'Cannot read PM2'}
$filtered=($raw -join "`n") | & $node (Join-Path $PSScriptRoot 'check-pm2.mjs')
if($LASTEXITCODE -ne 0){throw 'Cannot identify PM2 app'}
$app=ConvertFrom-Json -InputObject ($filtered -join "`n")
if([IO.Path]::GetFullPath([string]$app.cwd).TrimEnd('\') -ine $backend -or [IO.Path]::GetFullPath([string]$app.script) -ine (Join-Path $backend 'index.mjs')){throw 'PM2 does not point to this project'}
if($app.port -and [string]$app.port -ne '3101'){throw 'Expected VPS port 3101'}
foreach($pair in @(@('package.json','224cba0085088e42bb6dcd0dfaa820c88966c9e07162a40dccaf59e98a9efc33'),@('package-lock.json','6c8d4fc76ecf2a609cb2b4159e32b3669ec4b6fa895cb6627d6249182f137d69'))){if((Get-FileHash -LiteralPath (Join-Path $backend $pair[0]) -Algorithm SHA256).Hash -ine $pair[1]){throw 'Backend dependencies differ from installed v3; review before deployment'}}
$manifest=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'latest-manifest.json')))
if($manifest -isnot [array]){throw 'Invalid manifest'}
foreach($entry in $manifest){
 if($entry.path -isnot [string] -or $entry.path -notmatch '^(lottery-crawl-master|lottery-frontend-master|deploy)/' -or $entry.path -match '(^|/)\.\.?(/|$)' -or $entry.path -match '(^|/)\.env'){throw 'Invalid path'}
 $target=[IO.Path]::GetFullPath((Join-Path $ProjectRoot $entry.path))
 if(!$target.StartsWith($ProjectRoot+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Path outside project'}
 $source=Join-Path $SourceRoot $entry.path
 if((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ine $entry.sha256){throw "Package checksum failed: $($entry.path)"}
 if(Test-Path -LiteralPath $target){
  $hash=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
  if($hash -ine $entry.sha256 -and @($entry.allowedBefore) -notcontains $hash){throw "VPS source differs from the v3/v4/v5/v6 update: $($entry.path). Nothing changed."}
 } elseif($entry.before){throw "Expected existing file missing: $($entry.path)"}
}
$workers=@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.CommandLine -and $_.CommandLine.IndexOf($ProjectRoot,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -match 'worker\.mjs'})
if($workers.Count){throw 'A calculation worker is running. Wait for completion and rerun.'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$stage=Join-Path $ProjectRoot ('.runtime\cumulative-v9-'+$stamp)
$backup=Join-Path $ProjectRoot ('.deploy-backups\cumulative-v9-'+$stamp)
New-Item -ItemType Directory -Path $stage -Force | Out-Null
foreach($name in @('src','public','package.json','package-lock.json','index.html','vite.config.mjs')){Copy-Item -LiteralPath (Join-Path $frontend $name) -Destination (Join-Path $stage $name) -Recurse}
foreach($file in @(Get-ChildItem -LiteralPath $frontend -File -Force | Where-Object {$_.Name -match '^\.env($|\.)'})){Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $stage $file.Name)}
foreach($entry in $manifest){
 $source=Join-Path $SourceRoot $entry.path
 if($entry.path.StartsWith('lottery-frontend-master/')){New-Item -ItemType Directory -Path (Split-Path (Join-Path $stage $entry.path.Substring('lottery-frontend-master/'.Length))) -Force | Out-Null;Copy-Item -LiteralPath $source -Destination (Join-Path $stage $entry.path.Substring('lottery-frontend-master/'.Length)) -Force}
 elseif($entry.path.EndsWith('.mjs')){& $node --check $source;if($LASTEXITCODE -ne 0){throw "Syntax failed: $($entry.path)"}}
}
$env:PATH=(Split-Path $node)+';'+$env:PATH
$npm=Join-Path (Split-Path $node) 'node_modules\npm\bin\npm-cli.js'
Set-Location $stage
& $node $npm ci --include=dev --ignore-scripts --no-fund
if($LASTEXITCODE -ne 0){throw 'Staged npm ci failed; live unchanged'}
& $node $npm run build
if($LASTEXITCODE -ne 0){throw 'Staged build failed; live unchanged'}
New-Item -ItemType Directory -Path $backup -Force | Out-Null
$exists=@{}
foreach($entry in $manifest){
 $target=Join-Path $ProjectRoot $entry.path
 $exists[$entry.path]=Test-Path -LiteralPath $target
 if($exists[$entry.path]){
  $save=Join-Path $backup $entry.path
  New-Item -ItemType Directory -Path (Split-Path $save) -Force | Out-Null
  Copy-Item -LiteralPath $target -Destination $save
 }
}
$raw | Set-Content -LiteralPath (Join-Path $backup 'pm2-before.json') -Encoding UTF8
$stopped=$false;$copied=$false;$moved=$false
try {
 & $pm2 stop ketquaxsmb
 if($LASTEXITCODE -ne 0){throw 'Cannot stop application'}
 $stopped=$true
 $workers=@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.CommandLine -and $_.CommandLine.IndexOf($ProjectRoot,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -match 'worker\.mjs'})
 if($workers.Count){throw 'A worker started during staging; wait for it to finish'}
 & $node (Join-Path $PSScriptRoot 'prepare-apipay-schema.mjs') backup $backend (Join-Path $backup 'database-before.dump')
 if($LASTEXITCODE -ne 0){throw 'Database backup failed; update cancelled'}
 & $node (Join-Path $PSScriptRoot 'prepare-apipay-schema.mjs') migrate $backend
 if($LASTEXITCODE -ne 0){throw 'APIpay schema migration failed; update cancelled'}
 $copied=$true
 foreach($entry in $manifest){
  $target=Join-Path $ProjectRoot $entry.path
  New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $SourceRoot $entry.path) -Destination $target -Force
 }
 Move-Item -LiteralPath (Join-Path $frontend 'build') -Destination (Join-Path $backup 'build')
 $moved=$true
 Copy-Item -LiteralPath (Join-Path $stage 'build') -Destination (Join-Path $frontend 'build') -Recurse
 & $pm2 restart ketquaxsmb
 if($LASTEXITCODE -ne 0){throw 'Restart failed'}
 $healthy=$false
 for($i=0;$i -lt 6;$i++){
  try {foreach($path in @('/','/admin','/api/lottery/dashboard')){$r=Invoke-WebRequest ('http://127.0.0.1:3101'+$path) -UseBasicParsing -TimeoutSec 15;if($r.StatusCode -ne 200){throw 'HTTP check failed'}};$healthy=$true;break}
  catch {Start-Sleep -Seconds 3}
 }
 if(!$healthy){throw 'Health checks failed'}
 $historyResponse=Invoke-RestMethod 'http://127.0.0.1:3101/api/lottery/homepage-highlights' -TimeoutSec 30
 if(!$historyResponse.PSObject.Properties['history']){throw 'Updated history API is not active'}
 $first=[string]$historyResponse.history.first_date
 if($first -match '^\d{4}-\d{2}-\d{2}$'){
  try {
   $draw=Invoke-RestMethod ('http://127.0.0.1:3101/api/lottery/draws/'+$first) -TimeoutSec 30
   if([string]$draw.date -ne $first){throw 'Historical draw date mismatch'}
   Write-Host ("Historical lookup passed: "+$first) -ForegroundColor Green
  } catch {Write-Warning ("Earliest saved date could not be verified: "+$first+". Website health passed; database was not modified. Send this warning for a separate data check.")}
 }
 & $pm2 save
 if($LASTEXITCODE -ne 0){throw 'PM2 save failed'}
 Write-Host "SUCCESS: all cumulative fixes updated. APIpay schema ready; package prices, accounts and .env retained. Backup: $backup" -ForegroundColor Green
} catch {
 $message=$_.Exception.Message
 if($copied){
  & $pm2 stop ketquaxsmb | Out-Null
  foreach($entry in $manifest){
   $target=Join-Path $ProjectRoot $entry.path
   if($exists[$entry.path]){Copy-Item -LiteralPath (Join-Path $backup $entry.path) -Destination $target -Force}
   elseif(Test-Path -LiteralPath $target -PathType Leaf){Remove-Item -LiteralPath $target -Force}
  }
 }
 if($moved){
  $liveBuild=Join-Path $frontend 'build'
  if(Test-Path -LiteralPath $liveBuild){Move-Item -LiteralPath $liveBuild -Destination (Join-Path $backup 'failed-build')}
  Move-Item -LiteralPath (Join-Path $backup 'build') -Destination $liveBuild
 }
 if($stopped){& $pm2 restart ketquaxsmb | Out-Null}
 throw "Cumulative patch failed; source/build rollback attempted; additive APIpay schema may remain. Backup: $backup. Error: $message"
}
