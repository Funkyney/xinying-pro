param([switch]$Execute, [ValidateSet('original', 'home-quick', 'manual-overlap', 'history-cards')][string]$Candidate = 'original')
$ErrorActionPreference = 'Stop'
$repoRoot = 'C:\Users\liam\Documents\Seedance导演\xinying-director'
$sourceRoot = Join-Path $repoRoot 'test-results\local-floating-replacement-metadata-20261213\win-unpacked'
$installRoot = 'C:\Users\liam\AppData\Local\Programs\xinying-director'
$evidenceRoot = Join-Path $repoRoot 'artifacts\local-ui-replacement-20261213'
$manifestFile = Join-Path $repoRoot 'test-results\local-floating-replacement-metadata-20261213\normal-package-manifest.json'
if ($Candidate -eq 'home-quick') {
  $sourceRoot = Join-Path $repoRoot 'test-results\local-floating-home-quick-20261213\win-unpacked'
  $evidenceRoot = Join-Path $repoRoot 'artifacts\local-home-quick-replacement-20261213'
  $manifestFile = Join-Path $repoRoot 'test-results\local-floating-home-quick-20261213\normal-package-manifest.json'
}
if ($Candidate -eq 'manual-overlap') {
  $sourceRoot = Join-Path $repoRoot 'test-results\local-floating-manual-overlap-20261213\win-unpacked'
  $evidenceRoot = Join-Path $repoRoot 'artifacts\local-manual-overlap-replacement-20261213'
  $manifestFile = Join-Path $repoRoot 'test-results\local-floating-manual-overlap-20261213\normal-package-manifest.json'
}
if ($Candidate -eq 'history-cards') {
  $sourceRoot = Join-Path $repoRoot 'test-results\local-floating-history-cards-20261214\win-unpacked'
  $evidenceRoot = Join-Path $repoRoot 'artifacts\local-history-cards-replacement-20261214'
  $manifestFile = Join-Path $repoRoot 'test-results\local-floating-history-cards-20261214\normal-package-manifest.json'
}
function Assert-OrdinaryPath([string]$Path, [bool]$Directory) {
  $item = Get-Item -LiteralPath $Path -Force
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw "Linked path rejected: $Path" }
  if ($item.PSIsContainer -ne $Directory) { throw "Unexpected target kind: $Path" }
  if ([IO.Path]::GetFullPath($item.FullName).TrimEnd('\') -ne [IO.Path]::GetFullPath($Path).TrimEnd('\')) { throw 'Resolved path differs' }
}
Assert-OrdinaryPath $sourceRoot $true
Assert-OrdinaryPath $installRoot $true
Assert-OrdinaryPath $evidenceRoot $true
Assert-OrdinaryPath $manifestFile $false
$packageManifest = Get-Content -LiteralPath $manifestFile -Raw | ConvertFrom-Json
if (-not $packageManifest.staticChecksPassed -or -not $packageManifest.normalUserDataProfile -or $packageManifest.previewBootstrap) { throw 'Package is not verified for normal startup' }
if ($packageManifest.appId -ne 'com.liambao.xinyingdirector' -or $packageManifest.main -ne 'dist-electron/main/main.js') { throw 'Wrong application identity' }
if ((Get-FileHash -LiteralPath (Join-Path $sourceRoot 'resources\app.asar') -Algorithm SHA256).Hash.ToLowerInvariant() -ne $packageManifest.asarSha256) { throw 'Package archive changed' }
if ((Get-FileHash -LiteralPath (Join-Path $sourceRoot '心影Pro.exe') -Algorithm SHA256).Hash.ToLowerInvariant() -ne $packageManifest.exeSha256) { throw 'Package executable changed' }
$sourceVersion = (Get-Item -LiteralPath (Join-Path $sourceRoot '心影Pro.exe')).VersionInfo
$installedVersion = (Get-Item -LiteralPath (Join-Path $installRoot '心影Pro.exe')).VersionInfo
if ($sourceVersion.ProductName -ne '心影Pro' -or $sourceVersion.FileVersion -ne $packageManifest.version) { throw 'Executable is not carrying the real product identity/version' }
if ($sourceVersion.ProductVersion -ne $installedVersion.ProductVersion) { throw 'Executable product version differs from installed version' }
$runtimeReportPath = Join-Path $evidenceRoot 'independent-runtime-comparison.json'
Assert-OrdinaryPath $runtimeReportPath $false
$runtimeReport = Get-Content -LiteralPath $runtimeReportPath -Raw | ConvertFrom-Json
if (-not $runtimeReport.allOtherRuntimeFilesIdentical -or @($runtimeReport.unexpectedDifferences).Count -ne 0) { throw 'Unreviewed runtime changes; installation stopped' }
if ($runtimeReport.sourceRoot -ne $sourceRoot -or $runtimeReport.installRoot -ne $installRoot) { throw 'Runtime comparison targets differ' }
if ($runtimeReport.sourceExeSha256 -ne $packageManifest.exeSha256 -or $runtimeReport.sourceAsarSha256 -ne $packageManifest.asarSha256) { throw 'Runtime comparison is for another candidate' }
$liveProcesses = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($installRoot + '\', [StringComparison]::OrdinalIgnoreCase) })
if ($liveProcesses.Count -gt 0) { throw 'The exact installed application is still running; no overwrite attempted' }
$sourceItems = @(Get-ChildItem -LiteralPath $sourceRoot -Force -Recurse)
if (@($sourceItems | Where-Object { ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 }).Count) { throw 'Linked source rejected' }
$sourceFiles = @($sourceItems | Where-Object { -not $_.PSIsContainer -and $_.FullName.Substring($sourceRoot.Length + 1) -in @('心影Pro.exe', 'resources\app.asar') })
if ($sourceFiles.Count -ne 2) { throw 'The explicit two-file deployment set differs' }
$changes = @()
$same = 0
foreach ($file in $sourceFiles) {
  $relative = $file.FullName.Substring($sourceRoot.Length + 1)
  if ($relative -match '(^|\\)(\.xinying|user-data|userData|Local State|Cookies|xinying-pro-pure-mcp-local-preview)(\\|$)') { throw "Profile-like package entry rejected: $relative" }
  $destination = [IO.Path]::GetFullPath((Join-Path $installRoot $relative))
  if (-not $destination.StartsWith($installRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Destination escapes the exact installation directory' }
  $parent = Split-Path -Parent $destination
  while ($parent.Length -ge $installRoot.Length) {
    if (Test-Path -LiteralPath $parent) { Assert-OrdinaryPath $parent $true }
    if ($parent -eq $installRoot) { break }
    $parent = Split-Path -Parent $parent
  }
  $newHash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  $oldHash = $null
  if (Test-Path -LiteralPath $destination) {
    Assert-OrdinaryPath $destination $false
    $oldHash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  if ($newHash -eq $oldHash) { $same++; continue }
  $changes += [pscustomobject]@{ path = $relative; previousSha256 = $oldHash; installedSha256 = $newHash }
}
if (-not $Execute) {
  [pscustomobject]@{ readOnly = $true; changedFiles = $changes.Count; identicalFiles = $same; profileReadOrCopied = $false; installed = $false } | ConvertTo-Json
  exit 0
}
$backupRoot = Join-Path $evidenceRoot ('program-backup-' + [Guid]::NewGuid().ToString('N'))
if (-not $backupRoot.StartsWith($evidenceRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Backup path escapes evidence directory' }
$null = New-Item -ItemType Directory -Path $backupRoot
$deployment = [ordered]@{ state = 'backing-up'; startedAt = [DateTimeOffset]::Now.ToString('o'); installation = $installRoot; backup = $backupRoot; changedFiles = $changes; identicalFiles = $same; profileReadOrCopied = $false; deletedFiles = 0; published = $false; versionChanged = $false }
$deploymentFile = Join-Path $backupRoot 'deployment.json'
function Save-Deployment { $deployment | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $deploymentFile -Encoding UTF8 }
Save-Deployment
foreach ($change in $changes) {
  if (-not $change.previousSha256) { continue }
  $original = Join-Path $installRoot $change.path
  $backup = Join-Path $backupRoot ('files\' + $change.path)
  $null = New-Item -ItemType Directory -Path (Split-Path -Parent $backup) -Force
  Copy-Item -LiteralPath $original -Destination $backup
  if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash.ToLowerInvariant() -ne $change.previousSha256) { throw 'Backup hash mismatch; installation unchanged' }
}
$deployment.state = 'backup-verified'
Save-Deployment
$liveProcesses = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($installRoot + '\', [StringComparison]::OrdinalIgnoreCase) })
if ($liveProcesses.Count -gt 0) { throw 'Application reopened during backup; no overwrite attempted' }
$deployment.state = 'copying'
Save-Deployment
foreach ($change in $changes) {
  $destination = Join-Path $installRoot $change.path
  $null = New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force
  Copy-Item -LiteralPath (Join-Path $sourceRoot $change.path) -Destination $destination -Force
  if ((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant() -ne $change.installedSha256) { throw 'Installed file verification failed; backup retained' }
}
$deployment.state = 'installed-and-hash-verified'
$deployment.finishedAt = [DateTimeOffset]::Now.ToString('o')
Save-Deployment
[pscustomobject]@{ installed = $true; changedFiles = $changes.Count; identicalFiles = $same; backup = $backupRoot; existingUninstallerAndUpdateConfigRetained = $true; profileReadOrCopied = $false; deletedFiles = 0; launched = $false; published = $false } | ConvertTo-Json
