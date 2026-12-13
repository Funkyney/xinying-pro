param([switch]$Execute, [switch]$ModelsAdaptation)
$ErrorActionPreference = 'Stop'
$repoRoot = 'C:\Users\liam\Documents\Seedance导演\xinying-director'
$sourceRoot = Join-Path $repoRoot 'test-results\local-models-covers-replacement-20261214\win-unpacked'
$installRoot = 'C:\Users\liam\AppData\Local\Programs\xinying-director'
$evidenceRoot = Join-Path $repoRoot 'artifacts\local-models-covers-replacement-20261214'
$manifestPath = Join-Path $repoRoot 'test-results\local-models-covers-replacement-20261214\normal-package-manifest.json'
$auditScript = Join-Path $repoRoot 'scripts\packaging\audit-models-covers-runtime.mjs'
$targets = @('心影Pro.exe', 'resources\app.asar')
if ($ModelsAdaptation) {
  $sourceRoot = Join-Path $repoRoot 'test-results\local-models-adaptation-replacement-20261214\win-unpacked'
  $evidenceRoot = Join-Path $repoRoot 'artifacts\local-models-adaptation-replacement-20261214'
  $manifestPath = Join-Path $repoRoot 'test-results\local-models-adaptation-replacement-20261214\normal-package-manifest.json'
}

