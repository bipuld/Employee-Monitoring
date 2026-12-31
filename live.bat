@echo off
rem Opens a window for the LIVE system: the database on Neon and the server on Render.
rem   live.bat                    opens the window and asks for the link of the database
rem   live.bat query "SELECT 1"   runs one command from any terminal
setlocal
if not "%~1"=="" (
  "%~dp0backend\venv\Scripts\python.exe" "%~dp0backend\live.py" %*
  exit /b
)
title LIVE - Staff Management System
cd /d "%~dp0backend"
if not exist venv\Scripts\python.exe (
  echo Python is not set up in backend\venv. See README.md.
  pause
  exit /b 1
)
set "PATH=%~dp0;%CD%\venv\Scripts;%PATH%"
echo.
echo   Staff Management System - LIVE
echo   ------------------------------
echo.
python live.py setup || (pause & exit /b 1)
findstr /b "RENDER_API_KEY=" .env.live >nul || (echo. & python live.py key)
echo.
echo   DATABASE
echo   live shell                 Python with all models
echo   live query                 type SQL, reading only. exit leaves it
echo   live query "SELECT ..."    one question
echo   live query --write "..."   change data
echo   live changepassword NAME   new password
echo   live createsuperuser       new administrator
echo   live showmigrations        which tables are ready
echo   live flush                 DELETES all live data
echo.
echo   SERVER
echo   live status                is it up, and what runs there
echo   live logs                  the last 100 lines
echo   live logs -f               keep watching, Ctrl+C stops
echo   live logs error            only lines with this word
echo   live deploys               the last deploys
echo   live restart               restart the server
echo   live deploy                deploy the newest code
echo   live key                   save another key of Render
echo.
echo Everything typed with "live" works on the real system. Close the window when you are done.
echo.
prompt LIVE$G$S
cmd /k
