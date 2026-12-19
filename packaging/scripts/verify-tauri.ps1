[CmdletBinding()]
param([string]$DistDirectory)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if (!$DistDirectory) { $DistDirectory = Join-Path $root 'dist' }
$version = (Select-String -LiteralPath (Join-Path $root 'Cargo.toml') -Pattern '^version = "([0-9]+\.[0-9]+\.[0-9]+)"$').Matches[0].Groups[1].Value
foreach ($file in 'package.json','package-lock.json','src-tauri/tauri.conf.json') {
    $json = Get-Content -Raw -LiteralPath (Join-Path $root "apps/tauri/$file") | ConvertFrom-Json -AsHashtable
    if ($json.version -cne $version) { throw "Version mismatch in $file" }
}
if (!(Test-Path -LiteralPath (Join-Path $root "docs/RELEASE_NOTES_$version.md") -PathType Leaf)) {
    throw "Missing release notes for $version"
}
$exe = Join-Path $root 'target/x86_64-pc-windows-msvc/release/dji4g-tauri.exe'
$expected = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
foreach ($name in "Dji4GPanel-$version.0-unsigned-development-only.msix",'dji4g-panel-windows-x64-portable.zip') {
    $path = Join-Path $DistDirectory $name
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    if ((Get-Content -LiteralPath "$path.sha256" -Raw).Trim() -cne "$hash  $name") {
        throw "Invalid checksum for $name"
    }
    $zip = [IO.Compression.ZipFile]::OpenRead($path)
    try {
        $entries = @($zip.Entries | Where-Object FullName -EQ 'dji4g-panel.exe')
        if ($entries.Count -ne 1) { throw "Expected exactly one main executable in $name" }
        $stream = $entries[0].Open()
        try { $actual = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)) }
        finally { $stream.Dispose() }
        if ($actual -cne $expected) { throw "Wrong desktop executable in $name" }
    } finally { $zip.Dispose() }
    Write-Output "Verified Tauri $version in $name"
}
