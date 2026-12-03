@echo off
setlocal DisableDelayedExpansion
set "HERDR_APP_HOME=%USERPROFILE%\.config\herdr-ru-en"
set "PATH=%~dp0herdr-core;%~dp0herdr-app;%PATH%"
start "" /normal /d "%USERPROFILE%" "%~dp0herdr-app\herdr-app.exe"
