[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'Medium')]
param(
    # Also delete backups created by this project. This is irreversible.
    [switch]$DeleteBackups
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Write-Step([string]$Message) {
    Write-Host "== $Message" -ForegroundColor Cyan
}

function Write-Warn([string]$Message) {
    Write-Host "!! $Message" -ForegroundColor Yellow
}

if (-not $env:LOCALAPPDATA -or -not $env:APPDATA) {
    throw 'Не удалось определить каталоги профиля Windows. Запустите скрипт из обычного сеанса пользователя.'
}

# Do not edit Spicetify files while Spotify is running.
if (Get-Process -Name Spotify -ErrorAction SilentlyContinue) {
    throw 'Сначала полностью закройте Spotify, включая окно в системном трее, и запустите скрипт снова.'
}

Write-Step 'Ищу конфигурацию Spicetify…'

$spicetifyExe = $null
$spicetifyCommand = Get-Command spicetify -CommandType Application -ErrorAction SilentlyContinue |
    Select-Object -First 1

if ($spicetifyCommand) {
    $spicetifyExe = $spicetifyCommand.Source
    if (-not $spicetifyExe) {
        $spicetifyExe = $spicetifyCommand.Path
    }
}

$localSpicetify = Join-Path $env:LOCALAPPDATA 'spicetify\spicetify.exe'
if (-not $spicetifyExe -and (Test-Path -LiteralPath $localSpicetify -PathType Leaf)) {
    $spicetifyExe = $localSpicetify
}

$iniPath = $null

# Prefer the exact configuration path reported by the installed Spicetify CLI.
if ($spicetifyExe) {
    try {
        $cliOutput = @(& $spicetifyExe -c 2>$null)
        if ($LASTEXITCODE -eq 0) {
            $reportedPath = $cliOutput |
                Where-Object { $_ -and $_.Trim() -match '(?i)config-xpui\.ini$' } |
                Select-Object -Last 1

            if ($reportedPath) {
                $reportedPath = $reportedPath.Trim().Trim('"')
                if (Test-Path -LiteralPath $reportedPath -PathType Leaf) {
                    $iniPath = (Resolve-Path -LiteralPath $reportedPath).Path
                }
            }
        }
    }
    catch {
        Write-Warn "Spicetify не смог сообщить путь к конфигурации: $($_.Exception.Message)"
    }
}

# Fall back to the documented environment variable and standard user locations.
if (-not $iniPath) {
    $candidates = @()

    if ($env:SPICETIFY_CONFIG) {
        if (Test-Path -LiteralPath $env:SPICETIFY_CONFIG -PathType Leaf) {
            $candidates += $env:SPICETIFY_CONFIG
        }
        elseif (Test-Path -LiteralPath $env:SPICETIFY_CONFIG -PathType Container) {
            $candidates += (Join-Path $env:SPICETIFY_CONFIG 'config-xpui.ini')
        }
    }

    $candidates += (Join-Path $env:APPDATA 'spicetify\config-xpui.ini')
    $candidates += (Join-Path $env:LOCALAPPDATA 'spicetify\config-xpui.ini')

    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            $iniPath = (Resolve-Path -LiteralPath $candidate).Path
            break
        }
    }
}

$configDir = $null
$extensionsDir = $null
$configBackup = $null
$needsApply = $false

if ($iniPath) {
    $configDir = Split-Path -Parent $iniPath
    $extensionsDir = Join-Path $configDir 'Extensions'
    Write-Host "Конфигурация: $iniPath"

    $originalLines = [IO.File]::ReadAllLines($iniPath)
    $newLines = New-Object 'System.Collections.Generic.List[string]'
    $inAdditionalOptions = $false
    $configChanged = $false

    foreach ($line in $originalLines) {
        if ($line -match '^\s*\[([^\]]+)\]\s*$') {
            $inAdditionalOptions = ($Matches[1] -ieq 'AdditionalOptions')
        }

        if ($inAdditionalOptions) {
            $match = [regex]::Match(
                $line,
                '^(?<prefix>\s*extensions\s*=\s*)(?<value>.*)$',
                [Text.RegularExpressions.RegexOptions]::IgnoreCase
            )

            if ($match.Success) {
                $remaining = New-Object 'System.Collections.Generic.List[string]'

                foreach ($entry in $match.Groups['value'].Value.Split('|')) {
                    $name = $entry.Trim()
                    if ($name -and $name -notmatch '^(?i)AntiCensor(?:Badges|Volume)?\.js$') {
                        $remaining.Add($name)
                    }
                }

                $replacement = $match.Groups['prefix'].Value + ($remaining.ToArray() -join '|')
                if ($replacement -cne $line) {
                    $configChanged = $true
                }

                $newLines.Add($replacement)
                continue
            }
        }

        $newLines.Add($line)
    }

    if ($configChanged) {
        $configBackup = "$iniPath.before-anticensor-uninstall-$(Get-Date -Format 'yyyyMMdd-HHmmss-fff')"

        if ($PSCmdlet.ShouldProcess($iniPath, 'Сохранить резервную копию и убрать только расширения AntiCensor из конфига')) {
            Copy-Item -LiteralPath $iniPath -Destination $configBackup -ErrorAction Stop

            $tempConfig = "$iniPath.anticensor-uninstall-$([Guid]::NewGuid().ToString('N')).tmp"
            try {
                [IO.File]::WriteAllLines(
                    $tempConfig,
                    $newLines.ToArray(),
                    [Text.UTF8Encoding]::new($false)
                )
                [IO.File]::Replace($tempConfig, $iniPath, $null)
            }
            finally {
                if (Test-Path -LiteralPath $tempConfig) {
                    Remove-Item -LiteralPath $tempConfig -Force -ErrorAction SilentlyContinue
                }
            }

            $needsApply = $true
            Write-Host "Конфиг очищен. Резервная копия: $configBackup" -ForegroundColor Green
        }
    }
    else {
        Write-Host 'Записи AntiCensor в конфигурации не найдены.'
    }
}
else {
    Write-Warn 'Конфигурация Spicetify не найдена. Spotify и Spicetify не изменяются; будет выполнена очистка только файлов AntiCensor Sync и ярлыка автозагрузки.'
}

