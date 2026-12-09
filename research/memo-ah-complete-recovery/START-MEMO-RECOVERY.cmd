@echo off
setlocal
where py.exe >nul 2>nul
if errorlevel 1 goto python_path
py -3 "%~dp0start_windows_recovery.py"
exit /b %errorlevel%
:python_path
python "%~dp0start_windows_recovery.py"
exit /b %errorlevel%
