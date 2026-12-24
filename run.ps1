# AntiCensor short PowerShell bootstrap. Safe to invoke with: irm <URL> | iex
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

  $installerUrl = 'https://raw.githubusercontent.com/Roylax1337/spotify-anticensor-addons/0028401424c3f70cacd89b5c70709e961d8447f0/tools/install.ps1'
  $installerSha256 = '087CF8BBD73642DEF3BA51A5A46662E94053B98BAA557AF35A74E05411230C6B'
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
