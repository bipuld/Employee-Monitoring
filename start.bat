@echo off
rem Starts the server and the phone app, and opens them in the browser.
rem   start.bat         only this computer
rem   start.bat wifi    phones on the same Wi-Fi can use the server too
setlocal
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%PATH%"
if not exist backend\venv\Scripts\python.exe goto first
if not exist backend\.env goto first
if not exist portal\dist\index.html goto first
if not exist mobile\node_modules goto first
goto run
:first
call "%~dp0setup.bat" quiet || (pause & exit /b 1)
:run
set "ADDRESS=127.0.0.1:8000"
if /i "%~1"=="wifi" set "ADDRESS=0.0.0.0:8000"
backend\venv\Scripts\python.exe backend\manage.py migrate -v 0
start "Staff Management System - server" /d "%~dp0backend" cmd /k venv\Scripts\python.exe manage.py runserver %ADDRESS%
start "Staff Management System - phone app" /d "%~dp0mobile" cmd /k npx expo start --web --port 8081
echo Starting. This takes about half a minute.
for /l %%i in (1,1,60) do (
  curl -s -o nul http://127.0.0.1:8000/healthz && goto up
  ping -n 2 127.0.0.1 >nul
)
echo The server does not answer. Look in its window for the reason.
pause
exit /b 1
:up
if /i not "%~2"=="quiet" start "" http://localhost:8000/
echo.
echo   Portal         http://localhost:8000
echo   Control panel  http://localhost:8000/admin/
echo   Phone app      http://localhost:8081
echo.
echo To stop, close the two black windows.
ping -n 9 127.0.0.1 >nul
