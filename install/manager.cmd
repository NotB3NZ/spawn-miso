@echo off
setlocal
set "MISO_MANAGED=1"
set "MISO_ACTION="
call "%~dp0..\current\spawn-miso.cmd" %*
set "MISO_RESULT=%errorlevel%"
if "%MISO_RESULT%"=="70" set "MISO_ACTION=Update"
if "%MISO_RESULT%"=="71" set "MISO_ACTION=Uninstall"
if "%MISO_RESULT%"=="72" set "MISO_ACTION=Purge"
if not defined MISO_ACTION exit /b %MISO_RESULT%
rem The CLI has exited. Keep the whole block in memory while removing this file.
(
  "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -File "%~dp0..\manager.ps1" -Action %MISO_ACTION% -Confirmed
  exit /b
)
