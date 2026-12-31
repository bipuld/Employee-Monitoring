@echo off
rem Installs everything the system needs into this folder. Run it once, and again after an update.
setlocal
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul || (echo Node.js is missing. Install it with:  winget install OpenJS.NodeJS.LTS & goto bad)
if not exist backend\venv\Scripts\python.exe (
  echo [1/5] Making the Python environment
  py -3.13 -m venv backend\venv 2>nul || python -m venv backend\venv || (echo Python 3.13 is missing. Install it with:  winget install Python.Python.3.13 & goto bad)
)
echo [2/5] Backend packages
backend\venv\Scripts\python.exe -m pip install -q -r backend\requirements.txt || goto bad
echo [3/5] Settings and database
backend\venv\Scripts\python.exe backend\make_env.py || goto bad
backend\venv\Scripts\python.exe backend\manage.py migrate -v 0 || goto bad
echo [4/5] Web portal
pushd portal
call npm install --no-fund --no-audit || (popd & goto bad)
call npm run build || (popd & goto bad)
popd
echo [5/5] Phone app
pushd mobile
call npm install --no-fund --no-audit || (popd & goto bad)
popd
echo.
echo Ready. Start everything with start.bat
if not "%~1"=="quiet" pause
exit /b 0
:bad
echo.
echo Setup stopped. The reason is above.
if not "%~1"=="quiet" pause
exit /b 1
