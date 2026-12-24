# AntiCensor short PowerShell bootstrap. Safe to invoke with: irm <URL> | iex
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

  $installerUrl = 'https://raw.githubusercontent.com/Roylax1337/spotify-anticensor-addons/1dbd07b74ae3edf5ec3a43850384973ee947d355/tools/install.ps1'
  $installerSha256 = '1260DA748FC4A300E67D489DB982226C1478789EEE6F09EA2D9BB4469BD273B4'
  $installerPath = Join-Path $env:TEMP ('AntiCensor-install-' + [guid]::NewGuid().ToString('N') + '.ps1')

  try {
    Invoke-WebRequest -UseBasicParsing -Uri $installerUrl -OutFile $installerPath
    $actualSha256 = (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256).Hash
    if ($actualSha256 -ne $installerSha256) {
      throw 'Installer SHA-256 mismatch. Execution aborted.'
    }

    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installerPath
    if ($LASTEXITCODE -ne 0) {
      throw "Installer exited with code $LASTEXITCODE."
    }
  }
  finally {
    Remove-Item -LiteralPath $installerPath -Force -ErrorAction SilentlyContinue
  }
}
