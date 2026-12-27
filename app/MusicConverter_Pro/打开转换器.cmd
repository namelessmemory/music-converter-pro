@echo off
set PORT=17890
if exist "%~dp0port.txt" set /p PORT=<"%~dp0port.txt"
start "" /b powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath '%~dp0node\node.exe' -ArgumentList '%~dp0server.js' -WindowStyle Hidden; Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:%PORT%'"
exit /b
