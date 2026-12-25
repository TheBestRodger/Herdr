[CmdletBinding()]
param([string]$Revision = 'HEAD')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = git -C $root rev-parse --verify --end-of-options "$Revision^{tree}"
if ($LASTEXITCODE -ne 0) { throw "Cannot resolve Git revision $Revision" }
$payload = @('install.ps1', 'layouts/herdr-ru-en.json', 'layouts/herdr-ru-en.png', 'mods', 'LICENSE', 'NOTICE', 'README.md', 'RECIPE.md')
# Older releases may not have the Night Run theme.
$payload += @(git -C $root ls-tree --name-only $source -- themes)
if ($LASTEXITCODE -ne 0) { throw "Cannot list the assets in $Revision" }
# Bootstrap missing Windows shortcuts when installing before Herdr's first launch.
$payload += @(git -C $root ls-tree -r --name-only $source -- scripts/windows |
    Where-Object { $_ -match '^scripts/windows/(release\.psd1|keys-[\d.]+\.json)$' })
if ($LASTEXITCODE -ne 0) { throw "Cannot list the Windows keymap in $Revision" }
$target = Join-Path $root 'Herdr-RU-EN-portable.zip'
$pending = Join-Path $root ('.' + [guid]::NewGuid().ToString('N') + '.tmp')
try {
    # Archive the tree with a fixed ZIP timestamp so the same files produce the same release.
    git -C $root -c core.autocrlf=false archive --format=zip -9 --mtime=2000-01-01T00:00:00Z "--output=$pending" $source -- @payload
    if ($LASTEXITCODE -ne 0) { throw "Cannot archive $Revision" }
    if ([IO.File]::Exists($target)) { [IO.File]::Replace($pending, $target, [NullString]::Value) }
    else { [IO.File]::Move($pending, $target) }
}
finally {
    if ([IO.File]::Exists($pending)) { [IO.File]::Delete($pending) }
}
