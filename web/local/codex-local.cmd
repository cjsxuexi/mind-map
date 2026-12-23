@echo off
setlocal
cd /d "%~dp0"
set "CODEX_HOME=%~dp0.run\codex-home"
call codex.cmd %*
exit /b %errorlevel%
