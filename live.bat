@echo off
rem Opens a window for commands on the LIVE server's database (Neon).
rem   live.bat                    opens the window
rem   live.bat query "SELECT 1"   runs one command from any terminal
setlocal
if not "%~1"=="" (
  "%~dp0backend\venv\Scripts\python.exe" "%~dp0backend\live.py" %*
  exit /b
)
title LIVE database - Staff Management System
cd /d "%~dp0backend"
if not exist venv\Scripts\python.exe (
  echo Python is not set up in backend\venv. See README.md.
  pause
  exit /b 1
)
set "PATH=%~dp0;%CD%\venv\Scripts;%PATH%"
if not exist .env.live goto setup
goto connect
:setup
python live.py setup || (pause & exit /b 1)
:connect
echo Connecting. A sleeping database needs a few seconds.
python live.py query "SELECT current_database() AS connected_to, now() AS time" && goto ready
echo.
echo No connection. Check the internet, or the link from Neon.
choice /c YN /m "Type a new link"
if errorlevel 2 exit /b 1
goto setup
:ready
echo.
echo   live shell                 Python with all models
echo   live query                 type SQL, reading only. exit leaves it
echo   live query "SELECT ..."    one question
echo   live query --write "..."   change data
echo   live showmigrations        which tables are ready
echo   live createsuperuser       new administrator
echo   live changepassword NAME   new password
echo   live flush                 DELETES all live data
echo   live setup                 another database
echo.
echo Everything typed with "live" works on the real data. Close the window when you are done.
echo.
prompt LIVE$G$S
cmd /k
