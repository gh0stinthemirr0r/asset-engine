# Build a distribution from the existing x64 Tauri output. Does not rebuild the application.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$release = Join-Path $root 'src-tauri\target\release'
$exe = Get-Item -LiteralPath (Join-Path $release 'asset-engine.exe')
if ($exe.VersionInfo.ProductVersion -ne $version) {
    throw "Expected Asset Engine $version. Run npm run app:build first."
}
& (Join-Path $root 'tests\windows-bundles.ps1')

# Only stage files selected for distribution. A developer's runtime, credentials,
# logs, compiled bytecode and other model files must stay out of the archive.
$inputs = [ordered]@{
    'asset-engine.exe' = $exe.FullName
    'README.txt' = Join-Path $root 'docs\PORTABLE.txt'
    'LICENSE' = Join-Path $root 'LICENSE'
    'THIRD-PARTY-NOTICES.txt' = Join-Path $root 'THIRD-PARTY-NOTICES.txt'
    'worker/requirements.txt' = Join-Path $release 'worker\requirements.txt'
}
$modules = Get-ChildItem -LiteralPath (Join-Path $root 'worker\asset_worker') -File -Filter *.py -Recurse
foreach ($module in ($modules | Sort-Object FullName)) {
    $relative = $module.FullName.Substring($root.Length + 1).Replace('\', '/')
    $inputs[$relative] = Join-Path $release $relative
}
foreach ($file in $inputs.Values) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing package input $file" }
}
$out = Join-Path $root "releases\$version\github"
[void][IO.Directory]::CreateDirectory($out)
$stem = "Asset-Engine_${version}_x64"
$portable = Join-Path $out "$stem-portable.zip"
$stream = [IO.File]::Create($portable)
try {
    $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($pair in $inputs.GetEnumerator()) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $pair.Value, $pair.Key)
        }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }

$archive = [IO.Compression.ZipFile]::OpenRead($portable)
try {
    if ($archive.Entries.Count -ne $inputs.Count) { throw 'Unexpected portable ZIP file count' }
    foreach ($pair in $inputs.GetEnumerator()) {
        $entry = $archive.GetEntry($pair.Key)
        if (!$entry) { throw "Missing ZIP entry $($pair.Key)" }
        $stream = $entry.Open()
        try {
            $actual = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
        } finally { $stream.Dispose() }
        if ($actual -ne (Get-FileHash -LiteralPath $pair.Value -Algorithm SHA256).Hash) {
            throw "ZIP verification failed for $($pair.Key)"
        }
    }
} finally { $archive.Dispose() }
Write-Output "PASS - Verified all $($inputs.Count) files inside the portable ZIP"

$copies = [ordered]@{
    "$stem-setup.exe" = Join-Path $release "bundle\nsis\Asset Engine_${version}_x64-setup.exe"
    "${stem}_en-US.msi" = Join-Path $release "bundle\msi\Asset Engine_${version}_x64_en-US.msi"
    'THIRD-PARTY-NOTICES.txt' = $inputs['THIRD-PARTY-NOTICES.txt']
}
foreach ($pair in $copies.GetEnumerator()) {
    $dest = Join-Path $out $pair.Key
    Copy-Item -LiteralPath $pair.Value -Destination $dest
    if ((Get-FileHash -LiteralPath $pair.Value).Hash -ne (Get-FileHash -LiteralPath $dest).Hash) {
        throw "Copy verification failed for $dest"
    }
}
$sums = foreach ($name in (@([IO.Path]::GetFileName($portable)) + @($copies.Keys))) {
    (Get-FileHash -LiteralPath (Join-Path $out $name) -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + $name
}
$sums | Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS.txt') -Encoding ascii
Write-Output "Release files written to $out"
