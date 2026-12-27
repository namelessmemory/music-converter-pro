@echo off
set PORT=17890
if exist "%~dp0port.txt" set /p PORT=<"%~dp0port.txt"
cd /d "%~dp0"
start "MusicConverter" /min "%~dp0node\node.exe" "%~dp0server.js"
timeout /t 2 >nul
start "" "http://127.0.0.1:%PORT%"
