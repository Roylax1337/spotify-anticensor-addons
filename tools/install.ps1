# Установщик AntiCensor Add-ons: Spotify, Spicetify, расширения и индекс.
# Обычно запускается из install.bat, от текущего пользователя.
# Параметры: -MigrateStore -SkipSpotify -SkipSpicetify -NoLaunch -NoApply -NoPause
param(
  [switch]$SkipSpotify,
  [switch]$MigrateStore,
  [switch]$SkipSpicetify,
  [switch]$NoLaunch,
  [switch]$NoStartup,
  [switch]$NoApply,
  [switch]$NoPause,
  [string]$Repo = 'Roylax1337/spotify-anticensor-addons'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$extensionCommit = 'ede020d7f4207208575d68e2209b9dd332dd06c4'
$extensionHash = 'EB7AA5EE00384F0AD1141BACF370B553787F9FF042E624FEBC321110980D8C8F'
$extensionUrl = "https://raw.githubusercontent.com/$Repo/$extensionCommit/extensions/AntiCensor.js"
$spicetifyDir = Join-Path $env:LOCALAPPDATA 'spicetify'
$spicetify = Join-Path $spicetifyDir 'spicetify.exe'
$configDir = if ($env:SPICETIFY_CONFIG) { $env:SPICETIFY_CONFIG } else { Join-Path $env:APPDATA 'spicetify' }
$ini = Join-Path $configDir 'config-xpui.ini'

trap { Write-Host ("!! " + $_.Exception.Message) -ForegroundColor Red; if (-not $NoPause) { Read-Host 'Enter — закрыть' }; exit 1 }

function Say($t) { Write-Host "== $t" -ForegroundColor Cyan }
function Warn($t) { Write-Host "!! $t" -ForegroundColor Yellow }
function Die($t) { Write-Host "!! $t" -ForegroundColor Red; if (-not $NoPause) { Read-Host 'Enter — закрыть' }; exit 1 }

function Get-ConfiguredPath([string]$key) {
  if (-not (Test-Path -LiteralPath $ini -PathType Leaf)) { return }
  foreach ($line in [IO.File]::ReadAllLines($ini)) {
    if ($line -match "^\s*$key\s*=\s*(.+?)\s*$") {
      return [Environment]::ExpandEnvironmentVariables($Matches[1].Trim('"'))
    }
  }
}

function Find-Spotify {
  $configured = Get-ConfiguredPath 'spotify_path'
  if ($configured -and $configured -notmatch '\\WindowsApps\\') {
    $exe = Join-Path $configured 'Spotify.exe'
    if (Test-Path -LiteralPath $exe -PathType Leaf) { return $exe }
  }
  foreach ($p in @(
      (Join-Path $env:APPDATA 'Spotify\Spotify.exe'),
      (Join-Path $env:PROGRAMFILES 'Spotify\Spotify.exe'),
      (Join-Path ${env:ProgramFiles(x86)} 'Spotify\Spotify.exe'))) {
    if ($p -and (Test-Path $p)) { return $p }
  }
  return $null
}

if (-not [Environment]::Is64BitOperatingSystem) { Die 'Нужна 64-битная Windows.' }

Write-Host ''
Say 'AntiCensor Add-ons — установка'
# Получаем готовую сборку. Проверяем её до изменений Spotify и Spicetify.
Say 'Проверяю AntiCensor 2.2.1…'
$bundle = Join-Path $PSScriptRoot '..\extensions\AntiCensor.js'
$download = $null
if (-not (Test-Path -LiteralPath $bundle -PathType Leaf)) {
  $download = Join-Path $env:TEMP ('AntiCensor-' + [Guid]::NewGuid().ToString('N') + '.js')
  $bundle = $download
  Invoke-WebRequest $extensionUrl -OutFile $bundle -UseBasicParsing
}
if ((Get-FileHash -LiteralPath $bundle -Algorithm SHA256).Hash -ne $extensionHash) {
  Die 'Контрольная сумма AntiCensor.js не совпадает. Скачайте актуальный install.bat отдельно.'
}

$syncHash = '11BFDC50B918A68563FACA3936E1648AE37D72C67B181CDFCA1D490B70764934'
$syncRoot = Join-Path $env:LOCALAPPDATA 'AntiCensorSync'
$syncExe = Join-Path $syncRoot 'AntiCensorSync.exe'
$pairFile = Join-Path $syncRoot 'pair.txt'
$syncBundle = Join-Path $PSScriptRoot '..\native\windows\AntiCensorSync.exe'
$syncDownload = $null
$startupLink = $null
if ($env:OS -eq 'Windows_NT') {
  $build = [int](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuildNumber
  if ($build -lt 20348) { Die 'Для сверки по звуку нужна Windows 11 (сборка 20348+). Установка остановлена до изменения Spotify.' }
}
if (-not $NoStartup) {
  $startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'AntiCensor Sync.lnk'
  Say 'AntiCensor Sync будет запускаться при входе в Windows. Отключить можно в «Автозагрузке».'
}
if (-not (Test-Path -LiteralPath $syncBundle -PathType Leaf)) {
  $syncDownload = Join-Path $env:TEMP ('AntiCensorSync-' + [Guid]::NewGuid().ToString('N') + '.exe')
  $syncBundle = $syncDownload
  Invoke-WebRequest "https://raw.githubusercontent.com/$Repo/$extensionCommit/native/windows/AntiCensorSync.exe" -OutFile $syncBundle -UseBasicParsing
}
if ((Get-FileHash -LiteralPath $syncBundle -Algorithm SHA256).Hash -ne $syncHash) {
  Die 'Не совпадает SHA-256 модуля AntiCensor Sync.'
}
$pair = [Guid]::NewGuid().ToString('N')
if (Test-Path -LiteralPath $pairFile) {
  $pair = [IO.File]::ReadAllText($pairFile).Trim()
  if ($pair -cnotmatch '^[0-9a-f]{32}$') { Die 'Повреждён файл связи AntiCensor Sync.' }
}
$pairedJS = [IO.File]::ReadAllText($bundle)
if (-not $pairedJS.Contains('__AC_WINDOWS_PAIR__')) { Die 'Расширение не поддерживает AntiCensor Sync.' }
$pairedJS = $pairedJS.Replace('__AC_WINDOWS_PAIR__', $pair)
function Start-Sync {
  $process = Start-Process -FilePath $syncExe -PassThru
  try {
    [Net.ServicePointManager]::Expect100Continue = $false
    for ($i=0; $i -lt 20; $i++) {
      Start-Sleep -Milliseconds 180
      if ($process.HasExited) { throw "Модуль завершился с кодом $($process.ExitCode)." }
      try {
        $reply = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:43817/v1' -Method Post -ContentType 'text/plain' -TimeoutSec 2 -Headers @{Origin='https://xpui.app.spotify.com'} -Body "$pair 1 1 - - 0 0 0"
        if ($reply.Content -eq 'idle') { return $process }
      } catch { continue }
    }
    throw 'AntiCensor Sync не ответил на локальную проверку.'
  } catch {
    if (-not $process.HasExited) { $process.Kill() }
    throw
  }
}

# Store migration: backup data before removing the current user's package.
function Get-StoreSpotify {
  @(Get-AppxPackage -Name 'SpotifyAB.SpotifyMusic' -ErrorAction Stop)
}

function Stop-SpotifyForMigration {
  $session = (Get-Process -Id $PID).SessionId
  $running = @(Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session })
  foreach ($p in $running) {
    if ($p.MainWindowHandle -ne 0) { [void]$p.CloseMainWindow() }
  }
  if ($running.Count) { Start-Sleep -Seconds 2 }
  Get-Process -Name Spotify -ErrorAction SilentlyContinue |
    Where-Object { $_.SessionId -eq $session } | Stop-Process -Force -ErrorAction Stop
  for ($i = 0; $i -lt 20; $i++) {
    if (-not (Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session })) { return }
    Start-Sleep -Milliseconds 250
  }
  throw 'Spotify не удалось закрыть. Резервное копирование/перенос остановлены.'
}

