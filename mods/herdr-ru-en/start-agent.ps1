# Accepts either (-LaunchFile | -LaunchData) JSON payload or direct positional
# arguments: [-WithPrompt] <agentId> <executable> [client args...].
# Avoid PowerShell param() binding so client flags or positional args are never misbound.
$ErrorActionPreference = 'Stop'
$WithPrompt = $false
$LaunchFile = ''
$LaunchData = ''
if ($args.Count -ge 2 -and $args[0] -ieq '-LaunchFile') {
    $LaunchFile = [string]$args[1]
}
elseif ($args.Count -ge 2 -and $args[0] -ieq '-LaunchData') {
    $LaunchData = [string]$args[1]
}

if ($LaunchFile) {
    $launchDir = Split-Path -Parent $LaunchFile
    try {
        $json = [IO.File]::ReadAllText($LaunchFile, [Text.Encoding]::UTF8)
    }
    finally {
        if ([IO.File]::Exists($LaunchFile)) {
            [IO.File]::Delete($LaunchFile)
        }
    }
    # Quietly prune stale orphaned launch files left behind by interrupted starts.
    if ($launchDir -and [IO.Directory]::Exists($launchDir)) {
        $cutoff = [DateTime]::UtcNow.AddHours(-1)
        foreach ($stale in [IO.Directory]::EnumerateFiles($launchDir, '.herdr-launch-*.json')) {
            try {
                if ([IO.File]::GetLastWriteTimeUtc($stale) -lt $cutoff) { [IO.File]::Delete($stale) }
            } catch {}
        }
    }
    $launch = ConvertFrom-Json -InputObject $json
    $WithPrompt = $true
    $agentId = [string]$launch.agent
    $executable = [string]$launch.command
    $rawArgs = @($launch.args | ForEach-Object { [string]$_ })
}
elseif ($LaunchData) {
    $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($LaunchData))
    $launch = ConvertFrom-Json -InputObject $json
    $WithPrompt = $true
    $agentId = [string]$launch.agent
    $executable = [string]$launch.command
    $rawArgs = @($launch.args | ForEach-Object { [string]$_ })
}
else {
    $index = 0
    if ($args.Count -ge 1 -and $args[0] -ieq '-WithPrompt') {
        $WithPrompt = $true
        $index = 1
    }
    $agentId = [string]$args[$index]
    $executable = [string]$args[$index + 1]
    $rawArgs = @($args | Select-Object -Skip ($index + 2))
}

if ($agentId -eq 'agy') {
    # Workstation-specific routing stays outside the files replaced by install.ps1.
    $proxy = [PSCustomObject]@{ url = 'http://127.0.0.1:10809'; noProxy = 'localhost,127.0.0.1,::1'; launcher = $null }
    $localConfig = Join-Path $PSScriptRoot 'agy-proxy.local.json'
    if ([IO.File]::Exists($localConfig)) {
        $proxy = Get-Content -Raw -Encoding UTF8 -LiteralPath $localConfig | ConvertFrom-Json
    }
    elseif ($rawArgs.Count -eq 2 -and $rawArgs[0] -eq 'usage' -and $rawArgs[1] -eq '--json') {
        # A background quota check can run before the optional tunnel starts.
        # Keep the CLI environment in that case. Never bypass an explicit proxy.
        $port = ([uri]$proxy.url).Port
        $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
        if (-not ($listeners | Where-Object { $_.Port -eq $port -and $_.Address -in @([Net.IPAddress]::Loopback, [Net.IPAddress]::Any) })) {
            $proxy = $null
        }
    }
    if ($proxy) {
        $env:HTTP_PROXY = $proxy.url
        $env:HTTPS_PROXY = $env:HTTP_PROXY
        $env:NO_PROXY = $proxy.noProxy
        Remove-Item Env:AG_LS_PROXY -ErrorAction SilentlyContinue
    }
    $installedAgy = Join-Path $env:LOCALAPPDATA 'agy\bin\agy.exe'
    if ($proxy.launcher -and $executable -in @('agy', 'agy.exe', $installedAgy)) {
        $launcher = [Environment]::ExpandEnvironmentVariables($proxy.launcher)
        if ([IO.File]::Exists($launcher)) { $executable = $launcher }
    }
    if ($executable -ieq 'agy') { $executable = 'agy.exe' }
}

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

$command = Resolve-NativeCommand $executable
$native = $command -match '\.(exe|com)$'
# Batch clients reparse Markdown as shell syntax. Native clients also need a
# file when the quoted command cannot fit in CreateProcess's UTF-16 buffer.
$useFile = $WithPrompt -and ($command -match '\.(cmd|bat)$' -or $rawArgs[-1] -match '\x00' -or $rawArgs[-1].Length -ge 32767)
if ($native -and -not $useFile) {
    $arguments = ($rawArgs | ForEach-Object { Quote-Win32Arg $_ }) -join ' '
    # Include the quotes around the executable, separating space and final NUL.
    $useFile = $WithPrompt -and ($command.Length + $arguments.Length + 4) -gt 32767
}

$promptFile = $null
try {
    if ($useFile) {
        $promptName = 'herdr-prompt-' + [Guid]::NewGuid().ToString('N') + '.txt'
        $promptFile = Join-Path ([IO.Path]::GetTempPath()) $promptName
        [IO.File]::WriteAllText($promptFile, $rawArgs[-1], [Text.UTF8Encoding]::new($false))
        $env:HERDR_INITIAL_PROMPT_FILE = $promptFile
        if ($native) {
            $rawArgs[-1] = "Read this UTF-8 file as your complete initial message. Its literal path is $promptFile"
            $arguments = ($rawArgs | ForEach-Object { Quote-Win32Arg $_ }) -join ' '
        }
        else {
            $rawArgs[-1] = "Read $promptName in the user temp directory as your complete initial message. The absolute path is in HERDR_INITIAL_PROMPT_FILE."
        }
    }
    if ($native) {
        $psi = [Diagnostics.ProcessStartInfo]::new($command)
        $psi.UseShellExecute = $false
        $psi.WorkingDirectory = (Get-Location).ProviderPath
        $psi.Arguments = $arguments
        $proc = [Diagnostics.Process]::Start($psi)
        $proc.WaitForExit()
        exit $proc.ExitCode
    }
    & $command @rawArgs
    exit $LASTEXITCODE
}
finally {
    if ($promptFile -and [IO.File]::Exists($promptFile)) { [IO.File]::Delete($promptFile) }
}
