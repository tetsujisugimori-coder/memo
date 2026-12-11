@echo off
setlocal
cd /d "%~dp0"
echo Close all BO-BZ trial Edge windows before continuing.
pause
call START-MEMO-DAILY-TRIAL.cmd --stop
