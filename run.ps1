# AntiCensor short PowerShell bootstrap. Safe to invoke with: irm <URL> | iex
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

  $installerUrl = 'https://raw.githubusercontent.com/Roylax1337/spotify-anticensor-addons/55980a2ad7a17b2e6263bcac0890d8104c12f77f/tools/install.ps1'
  $installerSha256 = '90F9134CB4109D555884440A4DBA62A51C64C1143C7D6FC09FE54D07BAE4BB2F'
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
