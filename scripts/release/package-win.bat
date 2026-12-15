@echo off
setlocal
for %%I in ("%~dp0..\..") do set "REPO_ROOT=%%~fI"
if "%~1"=="" (
  node "%REPO_ROOT%\scripts\release\_runner.mjs" --os=win
) else (
  node "%REPO_ROOT%\scripts\release\_runner.mjs" --os=win --signing-env="%~1"
)
exit /b %errorlevel%