function Copy-StoreData([string]$source, [string]$destination, [string]$log) {
  if (-not (Test-Path -LiteralPath $source -PathType Container)) { return }
  if ((Get-Item -LiteralPath $source -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "Неожиданная ссылка в корне данных: $source"
  }
  $options = @('/E','/COPY:DAT','/DCOPY:DAT','/XJ','/XJD','/XJF','/R:1','/W:1','/NP',"/UNILOG+:$log")
  & robocopy.exe $source $destination @options | Out-Host
  $code = $LASTEXITCODE
  if ($code -ge 8) { throw "Ошибка резервного копирования Robocopy ($code): $source" }
  # A read-only second pass must find no pending copies, extras or mismatches.
  & robocopy.exe $source $destination @options /L | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "Проверка резервной копии не пройдена: $source" }
}

function Backup-StoreSpotify($package) {
  if ($package.PackageFamilyName -notmatch '^SpotifyAB\.SpotifyMusic_[a-z0-9]+
$spot = Find-Spotify
if ($spot) {
  Say "Spotify уже установлен: $spot"
} elseif ($SkipSpotify) {
  Say 'Пропускаю Spotify (-SkipSpotify)'
} else {
  $setup = Join-Path $env:TEMP ('SpotifySetup-' + [Guid]::NewGuid().ToString('N') + '.exe')
  $setupReady = $false
  Say 'Скачиваю установщик Spotify…'
  try {
    Invoke-WebRequest 'https://download.scdn.co/SpotifySetup.exe' -OutFile $setup -UseBasicParsing
    $signature = Get-AuthenticodeSignature -FilePath $setup
    if ($signature.Status -ne [System.Management.Automation.SignatureStatus]::Valid -or
        $signature.SignerCertificate.Subject -notmatch '(?i)Spotify') {
      throw 'Подпись установщика Spotify недействительна или принадлежит неизвестному издателю.'
    }
    $setupReady = $true
  } catch {
    if (Test-Path $setup) { Remove-Item $setup -Force -ErrorAction SilentlyContinue }
    throw "Не удалось безопасно проверить установщик Spotify. Spotify Store не удалён. $($_.Exception.Message)"
  }
  if ($setupReady) {
    Say 'Ставлю Spotify (тихий режим, это займёт пару минут)…'
    $spotifyInstaller = Start-Process $setup -ArgumentList '/silent' -Wait -PassThru
    if ($spotifyInstaller.ExitCode -ne 0) { throw "Установщик Spotify завершился с кодом $($spotifyInstaller.ExitCode)." }
  }
  $spot = Find-Spotify
  if (-not $spot) {
    Remove-Item $setup -Force -ErrorAction SilentlyContinue
    Die 'Обычный Spotify не установился; версия из Store оставлена без изменений. Установите Spotify с spotify.com и запустите скрипт повторно.'
  }
  Remove-Item $setup -Force -ErrorAction SilentlyContinue
}

# --- первый запуск Spotify, чтобы появились файлы клиента ---
$spotDir = if ($spot) { Split-Path -Parent $spot } else { Join-Path $env:APPDATA 'Spotify' }
$apps = Join-Path $spotDir 'Apps'
$prefs = Get-ConfiguredPath 'prefs_path'
if ($storeBackup -or -not $prefs -or $prefs -match '(?i)\\(?:WindowsApps|Packages\\SpotifyAB\.SpotifyMusic_[^\\]+)\\' -or -not (Test-Path -LiteralPath $prefs -PathType Leaf)) {
  $prefs = Join-Path $env:APPDATA 'Spotify\prefs'
}
function Test-ClientReady {
  return (Test-Path -LiteralPath $apps -PathType Container) -and (Test-Path -LiteralPath $prefs -PathType Leaf)
}
if ($spot -and -not (Test-ClientReady)) {
  Say 'Ожидаю файлы клиента. Если Spotify попросит, войдите в аккаунт.'
  if (-not (Get-Process Spotify -ErrorAction SilentlyContinue)) { Start-Process $spot }
  for ($i = 0; $i -lt 60 -and -not (Test-ClientReady); $i++) { Start-Sleep -Seconds 2 }
  if (-not (Test-ClientReady)) { Die 'Не найдены Apps или prefs. Откройте Spotify, войдите и повторите установку.' }
}

if ($storeBackup) {
  try {
    Stop-SpotifyForMigration
    Restore-StorePreferences $storeBackup $prefs
  } catch { Warn "Настройки не перенесены автоматически: $($_.Exception.Message). Резервная копия: $storeBackup" }
}

# --- Spicetify ---
if (-not (Test-Path $spicetify)) {
  $existingCli = Get-Command spicetify.exe -ErrorAction SilentlyContinue
  if ($existingCli) { $spicetify = $existingCli.Source }
}
if (Test-Path $spicetify) {
  Say 'Spicetify уже установлен'
} elseif ($SkipSpicetify) {
  Say 'Пропускаю Spicetify (-SkipSpicetify)'
} else {
  Say 'Ставлю Spicetify…'
  try {
    $inst = Join-Path $env:TEMP ('spicetify-install-' + [Guid]::NewGuid().ToString('N') + '.ps1')
    $installerCommit = '1246195f8ea5d3c4d4233643e81422cff7a54c23'
    $installerUrl = "https://raw.githubusercontent.com/spicetify/cli/$installerCommit/install.ps1"
    Invoke-WebRequest $installerUrl -OutFile $inst -UseBasicParsing
    $installerHash = (Get-FileHash -LiteralPath $inst -Algorithm SHA256).Hash
    if ($installerHash -ne 'E65D1651DC6E3EACBCB58A56F2979F75AD1AF16423B114D78D411312C0A8E22E') {
      throw "Pinned Spicetify installer failed SHA-256 verification: $installerHash"
    }
    Unblock-File $inst
    & powershell -NoProfile -ExecutionPolicy Bypass -File $inst
    if ($LASTEXITCODE -ne 0) { throw "Spicetify installer exited with code $LASTEXITCODE" }
  } catch {
    Warn "официальный установщик не сработал ($($_.Exception.Message)), пробую winget…"
    & winget install --id Spicetify.Spicetify -e --source winget --accept-package-agreements --accept-source-agreements --silent
    if ($LASTEXITCODE -ne 0) { throw "Spicetify installation failed (winget exit code $LASTEXITCODE)." }
  } finally {
    if ($inst -and (Test-Path $inst)) { Remove-Item $inst -Force -ErrorAction SilentlyContinue }
  }
  foreach ($p in @($spicetify, (Join-Path $spicetifyDir 'spicetify.exe'))) { if (Test-Path $p) { $spicetify = $p } }
  if (-not (Test-Path $spicetify)) {
    $cmd = Get-Command spicetify -ErrorAction SilentlyContinue
    if ($cmd) { $spicetify = $cmd.Source }
  }
  if (-not (Test-Path $spicetify)) { Die 'Spicetify не установился. Поставьте его с spicetify.app и запустите установщик снова.' }
}

$env:Path = "$spicetifyDir;$env:Path"
$activeIni = & $spicetify -c | Where-Object { $_ -match 'config-xpui\.ini$' } | Select-Object -Last 1
if ($LASTEXITCODE -ne 0) { Die 'Spicetify не смог определить путь к настройкам.' }
if ($activeIni -and [IO.Path]::IsPathRooted($activeIni)) { $ini = $activeIni }
$target = Join-Path (Split-Path -Parent $ini) 'Extensions'

function Set-Ini([string]$section, [string]$key, [string]$value) {
  $lines = if (Test-Path $ini) { [IO.File]::ReadAllLines($ini) } else { @() }
  $output = New-Object 'System.Collections.Generic.List[string]'
  $currentSection = ''
  $sectionFound = $false
  $valueWritten = $false
  foreach ($line in $lines) {
    if ($line -match '^\s*\[([^\]]+)\]\s*$') {
      if ($currentSection -eq $section -and -not $valueWritten) {
        $output.Add("$key = $value")
        $valueWritten = $true
      }
      $currentSection = $Matches[1]
      if ($currentSection -eq $section) { $sectionFound = $true }
      $output.Add($line)
      continue
    }
    # Remove misplaced or duplicate copies before inserting the canonical key.
    if ($line -match "^\s*$([regex]::Escape($key))\s*=") { continue }
    $output.Add($line)
  }
  if ($currentSection -eq $section -and -not $valueWritten) {
    $output.Add("$key = $value")
    $valueWritten = $true
  }
  if (-not $sectionFound) {
    if ($output.Count -gt 0 -and $output[$output.Count - 1] -ne '') { $output.Add('') }
    $output.Add("[$section]")
    $output.Add("$key = $value")
  }
  [IO.File]::WriteAllLines($ini, $output.ToArray(), [Text.UTF8Encoding]::new($false))
}

# Spicetify auto checks backup versions on stock/mixed installs. On an
# already patched client it skips apply, so explicitly apply in that case.
$command = 'apply'
if (-not $NoApply) {
  Say 'Готовлю Spicetify…'
  Get-Process Spotify -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 3
  if (Get-ChildItem -LiteralPath $apps -File -Filter '*.spa' | Select-Object -First 1) {
    $command = 'auto'
  }
}

# --- установка проверенной сборки ---
$iniExisted = Test-Path $ini
New-Item -ItemType Directory -Force (Split-Path -Parent $ini) | Out-Null
$backup = $null
if ($iniExisted) {
  $backup = "$ini.bak-installer"
  if (Test-Path $backup) { $backup = "$ini.bak-installer-$(Get-Date -Format 'yyyyMMdd-HHmmss-fff')" }
  Copy-Item -LiteralPath $ini $backup
}
New-Item -ItemType Directory -Force $target | Out-Null
$installedExtension = Join-Path $target 'AntiCensor.js'
$extensionBackup = "$installedExtension.bak-$([Guid]::NewGuid().ToString('N'))"
if (Test-Path -LiteralPath $installedExtension) { Copy-Item -LiteralPath $installedExtension $extensionBackup -Force }
$oldSync = Get-Process -Name AntiCensorSync -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $syncExe }
$syncBackup = "$syncExe.bak-$([Guid]::NewGuid().ToString('N'))"
$syncProcess = $null
$staged = $false
$createdLink = $false
$newPair = -not (Test-Path -LiteralPath $pairFile)
try {
  New-Item -ItemType Directory -Force $syncRoot | Out-Null
  foreach ($old in $oldSync) { $old.Kill(); $old.WaitForExit() }
  if (Test-Path -LiteralPath $syncExe) { Move-Item -LiteralPath $syncExe -Destination $syncBackup }
  $staged = $true
  Copy-Item -LiteralPath $syncBundle -Destination $syncExe
  if ((Get-FileHash -LiteralPath $syncExe -Algorithm SHA256).Hash -ne $syncHash) { throw 'Ошибка копирования AntiCensor Sync.' }
  if ($newPair) { [IO.File]::WriteAllText($pairFile,$pair,[Text.Encoding]::ASCII) }
  if (-not $NoLaunch) {
    $syncProcess = Start-Sync
    Say 'AntiCensor Sync отвечает. Локальная связь проверена.'
  }
  if ($startupLink -and -not (Test-Path -LiteralPath $startupLink)) {
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($startupLink)
    $shortcut.TargetPath = $syncExe
    $shortcut.WorkingDirectory = $syncRoot
    $shortcut.Description = 'Сверка звука Spotify и замен AntiCensor'
    $shortcut.Save()
    $createdLink = $true
  }
  [IO.File]::WriteAllText($installedExtension,$pairedJS,[Text.UTF8Encoding]::new($false))
  if (-not $iniExisted) {
    [IO.File]::WriteAllLines($ini, @('[Setting]', ''), [Text.UTF8Encoding]::new($false))
  }
  Set-Ini 'Setting' 'spotify_path' $spotDir
  Set-Ini 'Setting' 'prefs_path' $prefs
  $want = @('AntiCensor.js')
  $current = @()
  if (Test-Path $ini) {
    $line = (Select-String -LiteralPath $ini -Pattern '^\s*extensions\s*=' | Select-Object -First 1).Line
    if ($line) { $current = ($line -replace '^\s*extensions\s*=', '').Split('|') | ForEach-Object { $_.Trim() } | Where-Object { $_ } }
  }
  $current = @($want + @($current | Where-Object { $_ -notin @('AntiCensor.js', 'AntiCensorBadges.js', 'AntiCensorVolume.js') }) | Select-Object -Unique)
  Set-Ini 'AdditionalOptions' 'extensions' ($current -join '|')
  Say "Расширения в конфиге: $($current -join '|')"
  if (-not $NoApply) {
    Say "Применяю расширение (spicetify $command)…"
    & $spicetify --bypass-admin --no-restart $command
    if ($LASTEXITCODE -ne 0) { throw "Ошибка spicetify $command ($LASTEXITCODE)." }
  }
} catch {
  $reason = $_.Exception.Message
  if ($syncProcess -and -not $syncProcess.HasExited) { $syncProcess.Kill(); $syncProcess.WaitForExit() }
  if ($createdLink) { Remove-Item -LiteralPath $startupLink -Force }
  if ($staged) {
    if (Test-Path -LiteralPath $syncExe) { Remove-Item -LiteralPath $syncExe -Force }
    if (Test-Path -LiteralPath $syncBackup) { Move-Item -LiteralPath $syncBackup -Destination $syncExe }
    if ($newPair) { Remove-Item -LiteralPath $pairFile -Force -ErrorAction SilentlyContinue }
  }
  if ($backup) { Copy-Item -LiteralPath $backup -Destination $ini -Force }
  elseif (Test-Path -LiteralPath $ini) { Remove-Item -LiteralPath $ini -Force }
  if (Test-Path -LiteralPath $extensionBackup) {
    Move-Item -LiteralPath $extensionBackup -Destination $installedExtension -Force
  } elseif (Test-Path -LiteralPath $installedExtension) {
    Remove-Item -LiteralPath $installedExtension -Force
  }
  if ($oldSync -and (Test-Path -LiteralPath $syncExe)) { Start-Process -FilePath $syncExe }
  Die "$reason Конфиг и файл расширения возвращены в исходное состояние."
} finally {
  if ($syncDownload) { Remove-Item -LiteralPath $syncDownload -Force -ErrorAction SilentlyContinue }
  if ($download) { Remove-Item -LiteralPath $download -Force -ErrorAction SilentlyContinue }
}
Remove-Item -LiteralPath $extensionBackup -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $syncBackup -Force -ErrorAction SilentlyContinue

# Remove legacy add-ons only after the replacement built and was copied successfully.
foreach ($old in 'AntiCensorBadges.js', 'AntiCensorVolume.js') {
  $oldPath = Join-Path $target $old
  if (Test-Path $oldPath) { Remove-Item $oldPath -Force }
}

# --- база обновляется сама при запуске, ручных действий не нужно ---
Say 'Готово.'
Write-Host ''
Write-Host 'Дальше: база замен обновляется сама при запуске Spotify, вручную ничего делать не нужно.'
Write-Host 'Режим подмены доступен в меню Spotify → AntiCensor.'
Write-Host 'AntiCensor будет доступен после перезапуска клиента.'

if (-not $NoLaunch) {
  if ($spot) { Start-Process $spot }
}

if (-not $NoPause) { Read-Host 'Установка завершена. Enter — закрыть' }
) {
    throw 'Неожиданное имя семейства пакета Spotify.'
  }
  $source = Join-Path $env:LOCALAPPDATA ("Packages\" + $package.PackageFamilyName)
  if (-not (Test-Path -LiteralPath $source -PathType Container)) {
    throw "Не найден каталог данных Store: $source. Откройте Spotify и повторите."
  }
  if ((Get-Item -LiteralPath $source -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'Каталог данных Store является ссылкой; миграция остановлена.'
  }
  $root = Join-Path $env:LOCALAPPDATA 'AntiCensor\Backups'
  $backupPath = Join-Path $root ("SpotifyStore-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + "-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $backupPath -Force | Out-Null
  Say "Резервная копия (не удаляется): $backupPath"
  $log = Join-Path $backupPath 'robocopy.log'
  $copied = @()
  # App data only; do not copy Windows-managed package registration or TempState.
  foreach ($name in @('LocalState','LocalCache','RoamingState')) {
    $from = Join-Path $source $name
    if (Test-Path -LiteralPath $from -PathType Container) {
      Copy-StoreData $from (Join-Path $backupPath $name) $log
      $copied += $name
    }
  }
  if (-not $copied.Count) { throw 'Не найдены каталоги данных Spotify для резервного копирования.' }
  if (Test-Path -LiteralPath $configDir -PathType Container) {
    Copy-StoreData $configDir (Join-Path $backupPath 'Spicetify') $log
  }
  [ordered]@{ package = $package.PackageFullName; source = $source; directories = $copied; created = (Get-Date).ToString('o') } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $backupPath 'backup-complete.json') -Encoding UTF8
  return $backupPath
}

function Restore-StorePreferences([string]$backupPath, [string]$desktopPrefs) {
  if (-not $backupPath) { return }
  # Never import login/session tokens, package paths, offline content or entire profiles.
  # Only migrate a small allow-list of ordinary UI preferences; all originals stay in the backup.
  $oldPrefs = $null
  foreach ($rel in @('LocalState\Spotify\prefs','LocalCache\Roaming\Spotify\prefs','LocalCache\Spotify\prefs','LocalState\prefs')) {
    $candidate = Join-Path $backupPath $rel
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $oldPrefs = $candidate; break }
  }
  if (-not $oldPrefs) { Warn "Файл prefs Store не найден. Данные сохранены: $backupPath"; return }
  if (-not (Test-Path -LiteralPath $desktopPrefs -PathType Leaf)) {
    Warn "Файл prefs Desktop ещё не создан. Настройки Store сохранены: $backupPath"
    return
  }
  $keys = @('app.autostart-mode','app.enable-hardware-acceleration','app.locale')
  $saved = @{}
  foreach ($line in [IO.File]::ReadAllLines($oldPrefs)) {
    if ($line -match '^([a-zA-Z0-9._-]+)=(.*)
$spot = Find-Spotify
if ($spot) {
  Say "Spotify уже установлен: $spot"
} elseif ($SkipSpotify) {
  Say 'Пропускаю Spotify (-SkipSpotify)'
} else {
  $setup = Join-Path $env:TEMP ('SpotifySetup-' + [Guid]::NewGuid().ToString('N') + '.exe')
  $setupReady = $false
  Say 'Скачиваю установщик Spotify…'
  try {
    Invoke-WebRequest 'https://download.scdn.co/SpotifySetup.exe' -OutFile $setup -UseBasicParsing
    $signature = Get-AuthenticodeSignature -FilePath $setup
    if ($signature.Status -ne [System.Management.Automation.SignatureStatus]::Valid -or
        $signature.SignerCertificate.Subject -notmatch '(?i)Spotify') {
      throw 'Подпись установщика Spotify недействительна или принадлежит неизвестному издателю.'
    }
    $setupReady = $true
  } catch {
    if (Test-Path $setup) { Remove-Item $setup -Force -ErrorAction SilentlyContinue }
    throw "Не удалось безопасно проверить установщик Spotify. Spotify Store не удалён. $($_.Exception.Message)"
  }
  if ($setupReady) {
    Say 'Ставлю Spotify (тихий режим, это займёт пару минут)…'
    $spotifyInstaller = Start-Process $setup -ArgumentList '/silent' -Wait -PassThru
    if ($spotifyInstaller.ExitCode -ne 0) { throw "Установщик Spotify завершился с кодом $($spotifyInstaller.ExitCode)." }
  }
  $spot = Find-Spotify
  if (-not $spot) {
    Remove-Item $setup -Force -ErrorAction SilentlyContinue
    Die 'Обычный Spotify не установился; версия из Store оставлена без изменений. Установите Spotify с spotify.com и запустите скрипт повторно.'
  }
  Remove-Item $setup -Force -ErrorAction SilentlyContinue
}

# --- первый запуск Spotify, чтобы появились файлы клиента ---
$spotDir = if ($spot) { Split-Path -Parent $spot } else { Join-Path $env:APPDATA 'Spotify' }
$apps = Join-Path $spotDir 'Apps'
$prefs = Get-ConfiguredPath 'prefs_path'
if (-not $prefs -or -not (Test-Path -LiteralPath $prefs -PathType Leaf)) {
  $prefs = Join-Path $env:APPDATA 'Spotify\prefs'
}
function Test-ClientReady {
  return (Test-Path -LiteralPath $apps -PathType Container) -and (Test-Path -LiteralPath $prefs -PathType Leaf)
}
if ($spot -and -not (Test-ClientReady)) {
  Say 'Ожидаю файлы клиента. Если Spotify попросит, войдите в аккаунт.'
  if (-not (Get-Process Spotify -ErrorAction SilentlyContinue)) { Start-Process $spot }
  for ($i = 0; $i -lt 60 -and -not (Test-ClientReady); $i++) { Start-Sleep -Seconds 2 }
  if (-not (Test-ClientReady)) { Die 'Не найдены Apps или prefs. Откройте Spotify, войдите и повторите установку.' }
}

# --- Spicetify ---
if (-not (Test-Path $spicetify)) {
  $existingCli = Get-Command spicetify.exe -ErrorAction SilentlyContinue
  if ($existingCli) { $spicetify = $existingCli.Source }
}
if (Test-Path $spicetify) {
  Say 'Spicetify уже установлен'
} elseif ($SkipSpicetify) {
  Say 'Пропускаю Spicetify (-SkipSpicetify)'
} else {
  Say 'Ставлю Spicetify…'
  try {
    $inst = Join-Path $env:TEMP ('spicetify-install-' + [Guid]::NewGuid().ToString('N') + '.ps1')
    $installerCommit = '1246195f8ea5d3c4d4233643e81422cff7a54c23'
    $installerUrl = "https://raw.githubusercontent.com/spicetify/cli/$installerCommit/install.ps1"
    Invoke-WebRequest $installerUrl -OutFile $inst -UseBasicParsing
    $installerHash = (Get-FileHash -LiteralPath $inst -Algorithm SHA256).Hash
    if ($installerHash -ne 'E65D1651DC6E3EACBCB58A56F2979F75AD1AF16423B114D78D411312C0A8E22E') {
      throw "Pinned Spicetify installer failed SHA-256 verification: $installerHash"
    }
    Unblock-File $inst
    & powershell -NoProfile -ExecutionPolicy Bypass -File $inst
    if ($LASTEXITCODE -ne 0) { throw "Spicetify installer exited with code $LASTEXITCODE" }
  } catch {
    Warn "официальный установщик не сработал ($($_.Exception.Message)), пробую winget…"
    & winget install --id Spicetify.Spicetify -e --source winget --accept-package-agreements --accept-source-agreements --silent
    if ($LASTEXITCODE -ne 0) { throw "Spicetify installation failed (winget exit code $LASTEXITCODE)." }
  } finally {
    if ($inst -and (Test-Path $inst)) { Remove-Item $inst -Force -ErrorAction SilentlyContinue }
  }
  foreach ($p in @($spicetify, (Join-Path $spicetifyDir 'spicetify.exe'))) { if (Test-Path $p) { $spicetify = $p } }
  if (-not (Test-Path $spicetify)) {
    $cmd = Get-Command spicetify -ErrorAction SilentlyContinue
    if ($cmd) { $spicetify = $cmd.Source }
  }
  if (-not (Test-Path $spicetify)) { Die 'Spicetify не установился. Поставьте его с spicetify.app и запустите установщик снова.' }
}

$env:Path = "$spicetifyDir;$env:Path"
$activeIni = & $spicetify -c | Where-Object { $_ -match 'config-xpui\.ini$' } | Select-Object -Last 1
if ($LASTEXITCODE -ne 0) { Die 'Spicetify не смог определить путь к настройкам.' }
if ($activeIni -and [IO.Path]::IsPathRooted($activeIni)) { $ini = $activeIni }
$target = Join-Path (Split-Path -Parent $ini) 'Extensions'

function Set-Ini([string]$section, [string]$key, [string]$value) {
  $lines = if (Test-Path $ini) { [IO.File]::ReadAllLines($ini) } else { @() }
  $output = New-Object 'System.Collections.Generic.List[string]'
  $currentSection = ''
  $sectionFound = $false
  $valueWritten = $false
  foreach ($line in $lines) {
    if ($line -match '^\s*\[([^\]]+)\]\s*$') {
      if ($currentSection -eq $section -and -not $valueWritten) {
        $output.Add("$key = $value")
        $valueWritten = $true
      }
      $currentSection = $Matches[1]
      if ($currentSection -eq $section) { $sectionFound = $true }
      $output.Add($line)
      continue
    }
    # Remove misplaced or duplicate copies before inserting the canonical key.
    if ($line -match "^\s*$([regex]::Escape($key))\s*=") { continue }
    $output.Add($line)
  }
  if ($currentSection -eq $section -and -not $valueWritten) {
    $output.Add("$key = $value")
    $valueWritten = $true
  }
  if (-not $sectionFound) {
    if ($output.Count -gt 0 -and $output[$output.Count - 1] -ne '') { $output.Add('') }
    $output.Add("[$section]")
    $output.Add("$key = $value")
  }
  [IO.File]::WriteAllLines($ini, $output.ToArray(), [Text.UTF8Encoding]::new($false))
}

# Spicetify auto checks backup versions on stock/mixed installs. On an
# already patched client it skips apply, so explicitly apply in that case.
$command = 'apply'
if (-not $NoApply) {
  Say 'Готовлю Spicetify…'
  Get-Process Spotify -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 3
  if (Get-ChildItem -LiteralPath $apps -File -Filter '*.spa' | Select-Object -First 1) {
    $command = 'auto'
  }
}

# --- установка проверенной сборки ---
$iniExisted = Test-Path $ini
New-Item -ItemType Directory -Force (Split-Path -Parent $ini) | Out-Null
$backup = $null
if ($iniExisted) {
  $backup = "$ini.bak-installer"
  if (Test-Path $backup) { $backup = "$ini.bak-installer-$(Get-Date -Format 'yyyyMMdd-HHmmss-fff')" }
  Copy-Item -LiteralPath $ini $backup
}
New-Item -ItemType Directory -Force $target | Out-Null
$installedExtension = Join-Path $target 'AntiCensor.js'
$extensionBackup = "$installedExtension.bak-$([Guid]::NewGuid().ToString('N'))"
if (Test-Path -LiteralPath $installedExtension) { Copy-Item -LiteralPath $installedExtension $extensionBackup -Force }
$oldSync = Get-Process -Name AntiCensorSync -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $syncExe }
$syncBackup = "$syncExe.bak-$([Guid]::NewGuid().ToString('N'))"
$syncProcess = $null
$staged = $false
$createdLink = $false
$newPair = -not (Test-Path -LiteralPath $pairFile)
try {
  New-Item -ItemType Directory -Force $syncRoot | Out-Null
  foreach ($old in $oldSync) { $old.Kill(); $old.WaitForExit() }
  if (Test-Path -LiteralPath $syncExe) { Move-Item -LiteralPath $syncExe -Destination $syncBackup }
  $staged = $true
  Copy-Item -LiteralPath $syncBundle -Destination $syncExe
  if ((Get-FileHash -LiteralPath $syncExe -Algorithm SHA256).Hash -ne $syncHash) { throw 'Ошибка копирования AntiCensor Sync.' }
  if ($newPair) { [IO.File]::WriteAllText($pairFile,$pair,[Text.Encoding]::ASCII) }
  if (-not $NoLaunch) {
    $syncProcess = Start-Sync
    Say 'AntiCensor Sync отвечает. Локальная связь проверена.'
  }
  if ($startupLink -and -not (Test-Path -LiteralPath $startupLink)) {
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($startupLink)
    $shortcut.TargetPath = $syncExe
    $shortcut.WorkingDirectory = $syncRoot
    $shortcut.Description = 'Сверка звука Spotify и замен AntiCensor'
    $shortcut.Save()
    $createdLink = $true
  }
  [IO.File]::WriteAllText($installedExtension,$pairedJS,[Text.UTF8Encoding]::new($false))
  if (-not $iniExisted) {
    [IO.File]::WriteAllLines($ini, @('[Setting]', ''), [Text.UTF8Encoding]::new($false))
  }
  Set-Ini 'Setting' 'spotify_path' $spotDir
  Set-Ini 'Setting' 'prefs_path' $prefs
  $want = @('AntiCensor.js')
  $current = @()
  if (Test-Path $ini) {
    $line = (Select-String -LiteralPath $ini -Pattern '^\s*extensions\s*=' | Select-Object -First 1).Line
    if ($line) { $current = ($line -replace '^\s*extensions\s*=', '').Split('|') | ForEach-Object { $_.Trim() } | Where-Object { $_ } }
  }
  $current = @($want + @($current | Where-Object { $_ -notin @('AntiCensor.js', 'AntiCensorBadges.js', 'AntiCensorVolume.js') }) | Select-Object -Unique)
  Set-Ini 'AdditionalOptions' 'extensions' ($current -join '|')
  Say "Расширения в конфиге: $($current -join '|')"
  if (-not $NoApply) {
    Say "Применяю расширение (spicetify $command)…"
    & $spicetify --bypass-admin --no-restart $command
    if ($LASTEXITCODE -ne 0) { throw "Ошибка spicetify $command ($LASTEXITCODE)." }
  }
} catch {
  $reason = $_.Exception.Message
  if ($syncProcess -and -not $syncProcess.HasExited) { $syncProcess.Kill(); $syncProcess.WaitForExit() }
  if ($createdLink) { Remove-Item -LiteralPath $startupLink -Force }
  if ($staged) {
    if (Test-Path -LiteralPath $syncExe) { Remove-Item -LiteralPath $syncExe -Force }
    if (Test-Path -LiteralPath $syncBackup) { Move-Item -LiteralPath $syncBackup -Destination $syncExe }
    if ($newPair) { Remove-Item -LiteralPath $pairFile -Force -ErrorAction SilentlyContinue }
  }
  if ($backup) { Copy-Item -LiteralPath $backup -Destination $ini -Force }
  elseif (Test-Path -LiteralPath $ini) { Remove-Item -LiteralPath $ini -Force }
  if (Test-Path -LiteralPath $extensionBackup) {
    Move-Item -LiteralPath $extensionBackup -Destination $installedExtension -Force
  } elseif (Test-Path -LiteralPath $installedExtension) {
    Remove-Item -LiteralPath $installedExtension -Force
  }
  if ($oldSync -and (Test-Path -LiteralPath $syncExe)) { Start-Process -FilePath $syncExe }
  Die "$reason Конфиг и файл расширения возвращены в исходное состояние."
} finally {
  if ($syncDownload) { Remove-Item -LiteralPath $syncDownload -Force -ErrorAction SilentlyContinue }
  if ($download) { Remove-Item -LiteralPath $download -Force -ErrorAction SilentlyContinue }
}
Remove-Item -LiteralPath $extensionBackup -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $syncBackup -Force -ErrorAction SilentlyContinue

# Remove legacy add-ons only after the replacement built and was copied successfully.
foreach ($old in 'AntiCensorBadges.js', 'AntiCensorVolume.js') {
  $oldPath = Join-Path $target $old
  if (Test-Path $oldPath) { Remove-Item $oldPath -Force }
}

# --- база обновляется сама при запуске, ручных действий не нужно ---
Say 'Готово.'
Write-Host ''
Write-Host 'Дальше: база замен обновляется сама при запуске Spotify, вручную ничего делать не нужно.'
Write-Host 'Режим подмены доступен в меню Spotify → AntiCensor.'
Write-Host 'AntiCensor будет доступен после перезапуска клиента.'

if (-not $NoLaunch) {
  if ($spot) { Start-Process $spot }
}

if (-not $NoPause) { Read-Host 'Установка завершена. Enter — закрыть' }
 -and $Matches[1] -in $keys) {
      $saved[$Matches[1]] = $line
    }
  }
  if (-not $saved.Count) { return }
  $lines = @([IO.File]::ReadAllLines($desktopPrefs) | Where-Object {
    -not ($_ -match '^([a-zA-Z0-9._-]+)=' -and $saved.ContainsKey($Matches[1]))
  })
  $lines += @($saved.Values | Sort-Object)
  $original = "$desktopPrefs.bak-anticensor-$([Guid]::NewGuid().ToString('N'))"
  Copy-Item -LiteralPath $desktopPrefs -Destination $original -ErrorAction Stop
  $tmp = "$desktopPrefs.tmp-$([Guid]::NewGuid().ToString('N'))"
  try {
    [IO.File]::WriteAllLines($tmp, [string[]]$lines, [Text.UTF8Encoding]::new($false))
    [IO.File]::Replace($tmp, $desktopPrefs, $null)
  } finally {
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
  }
  Say "Перенесены совместимые параметры prefs. Оригинал Desktop: $original"
}

