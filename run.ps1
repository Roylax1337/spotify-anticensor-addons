# AntiCensor short PowerShell bootstrap. Safe to invoke with: irm <URL> | iex
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

  $installerUrl = 'https://raw.githubusercontent.com/Roylax1337/spotify-anticensor-addons/ee618e41b3e2512729c3b94510e19b1caa7d9f1b/tools/install.ps1'
  $installerSha256 = 'BE72F87FEC7324F807D0C25CEDF6DD1E97DE3DB31158E740BC86516D450D95A7'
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
