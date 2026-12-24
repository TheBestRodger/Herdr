param([switch]$WithPrompt)

# The first two arguments are the agent ID and executable. Everything after
# them belongs to the client, including switches and empty arguments.
$ErrorActionPreference = 'Stop'
$agentId = $args[0]
$executable = $args[1]
$rawArgs = @($args | Select-Object -Skip 2)

if ($agentId -eq 'agy') {
    # Workstation-specific routing stays outside the files replaced by install.ps1.
    $config = Join-Path $PSScriptRoot 'agy-proxy.local.json'
    if (-not [IO.File]::Exists($config)) { $config = Join-Path $PSScriptRoot 'agy-proxy.json' }
    $proxy = Get-Content -Raw -Encoding UTF8 -LiteralPath $config | ConvertFrom-Json
    $env:HTTP_PROXY = $proxy.url
    $env:HTTPS_PROXY = $env:HTTP_PROXY
    $env:NO_PROXY = $proxy.noProxy
    Remove-Item Env:AG_LS_PROXY -ErrorAction SilentlyContinue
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