# --- Spotify ---
$spot = Find-Spotify
$storeBackup = $null
if ($spot) {
  Say "Spotify уже установлен: $spot"
} elseif ($SkipSpotify) {
  Say 'Пропускаю Spotify (-SkipSpotify)'
  if (-not $NoApply) { Die 'Не найден обычный Spotify. -SkipSpotify не поддерживает клиент из Microsoft Store.' }
} else {
  $storePackages = @(Get-StoreSpotify)
  if ($storePackages.Count -gt 1) { Die 'Найдено несколько пакетов Spotify Store. Миграция остановлена.' }
  if ($storePackages.Count -eq 1) {
    Warn 'Найден Spotify из Microsoft Store. Для Spicetify нужен обычный Spotify.'
    Warn 'Будут сохранены локальные данные, затем удалён только пакет Spotify текущего пользователя. Может потребоваться вход и повторная загрузка офлайн-треков.'
    if (-not $MigrateStore) {
      if ($NoPause) { Die 'Для миграции без запроса явно укажите -MigrateStore.' }
      $answer = Read-Host 'Продолжить миграцию? [y/N]'
      if ($answer -notmatch '^(?i:y|yes|д|да)$') { Die 'Миграция отменена. Spotify не удалён.' }
    }
  }
  $setup = Join-Path $env:TEMP ('SpotifySetup-' + [Guid]::NewGuid().ToString('N') + '.exe')
  try {
    Say 'Скачиваю установщик Spotify…'
    Invoke-WebRequest 'https://download.scdn.co/SpotifySetup.exe' -OutFile $setup -UseBasicParsing
    $signature = Get-AuthenticodeSignature -FilePath $setup
    if ($signature.Status -ne [System.Management.Automation.SignatureStatus]::Valid -or
        $signature.SignerCertificate.Subject -notmatch '(?i)Spotify') {
      throw 'Подпись установщика Spotify недействительна или принадлежит неизвестному издателю.'
    }
    if ($storePackages.Count -eq 1) {
      Stop-SpotifyForMigration
      $storeBackup = Backup-StoreSpotify $storePackages[0]
      # Do not remove anything if the registered package changed during the backup.
      $current = @(Get-StoreSpotify)
      if ($current.Count -ne 1 -or $current[0].PackageFullName -ne $storePackages[0].PackageFullName) {
        throw 'Пакет Spotify изменился во время резервного копирования. Повторите установку.'
      }
      Stop-SpotifyForMigration
      Say 'Удаляю Spotify Store только для текущего пользователя…'
      Remove-AppxPackage -Package $current[0].PackageFullName -ErrorAction Stop
      if (@(Get-StoreSpotify).Count -ne 0) { throw 'Пакет Spotify Store всё ещё зарегистрирован.' }
    }
    Say 'Ставлю Spotify (тихий режим)…'
    $spotifyInstaller = Start-Process -FilePath $setup -ArgumentList '/silent' -Wait -PassThru
    $spot = Find-Spotify
    if ($spotifyInstaller.ExitCode -ne 0 -or -not $spot) {
      Warn "Тихая установка: код $($spotifyInstaller.ExitCode)."
      if (-not $spot) {
        if ($NoPause) { throw 'Тихая установка не завершилась; графический установщик отключён параметром -NoPause.' }
        Say 'Запускаю официальный графический установщик Spotify…'
        $spotifyInstaller = Start-Process -FilePath $setup -Wait -PassThru
        $spot = Find-Spotify
        if (-not $spot) { throw "Обычный Spotify не установлен (код $($spotifyInstaller.ExitCode))." }
      }
    }
    if (-not $spot) { throw 'Обычный Spotify не найден после установки.' }
  } catch {
    $reason = $_.Exception.Message
    if ($storeBackup) {
      throw "$reason Резервная копия сохранена: $storeBackup. Повторите установку Desktop с spotify.com или переустановите Spotify из Microsoft Store. Автоматический откат регистрации Store не выполняется."
    }
    throw "$reason Миграция Store не выполнена; проверьте сообщение выше."
  } finally {
    if (Test-Path -LiteralPath $setup) { Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue }
  }
}

