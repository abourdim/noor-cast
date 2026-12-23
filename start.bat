@echo off
REM Launch NoorCast locally so camera/mic/BLE work (getUserMedia needs a secure context)
setlocal
cd /d "%~dp0"

REM start.py picks a free port, serves on this PC only and opens the browser.
REM Each Python is test-run first: Windows ships a fake "python" that only
REM opens the Microsoft Store.
py -3 -c "" >nul 2>nul
if not errorlevel 1 (
  py -3 start.py
  goto :eof
)
python -c "" >nul 2>nul
if not errorlevel 1 (
  python start.py
  goto :eof
)
where npx >nul 2>nul
if not errorlevel 1 (
  call npx --yes http-server -a 127.0.0.1 -p 8765 -c-1 -o /index.html
  goto :eof
)

echo.
echo [!] No Python or Node found on PATH.
echo     Install Python from https://python.org (check "Add to PATH") and run this again.
pause