function Assert-Ordinary([string]$Target, [bool]$Directory) {
  $item = Get-Item -LiteralPath $Target -Force
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $item.PSIsContainer -ne $Directory) { throw "Linked or unexpected program target: $Target" }
  $resolved = (Resolve-Path -LiteralPath $Target).ProviderPath
  if (-not [String]::Equals([IO.Path]::GetFullPath($resolved).TrimEnd('\'), [IO.Path]::GetFullPath($Target).TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)) { throw 'Resolved program target differs' }
}
function Assert-Closed {
  $live = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($installRoot + '\', [StringComparison]::OrdinalIgnoreCase) })
  if ($live.Count) { throw '正式版仍在运行；请保存并正常退出。未强退或覆盖程序。' }
}
function Hash([string]$Target) { Assert-Ordinary $Target $false; return (Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash.ToLowerInvariant() }
function Assert-Child([string]$Parent, [string]$Target) {
  $full = [IO.Path]::GetFullPath($Target)
  if (-not $full.StartsWith([IO.Path]::GetFullPath($Parent).TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Program path escaped the explicit root' }
  $directory = Split-Path -Parent $full
  while ($directory.Length -ge $Parent.Length) {
    if (Test-Path -LiteralPath $directory) { Assert-Ordinary $directory $true }
    if ([String]::Equals($directory, $Parent, [StringComparison]::OrdinalIgnoreCase)) { break }
    $directory = Split-Path -Parent $directory
  }
}
function Fresh-Audit {
  # This independent audit reads only allowlisted program/runtime files. Never
  # use a prior report as permission to overwrite a changed installation.
  if ($ModelsAdaptation) { $raw = & node $auditScript --verify --models-adaptation }
  else { $raw = & node $auditScript --verify }
  if ($LASTEXITCODE -ne 0) { throw 'Fresh independent runtime audit failed; installation unchanged' }
  $result = ($raw -join "`n") | ConvertFrom-Json
  if (-not $result.allOtherRuntimeFilesIdentical -or -not $result.reportPath) { throw 'Incomplete independent runtime comparison' }
  $reportFile = [IO.Path]::GetFullPath((Join-Path $repoRoot $result.reportPath))
  Assert-Child $evidenceRoot $reportFile; Assert-Ordinary $reportFile $false
  $report = Get-Content -LiteralPath $reportFile -Raw | ConvertFrom-Json
  if (-not $report.allOtherRuntimeFilesIdentical -or @($report.unexpectedDifferences).Count -ne 0) { throw 'Unreviewed runtime difference' }
  if ($report.sourceRoot -ne $sourceRoot -or $report.installRoot -ne $installRoot) { throw 'Runtime comparison target mismatch' }
  if ($report.manifestSha256 -ne $manifestHash) { throw 'Runtime comparison manifest changed' }
  if ($report.sourceExeSha256 -ne $manifest.exeSha256 -or $report.sourceAsarSha256 -ne $manifest.asarSha256) { throw 'Runtime comparison refers to another candidate' }
  return [pscustomobject]@{ path = $reportFile; value = $report }
}

foreach ($directory in @($repoRoot, $sourceRoot, $installRoot)) { Assert-Ordinary $directory $true }
if (-not (Test-Path -LiteralPath $evidenceRoot)) {
  $artifactParent = Join-Path $repoRoot 'artifacts'
  Assert-Ordinary $artifactParent $true; Assert-Child $artifactParent $evidenceRoot
  $null = New-Item -ItemType Directory -Path $evidenceRoot
}
Assert-Ordinary $evidenceRoot $true
Assert-Ordinary $manifestPath $false; Assert-Ordinary $auditScript $false
Assert-Closed
$manifestHash = Hash $manifestPath
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if (-not $manifest.staticChecksPassed -or -not $manifest.normalUserDataProfile -or $manifest.previewBootstrap -or $manifest.appId -ne 'com.liambao.xinyingdirector' -or $manifest.productName -ne '心影Pro' -or $manifest.main -ne 'dist-electron/main/main.js') { throw 'Not a verified normal production-identity package' }
if ((Hash (Join-Path $sourceRoot '心影Pro.exe')) -ne $manifest.exeSha256 -or (Hash (Join-Path $sourceRoot 'resources\app.asar')) -ne $manifest.asarSha256) { throw 'Candidate content differs from the verified package manifest' }
$candidateVersion = (Get-Item -LiteralPath (Join-Path $sourceRoot '心影Pro.exe')).VersionInfo
$installedVersion = (Get-Item -LiteralPath (Join-Path $installRoot '心影Pro.exe')).VersionInfo
if ($candidateVersion.ProductName -ne '心影Pro' -or $candidateVersion.FileVersion -ne $manifest.version -or $candidateVersion.ProductVersion -ne $installedVersion.ProductVersion) { throw 'Unexpected product identity or version transition' }
$audit = Fresh-Audit
$changes = @()
foreach ($relative in $targets) {
  $source = Join-Path $sourceRoot $relative; $destination = Join-Path $installRoot $relative
  Assert-Child $sourceRoot $source; Assert-Child $installRoot $destination
  $old = Hash $destination; $new = Hash $source
  if ($old -ne $new) { $changes += [pscustomobject]@{ path = $relative; previousSha256 = $old; installedSha256 = $new } }
}
if (-not $Execute) {
  [pscustomobject]@{ readOnly = $true; changedFiles = $changes.Count; audit = $audit.path; profileReadOrCopied = $false; installed = $false } | ConvertTo-Json
  exit 0
}
$backupRoot = Join-Path $evidenceRoot ('program-backup-' + [Guid]::NewGuid().ToString('N'))
Assert-Child $evidenceRoot $backupRoot
$null = New-Item -ItemType Directory -Path $backupRoot
$deployment = [ordered]@{ schemaVersion = 1; state = 'backing-up'; startedAt = [DateTimeOffset]::Now.ToString('o'); installRoot = $installRoot; sourceRoot = $sourceRoot; backup = $backupRoot; changedFiles = $changes; initialRuntimeAudit = $audit.path; manifestSha256 = $manifestHash; profileReadOrCopied = $false; deletedFiles = 0; launched = $false; published = $false; versionChanged = $false }
$deploymentFile = Join-Path $backupRoot 'deployment.json'
function Save-Deployment { $deployment | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $deploymentFile -Encoding UTF8 }
Save-Deployment
foreach ($change in $changes) {
  $original = Join-Path $installRoot $change.path
  if ((Hash $original) -ne $change.previousSha256) { throw 'Installed file changed before backup; installation unchanged' }
  $backup = Join-Path $backupRoot ('files\' + $change.path); Assert-Child $backupRoot $backup
  $null = New-Item -ItemType Directory -Path (Split-Path -Parent $backup) -Force
  Copy-Item -LiteralPath $original -Destination $backup
  if ((Hash $backup) -ne $change.previousSha256) { throw 'Backup verification failed; installation unchanged' }
}
$deployment.state = 'backup-verified'; Save-Deployment
Assert-Closed
if ((Hash $manifestPath) -ne $manifestHash) { throw 'Manifest changed after backup' }
$finalAudit = Fresh-Audit
$deployment.finalPreCopyRuntimeAudit = $finalAudit.path; Save-Deployment
# Recheck both hashes and process state immediately before the bounded two-file
# copy; original uninstaller, updater, dependencies and all profiles stay put.
foreach ($change in $changes) {
  if ((Hash (Join-Path $sourceRoot $change.path)) -ne $change.installedSha256 -or (Hash (Join-Path $installRoot $change.path)) -ne $change.previousSha256) { throw 'Program content changed after audit; no overwrite attempted' }
}
Assert-Closed
$deployment.state = 'copying'; Save-Deployment
$copied = @()
try {
  foreach ($change in $changes) {
    Assert-Closed
    $destination = Join-Path $installRoot $change.path; Assert-Child $installRoot $destination
    Assert-Ordinary $destination $false
    $source = Join-Path $sourceRoot $change.path; Assert-Child $sourceRoot $source
    if ((Hash $source) -ne $change.installedSha256) { throw 'Candidate target changed immediately before copy' }
    # Include the in-progress target so a partial Copy-Item is restored too.
    $copied += $change
    Copy-Item -LiteralPath $source -Destination $destination -Force
    if ((Hash $destination) -ne $change.installedSha256) { throw 'Installed file verification failed' }
  }
  $postAudit = Fresh-Audit
  $deployment.postInstallRuntimeAudit = $postAudit.path
  $deployment.state = 'installed-and-hash-verified'
} catch {
  $deployment.state = 'copy-failed'; $deployment.failure = $_.Exception.Message; Save-Deployment
  # Recover only the exact files copied by this run, and only while the app is
  # still closed. Never force-terminate or remove user files to roll back.
  try {
    Assert-Closed
    foreach ($change in $copied) {
      Assert-Closed
      $backup = Join-Path $backupRoot ('files\' + $change.path)
      if ((Hash $backup) -ne $change.previousSha256) { throw 'Rollback backup hash mismatch' }
      $destination = Join-Path $installRoot $change.path; Assert-Child $installRoot $destination
      Assert-Ordinary $destination $false
      Copy-Item -LiteralPath $backup -Destination $destination -Force
      if ((Hash $destination) -ne $change.previousSha256) { throw 'Rollback file verification failed' }
    }
    $deployment.state = 'rolled-back-and-hash-verified'; Save-Deployment
  } catch { $deployment.state = 'rollback-needs-review'; $deployment.rollbackFailure = $_.Exception.Message; Save-Deployment }
  throw '本次替换未完成；已保留程序备份和部署报告，请核对报告后继续。'
}
$deployment.finishedAt = [DateTimeOffset]::Now.ToString('o'); Save-Deployment
[pscustomobject]@{ installed = $true; changedFiles = $changes.Count; backup = $backupRoot; report = $deploymentFile; postInstallAudit = $postAudit.path; profileReadOrCopied = $false; deletedFiles = 0; launched = $false; published = $false } | ConvertTo-Json