# Remove only the three extension filenames owned by this project.
if ($extensionsDir -and (Test-Path -LiteralPath $extensionsDir -PathType Container)) {
    foreach ($name in @('AntiCensor.js', 'AntiCensorBadges.js', 'AntiCensorVolume.js')) {
        $path = Join-Path $extensionsDir $name

        if (Test-Path -LiteralPath $path -PathType Leaf) {
            if ($PSCmdlet.ShouldProcess($path, 'Удалить расширение AntiCensor')) {
                try {
                    Remove-Item -LiteralPath $path -Force -ErrorAction Stop
                    $needsApply = $true
                    Write-Host "Удалено: $path" -ForegroundColor Green
                }
                catch {
                    Write-Warn "Не удалось удалить $path : $($_.Exception.Message)"
                }
            }
        }
    }
}

# Stop only the AntiCensorSync process launched from this project's exact install path.
$syncRoot = Join-Path $env:LOCALAPPDATA 'AntiCensorSync'
$syncExe = Join-Path $syncRoot 'AntiCensorSync.exe'

foreach ($process in @(Get-Process -Name AntiCensorSync -ErrorAction SilentlyContinue)) {
    $processPath = $null
    try {
        $processPath = $process.Path
    }
    catch {
        $processPath = $null
    }

    if ($processPath -and
        [string]::Equals(
            [IO.Path]::GetFullPath($processPath),
            [IO.Path]::GetFullPath($syncExe),
            [StringComparison]::OrdinalIgnoreCase
        )) {
        if ($PSCmdlet.ShouldProcess("AntiCensorSync PID $($process.Id)", 'Завершить процесс AntiCensor Sync')) {
            try {
                Stop-Process -Id $process.Id -Force -ErrorAction Stop
                Write-Host "Остановлен AntiCensorSync (PID $($process.Id))."
            }
            catch {
                Write-Warn "Не удалось остановить AntiCensorSync PID $($process.Id): $($_.Exception.Message)"
            }
        }
    }
    elseif (-not $processPath) {
        Write-Warn "Не удалось проверить путь процесса AntiCensorSync PID $($process.Id); одноимённый процесс оставлен без изменений."
    }
}

# Remove the exact startup shortcut created by this installer.
$startupDir = [Environment]::GetFolderPath('Startup')
if ($startupDir) {
    $startupLink = Join-Path $startupDir 'AntiCensor Sync.lnk'
    if (Test-Path -LiteralPath $startupLink -PathType Leaf) {
        if ($PSCmdlet.ShouldProcess($startupLink, 'Удалить ярлык AntiCensor Sync из автозагрузки')) {
            try {
                Remove-Item -LiteralPath $startupLink -Force -ErrorAction Stop
                Write-Host 'Ярлык AntiCensor Sync удалён.'
            }
            catch {
                Write-Warn "Не удалось удалить ярлык: $($_.Exception.Message)"
            }
        }
    }
}

