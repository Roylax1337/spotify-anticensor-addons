# AntiCensor short PowerShell bootstrap. Safe to invoke with: irm <URL> | iex
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

  $installerUrl = 'https://raw.githubusercontent.com/Roylax1337/spotify-anticensor-addons/6bea4f334bc2d1c41ce4fc39887c725c6762df49/tools/install.ps1'
  $installerSha256 = '83CEFB5E3E4711A56AF807C545BF09FE8B70BD00C58ED6491BB543B4AED078E7'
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
