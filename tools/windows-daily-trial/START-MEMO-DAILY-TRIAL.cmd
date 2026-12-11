@echo off
setlocal
cd /d "%~dp0"
py -3 --version >nul 2>&1
if errorlevel 1 goto python
py -3 launch-trial.py %*
goto done
:python
python launch-trial.py %*
:done
if errorlevel 1 pause
