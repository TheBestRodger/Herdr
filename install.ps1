[CmdletBinding()]
param([string]$AppHome)

$ErrorActionPreference = 'Stop'
if (-not $AppHome) {
    if ($env:HERDR_APP_HOME) { $AppHome = $env:HERDR_APP_HOME }
    elseif ($env:XDG_CONFIG_HOME) { $AppHome = Join-Path $env:XDG_CONFIG_HOME 'herdr-app' }
    else { $AppHome = Join-Path $env:USERPROFILE '.config\herdr-app' }
}
$packageName = 'herdr-ru-en'
$modSource = Join-Path $PSScriptRoot "mods\$packageName"
$modTarget = Join-Path $AppHome "mods\$packageName"
$layouts = Join-Path $AppHome 'layouts'
$themes = Join-Path $AppHome 'themes'
$layoutName = "$packageName.json"
$manifest = Join-Path $modTarget 'mod.json'
$layoutTarget = Join-Path $layouts $layoutName
$themeName = 'herdr-night-run.json'
$themeSource = Join-Path $PSScriptRoot "themes\$themeName"
$themeTarget = Join-Path $themes $themeName

# Preserve another layout, mod or theme that happens to use our filename.
foreach ($file in @($manifest, $layoutTarget)) {
    if (Test-Path -LiteralPath $file) {
        $current = Get-Content -Raw -Encoding UTF8 -LiteralPath $file | ConvertFrom-Json
        if ($current.title -ne 'Herdr RU/EN') { throw "This name is in use: $file" }
    }
}
if ((Test-Path -LiteralPath $modTarget) -and -not (Test-Path -LiteralPath $manifest) -and
    @(Get-ChildItem -Force -LiteralPath $modTarget).Count -gt 0) {
    throw "A mod folder with this name already exists: $modTarget"
}
if ((Test-Path -LiteralPath $themeTarget) -and
    (Get-FileHash -LiteralPath $themeTarget).Hash -ne (Get-FileHash -LiteralPath $themeSource).Hash -and
    (-not (Test-Path -LiteralPath $layoutTarget) -or
     (Get-Content -Raw -Encoding UTF8 -LiteralPath $layoutTarget | ConvertFrom-Json).theme -ne 'herdr-night-run')) {
    throw "This theme name is in use: $themeTarget"
}

function Install-File([string]$Source, [string]$Target) {
    if ((Test-Path -LiteralPath $Target) -and
        (Get-FileHash -LiteralPath $Target).Hash -eq (Get-FileHash -LiteralPath $Source).Hash) { return }
    # Publish complete files so the running window can reload them immediately.
    $pending = Join-Path ([IO.Path]::GetDirectoryName($Target)) ('.' + [guid]::NewGuid().ToString('N') + '.tmp')
    try {
        [IO.File]::Copy($Source, $pending)
        if ([IO.File]::Exists($Target)) { [IO.File]::Replace($pending, $Target, [NullString]::Value) }
        else { [IO.File]::Move($pending, $Target) }
    }
    finally { if ([IO.File]::Exists($pending)) { [IO.File]::Delete($pending) } }
}