# --- первый запуск Spotify, чтобы появились файлы клиента ---
$spotDir = if ($spot) { Split-Path -Parent $spot } else { Join-Path $env:APPDATA 'Spotify' }
$apps = Join-Path $spotDir 'Apps'
$prefs = Get-ConfiguredPath 'prefs_path'
if (-not $prefs -or -not (Test-Path -LiteralPath $prefs -PathType Leaf)) {
  $prefs = Join-Path $env:APPDATA 'Spotify\prefs'
}
function Test-ClientReady {
  return (Test-Path -LiteralPath $apps -PathType Container) -and (Test-Path -LiteralPath $prefs -PathType Leaf)
}
if ($spot -and -not (Test-ClientReady)) {
  Say 'Ожидаю файлы клиента. Если Spotify попросит, войдите в аккаунт.'
  if (-not (Get-Process Spotify -ErrorAction SilentlyContinue)) { Start-Process $spot }
  for ($i = 0; $i -lt 60 -and -not (Test-ClientReady); $i++) { Start-Sleep -Seconds 2 }
  if (-not (Test-ClientReady)) { Die 'Не найдены Apps или prefs. Откройте Spotify, войдите и повторите установку.' }
}

# --- Spicetify ---
if (-not (Test-Path $spicetify)) {
  $existingCli = Get-Command spicetify.exe -ErrorAction SilentlyContinue
  if ($existingCli) { $spicetify = $existingCli.Source }
}
if (Test-Path $spicetify) {
  Say 'Spicetify уже установлен'
} elseif ($SkipSpicetify) {
  Say 'Пропускаю Spicetify (-SkipSpicetify)'
} else {
  Say 'Ставлю Spicetify…'
  try {
    $inst = Join-Path $env:TEMP ('spicetify-install-' + [Guid]::NewGuid().ToString('N') + '.ps1')
    $installerCommit = '1246195f8ea5d3c4d4233643e81422cff7a54c23'
    $installerUrl = "https://raw.githubusercontent.com/spicetify/cli/$installerCommit/install.ps1"
    Invoke-WebRequest $installerUrl -OutFile $inst -UseBasicParsing
    $installerHash = (Get-FileHash -LiteralPath $inst -Algorithm SHA256).Hash
    if ($installerHash -ne 'E65D1651DC6E3EACBCB58A56F2979F75AD1AF16423B114D78D411312C0A8E22E') {
      throw "Pinned Spicetify installer failed SHA-256 verification: $installerHash"
    }
    Unblock-File $inst
    & powershell -NoProfile -ExecutionPolicy Bypass -File $inst
    if ($LASTEXITCODE -ne 0) { throw "Spicetify installer exited with code $LASTEXITCODE" }
  } catch {
    Warn "официальный установщик не сработал ($($_.Exception.Message)), пробую winget…"
    & winget install --id Spicetify.Spicetify -e --source winget --accept-package-agreements --accept-source-agreements --silent
    if ($LASTEXITCODE -ne 0) { throw "Spicetify installation failed (winget exit code $LASTEXITCODE)." }
  } finally {
    if ($inst -and (Test-Path $inst)) { Remove-Item $inst -Force -ErrorAction SilentlyContinue }
  }
  foreach ($p in @($spicetify, (Join-Path $spicetifyDir 'spicetify.exe'))) { if (Test-Path $p) { $spicetify = $p } }
  if (-not (Test-Path $spicetify)) {
    $cmd = Get-Command spicetify -ErrorAction SilentlyContinue
    if ($cmd) { $spicetify = $cmd.Source }
  }
  if (-not (Test-Path $spicetify)) { Die 'Spicetify не установился. Поставьте его с spicetify.app и запустите установщик снова.' }
}

