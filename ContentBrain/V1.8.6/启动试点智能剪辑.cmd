@echo off
setlocal
cd /d "%~dp0"
node -e "fetch('http://127.0.0.1:18086/api/brain-index').then(r=>r.json()).then(d=>process.exit(Object.values(d).some(x=>x.clips)?0:1)).catch(()=>process.exit(1))"
if errorlevel 1 (
  echo Start the media pilot on port 18086 first.
  pause
  exit /b 1
)
node -e "fetch('http://127.0.0.1:4173/api/local-edit?catalog').then(r=>r.json()).then(d=>process.exit(d.pilot?0:2)).catch(()=>process.exit(1))"
if errorlevel 2 (
  echo Port 4173 is in standalone mode. Close the idle standalone service before starting the pilot.
  pause
  exit /b 1
)
set "YOUMI_BROW_PILOT=1"
chcp 65001 >nul
call "启动内容大脑智能剪辑.cmd"
