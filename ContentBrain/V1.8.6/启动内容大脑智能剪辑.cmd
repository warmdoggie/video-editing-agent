@echo off
cd /d "%~dp0"
set "HOST=127.0.0.1"
set "PORT=4173"
set "FFMPEG_PATH=ffmpeg"
node -e "fetch('http://127.0.0.1:4173/api/local-edit').then(r=>r.json()).then(d=>process.exit(Array.isArray(d.jobs)?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 (
  start "" "http://127.0.0.1:4173/#module=local-edit"
  exit /b 0
)
start "" /b node -e "setTimeout(()=>require('node:child_process').execFile('explorer.exe',['http://127.0.0.1:4173/#module=local-edit']),1800)"
node server.js
if errorlevel 1 pause
