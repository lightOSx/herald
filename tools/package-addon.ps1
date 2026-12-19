# Builds a CurseForge-ready zip of one addon: dist\<Addon>-<Version>.zip
# Same shape as the accepted Herald-0.5.1.zip: a folder entry "<Addon>/" first, then
# "<Addon>/<file>" entries with forward slashes (Compress-Archive in PowerShell 5.1 writes
# backslashes and no folder entry; CurseForge refused that with "failed to verify archive").
# Only the .toc and the files it lists go in, so test builds and notes never ship.
#   powershell -File tools\package-addon.ps1 ctaEnrichment
param([Parameter(Mandatory = $true)][string]$Addon)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$src = Join-Path $repo "addon\$Addon"
$toc = Join-Path $src "$Addon.toc"
if (-not (Test-Path $toc)) { throw "No $Addon.toc in $src" }

$lines = Get-Content $toc
$version = ($lines | Where-Object { $_ -match '^## Version:\s*(.+)$' } | ForEach-Object { $Matches[1].Trim() } | Select-Object -First 1)
if (-not $version) { throw "No ## Version in $Addon.toc" }
$files = @("$Addon.toc") + ($lines | Where-Object { $_ -and $_ -notmatch '^\s*#' } | ForEach-Object { $_.Trim() })
foreach ($f in $files) {
    if (-not (Test-Path (Join-Path $src $f))) { throw "$Addon.toc lists $f, which doesn't exist" }
}

$dist = Join-Path $repo 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$out = Join-Path $dist "$Addon-$version.zip"
Remove-Item $out -Force -ErrorAction SilentlyContinue

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open($out, 'Create')
try {
    [void]$zip.CreateEntry("$Addon/")
    foreach ($f in $files) {
        $entry = "$Addon/" + ($f -replace '\\', '/')
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $src $f), $entry, 'Optimal')
    }
}
finally {
    $zip.Dispose()
}

$check = [IO.Compression.ZipFile]::OpenRead($out)
$check.Entries | ForEach-Object { '{0}  {1}' -f $_.FullName, $_.Length }
$check.Dispose()
"Built $out"
