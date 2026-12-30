# Run on Windows after npm run app:build. Reads the packages without running an installer.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
$release = Join-Path $root 'src-tauri\target\release'
$exe = Get-Item -LiteralPath (Join-Path $release 'asset-engine.exe')
$msi = Get-Item -LiteralPath (Join-Path $release "bundle\msi\Asset Engine_${version}_x64_en-US.msi")
$setup = Get-Item -LiteralPath (Join-Path $release "bundle\nsis\Asset Engine_${version}_x64-setup.exe")
$nsis = Get-Content -Raw -LiteralPath (Join-Path $release 'nsis\x64\installer.nsi')
$files = @(Get-ChildItem -LiteralPath (Join-Path $root 'worker\asset_worker') -File -Recurse -Filter *.py)
$files += Get-Item -LiteralPath (Join-Path $root 'worker\requirements.txt')
foreach ($file in $files) {
    $path = $file.FullName.Substring($root.Length + 1)
    $staged = Join-Path $release $path
    if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $staged).Hash) {
        throw "Staged file differs from source at $path"
    }
    if (-not $nsis.Contains('"/oname=' + $path + '"')) {
        throw "NSIS file list omits $path"
    }
}
Write-Output "PASS - $($files.Count) staged worker files match the source hashes and appear in the NSIS script"

$installer = New-Object -ComObject WindowsInstaller.Installer
$db = $installer.OpenDatabase($msi.FullName, 0)
$view = $db.OpenView('SELECT `FileName`, `FileSize` FROM `File`')
$view.Execute()
$actual = @()
try {
    while ($row = $view.Fetch()) {
        $actual += ($row.StringData(1) -split '\|')[-1] + ' ' + $row.IntegerData(2)
    }
} finally {
    $view.Close()
}
$expected = @($files + $exe | ForEach-Object { $_.Name + ' ' + $_.Length })
$diff = Compare-Object -ReferenceObject $expected -DifferenceObject $actual
if ($diff) {
    throw "MSI file names or sizes do not match the release files. $($diff | Out-String)"
}
Write-Output "PASS - MSI contains the expected application binary and worker file names and sizes"
# Tauri patches and then restores the EXE after the last bundle, changing its timestamp.
# Compare each installer to its own build inputs instead.
$inputs = @($files) + @(Get-Item -LiteralPath (Join-Path $root 'dist\index.html'))
$inputs += Get-Item -LiteralPath (Join-Path $release 'asset-engine.d')
foreach ($bundle in @($msi, $setup)) {
    $scriptPath = if ($bundle.Extension -eq '.msi') { 'wix\x64\main.wxs' } else { 'nsis\x64\installer.nsi' }
    $script = Get-Item -LiteralPath (Join-Path $release $scriptPath)
    $latest = $inputs + $script | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
    if ($bundle.Length -eq 0 -or $bundle.LastWriteTimeUtc -lt $latest.LastWriteTimeUtc.AddSeconds(-2)) {
        throw "Empty or stale installer at $($bundle.FullName)"
    }
    Write-Output "$($bundle.Name)  SHA256  $((Get-FileHash -LiteralPath $bundle.FullName).Hash)"
}
