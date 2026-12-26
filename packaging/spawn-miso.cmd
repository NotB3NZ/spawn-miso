@echo off
setlocal
"%~dp0resources\cli-runtime\node.exe" "%~dp0resources\app\bin\spawn-miso.cjs" %*
exit /b %errorlevel%
