# Установщик AntiCensor Add-ons: Spotify, Spicetify, расширения и индекс.
# Обычно запускается из install.bat, от текущего пользователя.
# Параметры для отладки: -SkipSpotify -SkipSpicetify -NoLaunch -NoApply -NoPause
param(
  [switch]$SkipSpotify,
  [switch]$SkipSpicetify,
  [switch]$NoLaunch,
  [switch]$NoApply,
  [switch]$NoPause,
  [string]$Repo = 'Roylax1337/spotify-anticensor-addons'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$extensionCommit = 'e8ac1fc5ed7aca01e38569d159e587e6a790c7b0'
$extensionHash = '0E1F46F125EE1C26D16CE7567D2BF275857A48540068C61D52F6258F5C6CA7C0'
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
Say 'Проверяю AntiCensor 2.0…'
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

# --- Spotify ---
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
try {
  Copy-Item -LiteralPath $bundle -Destination $installedExtension -Force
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
  if ($backup) { Copy-Item -LiteralPath $backup -Destination $ini -Force }
  elseif (Test-Path -LiteralPath $ini) { Remove-Item -LiteralPath $ini -Force }
  if (Test-Path -LiteralPath $extensionBackup) {
    Move-Item -LiteralPath $extensionBackup -Destination $installedExtension -Force
  } elseif (Test-Path -LiteralPath $installedExtension) {
    Remove-Item -LiteralPath $installedExtension -Force
  }
  Die "$reason Конфиг и файл расширения возвращены в исходное состояние."
} finally {
  if ($download) { Remove-Item -LiteralPath $download -Force -ErrorAction SilentlyContinue }
}
Remove-Item -LiteralPath $extensionBackup -Force -ErrorAction SilentlyContinue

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
