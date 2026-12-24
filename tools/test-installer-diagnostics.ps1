$ErrorActionPreference = 'Stop'
$installerPath = Join-Path $PSScriptRoot 'install.ps1'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($installerPath, [ref]$tokens, [ref]$errors)
if ($errors.Count -gt 0) {
  $errors | Format-List | Out-String | Write-Host
  throw 'Installer PowerShell syntax is invalid.'
}

$functionNames = @('Get-RobocopyExitSummary','Get-RobocopyWin32Hint','Get-RobocopyDiagnostics')

$parameterNames = @($ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath })
if ($parameterNames -notcontains 'NoBackup') {
  throw 'Installer is missing the explicit -NoBackup option.'
}
$installerText = [IO.File]::ReadAllText($installerPath)
if ($installerText -notmatch '(?s)if\s*\(\$NoBackup\)\s*\{\s*Warn[^}]*\}\s*else\s*\{\s*\$storeBackup\s*=\s*Backup-StoreSpotify') {
  throw 'The -NoBackup branch must skip Store data backup while the default branch keeps it.'
}
if ($installerText -match "'/TEE'") {
  throw 'Robocopy verbose file output must stay in the local log, not flood the PowerShell console.'
}
if ($installerText -notmatch "'/UNILOG\+:\\\$log'") {
  throw 'Robocopy must retain its full local diagnostic log.'
}

foreach ($name in $functionNames) {
  $nodes = @($ast.FindAll({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name
  }, $true))
  if ($nodes.Count -ne 1) { throw "Expected exactly one function named $name." }
  Invoke-Expression $nodes[0].Extent.Text
}

$copiedFlag = Get-RobocopyExitSummary 1
$failedFlag = Get-RobocopyExitSummary 8
$combined = Get-RobocopyExitSummary 9
if ($combined -ne ($copiedFlag + '; ' + $failedFlag)) {
  throw "Robocopy exit code 9 was not decoded as flags 1 + 8: $combined"
}

$copySummary = Get-RobocopyExitSummary 1
$verifySummary = Get-RobocopyExitSummary 1 -ListingOnly
if ($copySummary -eq $verifySummary) {
  throw 'Read-only verification status must not be described as a completed copy.'
}

$fatalSummary = Get-RobocopyExitSummary 16
if ($fatalSummary -eq (Get-RobocopyExitSummary 999)) {
  throw 'Robocopy fatal exit code 16 must have an explicit diagnostic.'
}

$lockedHint = Get-RobocopyWin32Hint 32
if ($lockedHint -eq (Get-RobocopyWin32Hint 999)) { throw 'Win32 error 32 hint is missing.' }

$accessHint = Get-RobocopyWin32Hint 5
if ($accessHint -eq (Get-RobocopyWin32Hint 999)) { throw 'Win32 error 5 hint is missing.' }

$spaceHint = Get-RobocopyWin32Hint 112
if ($spaceHint -eq (Get-RobocopyWin32Hint 999)) { throw 'Win32 error 112 hint is missing.' }

$testLog = Join-Path $env:TEMP ('AntiCensor-Robocopy-test-' + [guid]::NewGuid().ToString('N') + '.log')
try {
  $russianErrorWord = -join [char[]]@(0x041E,0x0428,0x0418,0x0411,0x041A,0x0410)
  [IO.File]::WriteAllLines($testLog, [string[]]@(
    'ERROR 32 (0x00000020) Copying File C:\Source\LocalState\prefs.db',
    'The process cannot access the file because it is being used by another process.',
    'ERROR 5 (0x00000005) Copying File C:\Source\LocalState\blocked.dat',
    'Access is denied.',
    ($russianErrorWord + ' 123 (0x0000007B) Copying File C:\Source\LocalState\invalid-name.dat'),
    '               Total    Copied   Skipped  Mismatch    FAILED    Extras'
  ), [Text.Encoding]::Unicode)

  $diagnostics = Get-RobocopyDiagnostics $testLog
  if ($diagnostics.Win32Codes -notcontains 32 -or $diagnostics.Win32Codes -notcontains 5 -or $diagnostics.Win32Codes -notcontains 123) {
    throw 'Robocopy diagnostic parser did not collect native error codes.'
  }
  $errorText = $diagnostics.ErrorLines -join [Environment]::NewLine
  if ($errorText -notmatch 'prefs\.db' -or $errorText -notmatch 'being used by another process') {
    throw 'Robocopy diagnostic parser did not preserve the error line and its context.'
  }
} finally {
  Remove-Item -LiteralPath $testLog -Force -ErrorAction SilentlyContinue
}

$copyRoot = Join-Path $env:TEMP ('AntiCensor Robocopy Test-' + [guid]::NewGuid().ToString('N'))
$copySource = Join-Path $copyRoot 'source'
$copyTarget = Join-Path $copyRoot 'backup'
$copyLog = Join-Path $copyRoot 'robocopy.log'
try {
  New-Item -ItemType Directory -Path $copySource -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $copySource 'sample.txt') -Value 'AntiCensor backup smoke test' -Encoding ASCII

  $copyOptions = @('/E','/COPY:DAT','/DCOPY:DAT','/XJ','/XJD','/XJF','/NP','/FP',"/UNILOG+:$copyLog",'/R:0','/W:0')
  & robocopy.exe $copySource $copyTarget @copyOptions | Out-Host
  $copyCode = $LASTEXITCODE
  if ($copyCode -ge 8) { throw "Robocopy smoke copy failed with code $copyCode." }
  if (-not (Test-Path -LiteralPath $copyLog -PathType Leaf)) { throw 'Robocopy did not write its local diagnostic log without /TEE.' }
  if (-not (Test-Path -LiteralPath (Join-Path $copyTarget 'sample.txt') -PathType Leaf)) {
    throw 'Robocopy smoke copy did not create the destination file.'
  }

  $verifyOptions = $copyOptions + @('/L')
  & robocopy.exe $copySource $copyTarget @verifyOptions | Out-Host
  $verifyCode = $LASTEXITCODE
  if (($verifyCode -ge 8) -or (($verifyCode -band 1) -ne 0) -or (($verifyCode -band 4) -ne 0)) {
    throw "Robocopy smoke verification failed with code $verifyCode."
  }
} finally {
  Remove-Item -LiteralPath $copyRoot -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host 'Robocopy diagnostic tests passed.'
