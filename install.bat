@echo off
chcp 65001 >nul
title AntiCensor Add-ons
setlocal
set "TMPDIR="
set "EXPECTED_SHA256=6D762800BF356B29544AB348D49DF8279BD21CF64F2E4CF71261367AC787EA66"
set "PS1=%~dp0tools\install.ps1"
if exist "%PS1%" goto verify
set "URL=https://raw.githubusercontent.com/Roylax1337/spotify-anticensor-addons/main/tools/install.ps1"
set "AC_INSTALL_DIR=%TEMP%\ac-install-%RANDOM%-%RANDOM%"
set "PS1=%AC_INSTALL_DIR%\install.ps1"
mkdir "%AC_INSTALL_DIR%" >nul 2>&1
if errorlevel 1 goto fail
set "TMPDIR=%AC_INSTALL_DIR%"
echo Скачиваю установщик...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-WebRequest -UseBasicParsing $env:URL -OutFile $env:PS1; Unblock-File $env:PS1 } catch { Write-Host ('Не удалось скачать: ' + $_.Exception.Message) -ForegroundColor Red; exit 1 }"
if errorlevel 1 goto fail
if not exist "%PS1%" goto fail
:verify
powershell -NoProfile -ExecutionPolicy Bypass -Command "$h=(Get-FileHash -LiteralPath $env:PS1 -Algorithm SHA256).Hash; if ($h -ne '%EXPECTED_SHA256%') { Write-Host 'SHA-256 install.ps1 не совпадает.' -ForegroundColor Red; exit 1 }"
if errorlevel 1 goto fail
:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
set "INSTALL_EXIT=%ERRORLEVEL%"
if defined TMPDIR rmdir "%TMPDIR%" >nul 2>&1
exit /b %INSTALL_EXIT%
:fail
echo.
echo Не удалось скачать install.ps1. Проверьте интернет и запустите заново.
if defined TMPDIR rmdir "%TMPDIR%" >nul 2>&1
pause
exit /b 1
