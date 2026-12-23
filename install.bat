@echo off
title AntiCensor Add-ons
setlocal DisableDelayedExpansion
set "TMPDIR="
set "EXPECTED_SHA256=86073692AEE078EE3017C0BD301402E4720EC811C630DFE81A2D2B706F803D85"
set "PS1=%~dp0tools\install.ps1"
if exist "%PS1%" goto verify
:download
set "URL=https://raw.githubusercontent.com/Roylax1337/spotify-anticensor-addons/6f0ab7cc68e414c20c5928b9456ecbc978079ed0/tools/install.ps1"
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