$env:Path = "$spicetifyDir;$env:Path"
$activeIni = & $spicetify -c | Where-Object { $_ -match 'config-xpui\.ini$' } | Select-Object -Last 1
if ($LASTEXITCODE -ne 0) { Die 'Spicetify не смог определить путь к настройкам.' }
if ($activeIni -and [IO.Path]::IsPathRooted($activeIni)) { $ini = $activeIni }
$target = Join-Path (Split-Path -Parent $ini) 'Extensions'

function Set-Ini([string]$section, [string]$key, [string]$value) {
  $lines = if (Test-Path $ini) { [IO.File]::ReadAllLines($ini) } else { @() }
  $output = New-Object 'System.Collections.Generic.List[string]'
  $currentSection = ''
  $sectionFound = $false
  $valueWritten = $false
  foreach ($line in $lines) {
    if ($line -match '^\s*\[([^\]]+)\]\s*$') {
      if ($currentSection -eq $section -and -not $valueWritten) {
        $output.Add("$key = $value")
        $valueWritten = $true
      }
      $currentSection = $Matches[1]
      if ($currentSection -eq $section) { $sectionFound = $true }
      $output.Add($line)
      continue
    }
    # Remove misplaced or duplicate copies before inserting the canonical key.
    if ($line -match "^\s*$([regex]::Escape($key))\s*=") { continue }
    $output.Add($line)
  }
  if ($currentSection -eq $section -and -not $valueWritten) {
    $output.Add("$key = $value")
    $valueWritten = $true
  }
  if (-not $sectionFound) {
    if ($output.Count -gt 0 -and $output[$output.Count - 1] -ne '') { $output.Add('') }
    $output.Add("[$section]")
    $output.Add("$key = $value")
  }
  [IO.File]::WriteAllLines($ini, $output.ToArray(), [Text.UTF8Encoding]::new($false))
}

