@echo off
powershell.exe -NoProfile -WindowStyle Hidden -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*MusicConverter_Pro*server.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
exit /b