# This directory is created by the installer and contains only the sync module,
# its pairing token and the replacement-audio cache.
if (Test-Path -LiteralPath $syncRoot -PathType Container) {
    $syncItem = Get-Item -LiteralPath $syncRoot -Force

    if (($syncItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        Write-Warn "Каталог $syncRoot является ссылкой. Для безопасности он не удалён."
    }
    elseif ($PSCmdlet.ShouldProcess($syncRoot, 'Удалить модуль, токен связи и кэш AntiCensor Sync')) {
        try {
            Remove-Item -LiteralPath $syncRoot -Recurse -Force -ErrorAction Stop
            Write-Host 'AntiCensor Sync и его кэш удалены.' -ForegroundColor Green
        }
        catch {
            Write-Warn "Не удалось полностью удалить $syncRoot : $($_.Exception.Message)"
        }
    }
}

# Remove only temporary downloads whose names match this installer's GUID pattern.
if ($env:TEMP -and (Test-Path -LiteralPath $env:TEMP -PathType Container)) {
    $tempFiles = Get-ChildItem -LiteralPath $env:TEMP -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^AntiCensor(?:Sync)?-[0-9a-fA-F]{32}\.(?:js|exe)$' }

    foreach ($file in $tempFiles) {
        if ($PSCmdlet.ShouldProcess($file.FullName, 'Удалить временный файл AntiCensor')) {
            try {
                Remove-Item -LiteralPath $file.FullName -Force -ErrorAction Stop
            }
            catch {
                Write-Warn "Не удалось удалить временный файл $($file.Name): $($_.Exception.Message)"
            }
        }
    }
}

# Optional destructive cleanup of backups. Backups are retained by default.
if ($DeleteBackups) {
    $backupRoot = Join-Path $env:LOCALAPPDATA 'AntiCensor'

    if (Test-Path -LiteralPath $backupRoot -PathType Container) {
        $backupItem = Get-Item -LiteralPath $backupRoot -Force

        if (($backupItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            Write-Warn "Каталог резервных копий $backupRoot является ссылкой и не удалён."
        }
        elseif ($PSCmdlet.ShouldProcess($backupRoot, 'БЕЗВОЗВРАТНО удалить резервные копии Spotify Store AntiCensor')) {
            try {
                Remove-Item -LiteralPath $backupRoot -Recurse -Force -ErrorAction Stop
                Write-Host 'Резервные копии AntiCensor удалены.'
            }
            catch {
                Write-Warn "Не удалось удалить резервные копии: $($_.Exception.Message)"
            }
        }
    }

    if ($configDir -and (Test-Path -LiteralPath $configDir -PathType Container)) {
        $oldConfigBackups = Get-ChildItem -LiteralPath $configDir -File -ErrorAction SilentlyContinue |
            Where-Object {
                $_.Name -like 'config-xpui.ini.bak-installer*' -or
                $_.Name -like 'config-xpui.ini.before-anticensor-uninstall-*'
            }

        foreach ($file in $oldConfigBackups) {
            if ($configBackup -and
                [string]::Equals($file.FullName, $configBackup, [StringComparison]::OrdinalIgnoreCase)) {
                continue
            }

            if ($PSCmdlet.ShouldProcess($file.FullName, 'Удалить резервную копию конфига AntiCensor')) {
                try {
                    Remove-Item -LiteralPath $file.FullName -Force -ErrorAction Stop
                }
                catch {
                    Write-Warn "Не удалось удалить резервную копию $($file.Name): $($_.Exception.Message)"
                }
            }
        }

        if ($extensionsDir -and (Test-Path -LiteralPath $extensionsDir -PathType Container)) {
            $extensionBackups = Get-ChildItem -LiteralPath $extensionsDir -File -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -match '^AntiCensor(?:Badges|Volume)?\.js\.bak-' }

            foreach ($file in $extensionBackups) {
                if ($PSCmdlet.ShouldProcess($file.FullName, 'Удалить резервную копию расширения AntiCensor')) {
                    try {
                        Remove-Item -LiteralPath $file.FullName -Force -ErrorAction Stop
                    }
                    catch {
                        Write-Warn "Не удалось удалить резервную копию $($file.Name): $($_.Exception.Message)"
                    }
                }
            }
        }
    }
}
else {
    $backupRoot = Join-Path $env:LOCALAPPDATA 'AntiCensor'
    if (Test-Path -LiteralPath $backupRoot -PathType Container) {
        Write-Host "Резервные копии сохранены: $backupRoot"
        Write-Host 'Для их удаления запустите скрипт с параметром -DeleteBackups.'
    }
}

# Apply the edited extension list without touching Marketplace or other extensions.
if ($needsApply) {
    if ($spicetifyExe) {
        if ($PSCmdlet.ShouldProcess($spicetifyExe, 'Выполнить spicetify apply')) {
            Write-Step 'Применяю оставшиеся расширения Spicetify…'
            & $spicetifyExe --bypass-admin --no-restart apply

            if ($LASTEXITCODE -ne 0) {
                Write-Warn "spicetify apply завершился с кодом $LASTEXITCODE. Конфиг и резервная копия сохранены; после проверки запустите вручную: spicetify apply"
            }
            else {
                Write-Host 'Spicetify успешно применил конфигурацию.' -ForegroundColor Green
            }
        }
    }
    else {
        Write-Warn 'CLI Spicetify не найден. Файлы AntiCensor удалены и конфиг обновлён; после проверки установите CLI или выполните spicetify apply вручную.'
    }
}

Write-Host ''
Write-Host 'Готово. Spotify, Spicetify, Marketplace и остальные расширения не удалялись.' -ForegroundColor Green
if (-not $DeleteBackups) {
    Write-Host 'Резервные копии сохранены. Для их удаления используйте параметр -DeleteBackups.'
}
