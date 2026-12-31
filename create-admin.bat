@echo off
rem Makes an administrator: the same as "python manage.py createsuperuser".
cd /d "%~dp0backend"
if not exist .env venv\Scripts\python.exe make_env.py
venv\Scripts\python.exe manage.py migrate -v 0
venv\Scripts\python.exe manage.py createsuperuser
pause
