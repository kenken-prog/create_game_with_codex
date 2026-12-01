@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1

where node.exe >nul 2>&1
if errorlevel 1 goto :node_required
node -e "if (Number(process.versions.node.split('.')[0]) !== 24) process.exit(1)"
if errorlevel 1 goto :node_required

if not exist node_modules\.bin\vite.cmd (
  where npm.cmd >nul 2>&1
  if errorlevel 1 goto :node_required
  call npm.cmd ci --include=dev
  if errorlevel 1 goto :failed
)
if not exist dist\index.html (
  call npm.cmd run build
  if errorlevel 1 goto :failed
)

if not defined SANDBOX_PORT set "SANDBOX_PORT=3000"
node -e "const p=Number(process.env.SANDBOX_PORT); if (!Number.isInteger(p) || p<1 || p>65535) { console.error('SANDBOX_PORT must be from 1 to 65535.'); process.exit(1); }"
if errorlevel 1 goto :failed
powershell.exe -NoLogo -NoProfile -Command "$ErrorActionPreference='Stop'; $url='http://127.0.0.1:'+$env:SANDBOX_PORT+'/'; $p=Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList @('server/main.ts','--production') -NoNewWindow -PassThru; try { $ready=$false; for($i=0; $i -lt 80; $i++) { if($p.HasExited) { exit 1 }; try { $health=Invoke-RestMethod ($url+'api/health') -TimeoutSec 1; if($health.ok -and $health.pid -eq $p.Id) { $ready=$true; break } } catch { Start-Sleep -Milliseconds 250 } }; if(-not $ready) { throw 'Sandbox server did not become ready. Check the server log above.' }; Start-Process $url; Write-Host 'Browser launch requested.'; $p.WaitForExit(); if($p.ExitCode -ne 0) { exit 1 } } finally { if(-not $p.HasExited) { Stop-Process -Id $p.Id } }"
if errorlevel 1 goto :failed
popd
exit /b 0

:node_required
echo Install Node.js 24 LTS with npm from https://nodejs.org/ and run start.bat again.
goto :failed

:failed
echo Sandbox could not start. Check the message above.
pause
popd
exit /b 1
