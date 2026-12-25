[CmdletBinding()]
param(
    [string]$Revision = 'HEAD',
    [string]$AssetDirectory,
    [string]$IsccPath,
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $root 'releases' }
if (-not $IsccPath) {
    $compiler = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    $IsccPath = if ($compiler) { $compiler.Source } else { "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" }
}
if (-not (Test-Path -LiteralPath $IsccPath -PathType Leaf)) { throw 'Pass -IsccPath with the path to the Inno Setup 6 compiler (ISCC.exe).' }
if ($AssetDirectory) { $AssetDirectory = (Resolve-Path -LiteralPath $AssetDirectory).Path }

$tree = git -C $root rev-parse --verify --end-of-options "$Revision^{tree}"
if ($LASTEXITCODE) { throw "Cannot resolve Git revision $Revision" }
$output = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory))
$stage = [IO.Directory]::CreateDirectory((Join-Path $output.FullName ('.herdr-build-' + [guid]::NewGuid().ToString('N'))))

function Get-ReleaseArchive([string]$Product, [string]$Version, [string]$Name, [string]$SHA256) {
    if ($AssetDirectory) {
        $file = Join-Path $AssetDirectory $Name
    } else {
        $file = Join-Path $stage.FullName $Name
        $url = "https://releases.herdr.dev/$Product/$Version/$Name"
        & curl.exe --fail --location --silent --show-error --retry 2 --connect-timeout 15 --max-time 300 --output $file $url
        if ($LASTEXITCODE) { throw "Cannot download $url" }
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $SHA256) { throw "SHA-256 mismatch for $Name" }
    return $file
}

try {
    $source = [IO.Directory]::CreateDirectory((Join-Path $stage.FullName 'source')).FullName
    $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
    $files = @('install.ps1', 'layouts/herdr-ru-en.json', 'layouts/herdr-ru-en.png', 'mods', 'LICENSE', 'NOTICE', 'INSTALL-RU.txt', 'scripts/windows')
    # Keep revisions from before layout themes buildable.
    $files += @(git -C $root ls-tree --name-only $tree -- themes)
    if ($LASTEXITCODE -ne 0) { throw "Cannot list the themes in $Revision" }
    # Stream git archive directly into tar without writing an intermediate source.zip.
    $archiveCmd = 'git -C "' + $root + '" -c core.autocrlf=false archive --format=tar ' + $tree + ' -- ' +
        (($files | ForEach-Object { '"' + $_ + '"' }) -join ' ') + ' | "' + $tar + '" -xf - -C "' + $source + '"'
    & cmd.exe /d /c $archiveCmd
    if ($LASTEXITCODE) { throw "Cannot archive release sources from $Revision" }
    $windows = Join-Path $source 'scripts\windows'
    $release = Import-PowerShellDataFile -LiteralPath (Join-Path $windows 'release.psd1')

    $app = Get-ReleaseArchive 'app' $release.AppVersion 'herdr-app-windows-x86_64.tar.gz' $release.AppSHA256
    $core = Get-ReleaseArchive 'core' $release.CoreVersion 'herdr-core-windows-x86_64.zip' $release.CoreSHA256
    & $tar -xf $app -C $stage.FullName
    if ($LASTEXITCODE) { throw 'Cannot unpack Herdr App' }
    $coreDir = [IO.Directory]::CreateDirectory((Join-Path $stage.FullName 'herdr-core'))
    & $tar -xf $core -C $coreDir.FullName
    if ($LASTEXITCODE) { throw 'Cannot unpack Herdr Core' }

    # Herdr reads keys.json as the complete keymap. Seed its Windows defaults before merging the mod bindings.
    $profileDir = [IO.Directory]::CreateDirectory((Join-Path $stage.FullName 'profile'))
    Copy-Item -LiteralPath (Join-Path $windows "keys-$($release.AppVersion).json") -Destination (Join-Path $profileDir.FullName 'keys.json')
    & (Join-Path $source 'install.ps1') -AppHome $profileDir.FullName
    & $IsccPath /Q "/DReleaseVersion=$($release.Version)" "/DPayload=$($stage.FullName)" "/O$($stage.FullName)" (Join-Path $windows 'setup.iss')
    if ($LASTEXITCODE) { throw 'Cannot compile the Windows installer' }

    $setup = Join-Path $stage.FullName 'Herdr-RU-EN-Setup.exe'
    $sums = Join-Path $stage.FullName 'SHA256SUMS.txt'
    $setupHash = (Get-FileHash -LiteralPath $setup).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText($sums, "$setupHash  Herdr-RU-EN-Setup.exe`r`n", [Text.Encoding]::ASCII)
    $name = "Herdr-RU-EN-$($release.Version)-windows-x64.zip"
    $zip = Join-Path $stage.FullName $name
    Compress-Archive -LiteralPath @($setup, (Join-Path $source 'INSTALL-RU.txt'), $sums) -DestinationPath $zip -CompressionLevel NoCompression
    $target = Join-Path $output.FullName $name
    if ([IO.File]::Exists($target)) { [IO.File]::Replace($zip, $target, [NullString]::Value) }
    else { [IO.File]::Move($zip, $target) }
    Get-FileHash -LiteralPath $target
}
finally {
    if ($stage.Parent.FullName -eq $output.FullName -and $stage.Name -match '^\.herdr-build-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $stage.FullName -Recurse -Force
    }
}
