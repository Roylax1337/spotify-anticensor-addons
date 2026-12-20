@echo off
title AntiCensor Add-ons
setlocal DisableDelayedExpansion
set "TMPDIR="
set "EXPECTED_SHA256=FDBF0545DBACC3EF5E7EF134A7393B4EF35BBD772410E71B0C3225D9F75BD39E"
set "PS1=%~dp0tools\install.ps1"
if exist "%PS1%" goto verify
set "URL=https://raw.githubusercontent.com/Roylax1337/spotify-anticensor-addons/7d9b2c26da89e1ecfd913b3e502ce53b585508d3/tools/install.ps1"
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
if errorlevel 1 goto fail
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
