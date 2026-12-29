@echo off
setlocal
set "VCIRCLE_ROOT=%~dp0"
set "VCIRCLE_MODE=preview"
if "%~1"=="" set "VCIRCLE_MODE=stop"
if /i "%~1"=="--dry-run" goto run
if not "%~1"=="" (
  echo Usage: stop.cmd [--dry-run]
  exit /b 2
)

:run
rem Use the loopback listener to find the service, then check the venv and Flask reloader chain.
powershell.exe -NoLogo -NoProfile -NonInteractive -Command ^
  "$ErrorActionPreference='Stop';" ^
  "$port=5187; $venv=Join-Path $env:VCIRCLE_ROOT '.venv\Scripts\python.exe';" ^
  "function Find-Listener { Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -eq $port -and $_.LocalAddress -eq '127.0.0.1' } };" ^
  "$listener=@(Find-Listener);" ^
  "if(!$listener.Count){ Write-Host 'VCircle is already stopped.'; exit 0 };" ^
  "if($listener.Count -ne 1){ throw 'Ambiguous listener. No processes stopped.' };" ^
  "$scriptPath=[regex]::Escape($env:VCIRCLE_ROOT);" ^
  "$app='^\s*\x22?(?:'+$scriptPath+'|(?:\.\\)?)\.venv\\Scripts\\python\.exe\x22?\s+(?:(?:-B|-X\s+utf8)\s+)*\x22?(?:'+$scriptPath+'|(?:\.\\)?)app\.py\x22?(?:\s+(?:--no-browser|--port(?:=|\s+)5187))*\s*$';" ^
  "$procs=@{}; Get-CimInstance Win32_Process -Filter 'Name = ''python.exe''' | Where-Object { $_.CommandLine -match $app } | ForEach-Object { $procs[$_.ProcessId]=$_ };" ^
  "$root=$procs[$listener[0].OwningProcess];" ^
  "if(!$root){ throw 'Port 5187 is not this VCircle service. No processes stopped.' };" ^
  "while(($parent=$procs[$root.ParentProcessId]) -and $parent.CreationDate -le $root.CreationDate){ $root=$parent };" ^
  "if($root.ExecutablePath -ne $venv){ throw 'Project path mismatch. No processes stopped.' };" ^
  "$targets=@($root);" ^
  "for($i=0;$i -lt $targets.Count;$i++){ $p=$targets[$i]; $targets+=@($procs.Values | Where-Object { $_.ParentProcessId -eq $p.ProcessId -and $_.CreationDate -ge $p.CreationDate }) };" ^
  "Write-Host 'VCircle 127.0.0.1:5187 - PID' ($targets.ProcessId -join ', ');" ^
  "if($env:VCIRCLE_MODE -ne 'stop'){ Write-Host 'Preview only. No processes stopped.'; exit 0 };" ^
  "foreach($p in $targets){" ^
  "  $live=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$p.ProcessId);" ^
  "  if($live -and $live.CreationDate -eq $p.CreationDate -and $live.CommandLine -eq $p.CommandLine){ Stop-Process -Id $p.ProcessId -Force }" ^
  "};" ^
  "Start-Sleep -Milliseconds 500; if(Find-Listener){ throw 'Port 5187 is still in use.' };" ^
  "Write-Host 'VCircle stopped.'"
if errorlevel 1 (
  echo Could not stop VCircle. Please check the message above.
  if "%~1"=="" pause
  exit /b 1
)
exit /b 0