[IO.Directory]::CreateDirectory($modTarget) | Out-Null
[IO.Directory]::CreateDirectory($layouts) | Out-Null
[IO.Directory]::CreateDirectory($themes) | Out-Null
Install-File $themeSource $themeTarget
Install-File (Join-Path $modSource 'mod.json') $manifest
foreach ($file in @(
    'deepseek.ps1', 'deepseek.sh', 'deepseek-settings.json', 'deepseek-balance.ps1', 'deepseek.svg',
    'copy.svg', 'paste.svg', 'select-all.svg', 'night-run.svg', 'night-route.svg',
    'agy-proxy.json', 'start-agent.ps1',
    'tracker-headers.ps1',
    'quota-reader.cjs', 'history-reader.cjs', 'review-consensus.cjs', 'start-orchestration.ps1'
)) {
    Install-File (Join-Path $modSource $file) (Join-Path $modTarget $file)
}
foreach ($folder in @('fonts')) {
    $target = Join-Path $modTarget $folder
    [IO.Directory]::CreateDirectory($target) | Out-Null
    foreach ($file in (Get-ChildItem -LiteralPath (Join-Path $modSource $folder) -File)) {
        Install-File $file.FullName (Join-Path $target $file.Name)
    }
}
foreach ($name in @('herdr-orchestration', 'herdr-developer', 'herdr-reviewer', 'herdr-tester', 'software-engineering', 'python-anti-patterns')) {
    $skill = "skills\$name"
    [IO.Directory]::CreateDirectory((Join-Path $modTarget $skill)) | Out-Null
    Install-File (Join-Path $modSource "$skill\SKILL.md") (Join-Path $modTarget "$skill\SKILL.md")
}
foreach ($file in (Get-ChildItem -LiteralPath $modSource -Filter '*.js' -File | Where-Object Name -ne 'main.js')) {
    Install-File $file.FullName (Join-Path $modTarget $file.Name)
}
Install-File (Join-Path $modSource 'main.js') (Join-Path $modTarget 'main.js')
$thumbnail = Join-Path $PSScriptRoot "layouts\$packageName.png"
if (Test-Path -LiteralPath $thumbnail) {
    Install-File $thumbnail (Join-Path $layouts "$packageName.png")
}
Install-File (Join-Path (Join-Path $PSScriptRoot 'layouts') $layoutName) $layoutTarget

$modKeysSource = Join-Path $modSource 'keys.json'
$appKeysTarget = Join-Path $AppHome 'keys.json'
if (Test-Path -LiteralPath $modKeysSource) {
    # Herdr treats keys.json as the complete keymap. A new Windows profile
    # needs the same defaults as the installer before adding our shortcuts.
    $windows = Join-Path $PSScriptRoot 'scripts\windows'
    $releaseFile = Join-Path $windows 'release.psd1'
    if ($env:OS -eq 'Windows_NT' -and -not (Test-Path -LiteralPath $appKeysTarget) -and
        (Test-Path -LiteralPath $releaseFile)) {
        $release = Import-PowerShellDataFile -LiteralPath $releaseFile
        Install-File (Join-Path $windows "keys-$($release.AppVersion).json") $appKeysTarget
    }
    if (-not (Test-Path -LiteralPath $appKeysTarget)) {
        Install-File $modKeysSource $appKeysTarget
    }
    else {
        $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
        $modKeys = ([IO.File]::ReadAllText($modKeysSource, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json
        $appKeys = ([IO.File]::ReadAllText($appKeysTarget, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json
        $changed = $false
        foreach ($section in $modKeys.PSObject.Properties) {
            if (-not $appKeys.PSObject.Properties[$section.Name]) {
                $appKeys | Add-Member -NotePropertyName $section.Name -NotePropertyValue ([PSCustomObject]@{})
                $changed = $true
            }
            $targetSection = $appKeys.PSObject.Properties[$section.Name].Value
            foreach ($binding in $section.Value.PSObject.Properties) {
                if (-not $targetSection.PSObject.Properties[$binding.Name]) {
                    $targetSection | Add-Member -NotePropertyName $binding.Name -NotePropertyValue $binding.Value
                    $changed = $true
                }
            }
        }
        if ($changed) {
            $pending = Join-Path $AppHome ('.' + [guid]::NewGuid().ToString('N') + '.tmp')
            try {
                $json = ($appKeys | ConvertTo-Json -Depth 5) + "`n"
                [IO.File]::WriteAllText($pending, $json, $utf8NoBom)
                [IO.File]::Replace($pending, $appKeysTarget, [NullString]::Value)
            }
            finally { if ([IO.File]::Exists($pending)) { [IO.File]::Delete($pending) } }
        }
    }
}
Write-Output 'Installed Herdr RU/EN. Select it in Settings > Look.'
