@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 goto python
py -3 launch-trial.py --protected-origin %*
exit /b %ERRORLEVEL%
:python
python launch-trial.py --protected-origin %*
exit /b %ERRORLEVEL%