# Spicetify auto checks backup versions on stock/mixed installs. On an
# already patched client it skips apply, so explicitly apply in that case.
$command = 'apply'
if (-not $NoApply) {
  Say 'Готовлю Spicetify…'
  Get-Process Spotify -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 3
  if (Get-ChildItem -LiteralPath $apps -File -Filter '*.spa' | Select-Object -First 1) {
    $command = 'auto'
  }
}

# --- установка проверенной сборки ---
$iniExisted = Test-Path $ini
New-Item -ItemType Directory -Force (Split-Path -Parent $ini) | Out-Null
$backup = $null
if ($iniExisted) {
  $backup = "$ini.bak-installer"
  if (Test-Path $backup) { $backup = "$ini.bak-installer-$(Get-Date -Format 'yyyyMMdd-HHmmss-fff')" }
  Copy-Item -LiteralPath $ini $backup
}
New-Item -ItemType Directory -Force $target | Out-Null
$installedExtension = Join-Path $target 'AntiCensor.js'
$extensionBackup = "$installedExtension.bak-$([Guid]::NewGuid().ToString('N'))"
if (Test-Path -LiteralPath $installedExtension) { Copy-Item -LiteralPath $installedExtension $extensionBackup -Force }
$oldSync = Get-Process -Name AntiCensorSync -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $syncExe }
$syncBackup = "$syncExe.bak-$([Guid]::NewGuid().ToString('N'))"
$syncProcess = $null
$staged = $false
$createdLink = $false
$newPair = -not (Test-Path -LiteralPath $pairFile)
try {
  New-Item -ItemType Directory -Force $syncRoot | Out-Null
  foreach ($old in $oldSync) { $old.Kill(); $old.WaitForExit() }
  if (Test-Path -LiteralPath $syncExe) { Move-Item -LiteralPath $syncExe -Destination $syncBackup }
  $staged = $true
  Copy-Item -LiteralPath $syncBundle -Destination $syncExe
  if ((Get-FileHash -LiteralPath $syncExe -Algorithm SHA256).Hash -ne $syncHash) { throw 'Ошибка копирования AntiCensor Sync.' }
  if ($newPair) { [IO.File]::WriteAllText($pairFile,$pair,[Text.Encoding]::ASCII) }
  if (-not $NoLaunch) {
    $syncProcess = Start-Sync
    Say 'AntiCensor Sync отвечает. Локальная связь проверена.'
  }
  if ($startupLink -and -not (Test-Path -LiteralPath $startupLink)) {
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($startupLink)
    $shortcut.TargetPath = $syncExe
    $shortcut.WorkingDirectory = $syncRoot
    $shortcut.Description = 'Сверка звука Spotify и замен AntiCensor'
    $shortcut.Save()
    $createdLink = $true
  }
  [IO.File]::WriteAllText($installedExtension,$pairedJS,[Text.UTF8Encoding]::new($false))
  if (-not $iniExisted) {
    [IO.File]::WriteAllLines($ini, @('[Setting]', ''), [Text.UTF8Encoding]::new($false))
  }
  Set-Ini 'Setting' 'spotify_path' $spotDir
  Set-Ini 'Setting' 'prefs_path' $prefs
  $want = @('AntiCensor.js')
  $current = @()
  if (Test-Path $ini) {
    $line = (Select-String -LiteralPath $ini -Pattern '^\s*extensions\s*=' | Select-Object -First 1).Line
    if ($line) { $current = ($line -replace '^\s*extensions\s*=', '').Split('|') | ForEach-Object { $_.Trim() } | Where-Object { $_ } }
  }
  $current = @($want + @($current | Where-Object { $_ -notin @('AntiCensor.js', 'AntiCensorBadges.js', 'AntiCensorVolume.js') }) | Select-Object -Unique)
  Set-Ini 'AdditionalOptions' 'extensions' ($current -join '|')
  Say "Расширения в конфиге: $($current -join '|')"
  if (-not $NoApply) {
    Say "Применяю расширение (spicetify $command)…"
    & $spicetify --bypass-admin --no-restart $command
    if ($LASTEXITCODE -ne 0) { throw "Ошибка spicetify $command ($LASTEXITCODE)." }
  }
} catch {
  $reason = $_.Exception.Message
  if ($syncProcess -and -not $syncProcess.HasExited) { $syncProcess.Kill(); $syncProcess.WaitForExit() }
  if ($createdLink) { Remove-Item -LiteralPath $startupLink -Force }
  if ($staged) {
    if (Test-Path -LiteralPath $syncExe) { Remove-Item -LiteralPath $syncExe -Force }
    if (Test-Path -LiteralPath $syncBackup) { Move-Item -LiteralPath $syncBackup -Destination $syncExe }
    if ($newPair) { Remove-Item -LiteralPath $pairFile -Force -ErrorAction SilentlyContinue }
  }
  if ($backup) { Copy-Item -LiteralPath $backup -Destination $ini -Force }
  elseif (Test-Path -LiteralPath $ini) { Remove-Item -LiteralPath $ini -Force }
  if (Test-Path -LiteralPath $extensionBackup) {
    Move-Item -LiteralPath $extensionBackup -Destination $installedExtension -Force
  } elseif (Test-Path -LiteralPath $installedExtension) {
    Remove-Item -LiteralPath $installedExtension -Force
  }
  if ($oldSync -and (Test-Path -LiteralPath $syncExe)) { Start-Process -FilePath $syncExe }
  Die "$reason Конфиг и файл расширения возвращены в исходное состояние."
} finally {
  if ($syncDownload) { Remove-Item -LiteralPath $syncDownload -Force -ErrorAction SilentlyContinue }
  if ($download) { Remove-Item -LiteralPath $download -Force -ErrorAction SilentlyContinue }
}
Remove-Item -LiteralPath $extensionBackup -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $syncBackup -Force -ErrorAction SilentlyContinue

# Remove legacy add-ons only after the replacement built and was copied successfully.
foreach ($old in 'AntiCensorBadges.js', 'AntiCensorVolume.js') {
  $oldPath = Join-Path $target $old
  if (Test-Path $oldPath) { Remove-Item $oldPath -Force }
}

# --- база обновляется сама при запуске, ручных действий не нужно ---
Say 'Готово.'
Write-Host ''
Write-Host 'Дальше: база замен обновляется сама при запуске Spotify, вручную ничего делать не нужно.'
Write-Host 'Режим подмены доступен в меню Spotify → AntiCensor.'
Write-Host 'AntiCensor будет доступен после перезапуска клиента.'

if (-not $NoLaunch) {
  if ($spot) { Start-Process $spot }
}

if (-not $NoPause) { Read-Host 'Установка завершена. Enter — закрыть' }
