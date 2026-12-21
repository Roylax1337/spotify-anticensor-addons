@echo off
title AntiCensor Add-ons
setlocal DisableDelayedExpansion
set "TMPDIR="
set "EXPECTED_SHA256=FAC78E0BE7E655C706CC9D27985DB96A881CBE42DDB46E5B71D90DD2C0576185"
set "PS1=%~dp0tools\install.ps1"
if exist "%PS1%" goto verify
:download
set "URL=https://raw.githubusercontent.com/Roylax1337/spotify-anticensor-addons/a72cfa88738d7e963d68d9f39e589667b500bd8c/tools/install.ps1"
set "AC_INSTALL_DIR=%TEMP%\ac-install-%RANDOM%-%RANDOM%"
set "PS1=%AC_INSTALL_DIR%\install.ps1"
mkdir "%AC_INSTALL_DIR%" >nul 2>&1
if errorlevel 1 goto fail
set "TMPDIR=%AC_INSTALL_DIR%"
echo Downloading AntiCensor installer...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing $env:URL -OutFile $env:PS1 } catch { Write-Host ('Download failed: ' + $_.Exception.Message) -ForegroundColor Red; exit 1 }"
if errorlevel 1 goto fail
if not exist "%PS1%" goto fail
:verify
powershell -NoProfile -ExecutionPolicy Bypass -Command "$h=(Get-FileHash -LiteralPath $env:PS1 -Algorithm SHA256).Hash; if ($h -ne '%EXPECTED_SHA256%') { Write-Host 'SHA-256 mismatch for install.ps1.' -ForegroundColor Red; exit 1 }"
if not errorlevel 1 goto run
if defined TMPDIR goto fail
echo Fetching the matching installer...
goto download
:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
set "INSTALL_EXIT=%ERRORLEVEL%"
if defined TMPDIR rmdir "%TMPDIR%" >nul 2>&1
exit /b %INSTALL_EXIT%
:fail
echo.
echo Failed to download or verify install.ps1.
if defined TMPDIR rmdir "%TMPDIR%" >nul 2>&1
pause
exit /b 1
