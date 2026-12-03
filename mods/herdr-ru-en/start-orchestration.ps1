param(
    [string]$LaunchData = '',
    [string]$LaunchFile = ''
)

$ErrorActionPreference = 'Stop'
if ($LaunchFile) {
    try {
        $json = [IO.File]::ReadAllText($LaunchFile, [Text.Encoding]::UTF8)
    }
    finally {
        if ([IO.File]::Exists($LaunchFile)) {
            [IO.File]::Delete($LaunchFile)
        }
    }
}
elseif ($LaunchData) {
    $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($LaunchData))
}
else {
    throw 'Missing -LaunchFile or -LaunchData.'
}
$launch = ConvertFrom-Json -InputObject $json

function Resolve-NativeCommand([string]$Name) {
    $cmd = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $cmd) { return $Name }
    if ($Name -ieq 'codex' -and $cmd.Source -like '*.cmd') {
        $dir = Split-Path -Parent $cmd.Source
        $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
        $triple = if ($arch -eq 'arm64') { 'aarch64-pc-windows-msvc' } else { 'x86_64-pc-windows-msvc' }
        $vendor = Join-Path $dir "node_modules\@openai\codex\node_modules\@openai\codex-win32-$arch\vendor\$triple"
        foreach ($sub in @('bin', 'codex')) {
            $exe = Join-Path $vendor "$sub\codex.exe"
            if ([IO.File]::Exists($exe)) { return $exe }
        }
    }
    return $cmd.Source
}

function Quote-Win32Arg([string]$Value) {
    if ($Value.Length -eq 0) { return '""' }
    if ($Value -notmatch '[\s"]') { return $Value }
    $escaped = $Value -replace '(\\*)"', '$1$1\"'
    $escaped = $escaped -replace '(\\*)$', '$1$1'
    return '"' + $escaped + '"'
}

$command = Resolve-NativeCommand $launch.command
$rawArgs = @($launch.args | ForEach-Object { [string]$_ })

if ($command -match '\.(exe|com)$') {
    $psi = [Diagnostics.ProcessStartInfo]::new($command)
    $psi.UseShellExecute = $false
    $psi.WorkingDirectory = (Get-Location).ProviderPath
    $psi.Arguments = ($rawArgs | ForEach-Object { Quote-Win32Arg $_ }) -join ' '
    $proc = [Diagnostics.Process]::Start($psi)
    $proc.WaitForExit()
    exit $proc.ExitCode
}

& $command @rawArgs
exit $LASTEXITCODE
