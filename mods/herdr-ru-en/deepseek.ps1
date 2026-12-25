[CmdletBinding()]
param(
    [ValidateSet('ru', 'en')][string]$UiLanguage = 'ru',
    [switch]$ReplaceKey,
    [string]$Model = 'deepseek-flash[1m]',
    [string]$Effort = '',
    [string]$PermissionMode = '',
    [switch]$SkipPermissions,
    [ValidatePattern('^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$')][string]$ResumeId,
    [string]$InitialPrompt = ''
)

$ErrorActionPreference = 'Stop'
function Message([string]$Russian, [string]$English) {
    if ($UiLanguage -eq 'ru') { return $Russian }
    return $English
}

$command = Get-Command claude -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$client = if ($command) { $command.Source } else { Join-Path $env:USERPROFILE '.local\bin\claude.exe' }
if (-not [IO.File]::Exists($client)) {
    throw (Message 'Для DeepSeek нужен Claude Code. Установите его с https://claude.com/download.' 'DeepSeek needs Claude Code. Install it from https://claude.com/download.')
}

$stateDir = Join-Path $env:LOCALAPPDATA 'HerdrCustoms\DeepSeek'
$keyFile = Join-Path $stateDir 'api-key.dpapi'
$settingsFile = $null
$secret = $null
$apiKey = $null

try {
    if ([string]::IsNullOrWhiteSpace($Model)) { $Model = 'deepseek-flash[1m]' }
    if ($Model -notmatch '^deepseek-[0-9a-z]+([.-][0-9a-z]+)*(\[1m\])?$') {
        throw (Message "Некорректная модель DeepSeek: $Model" "Invalid DeepSeek model: $Model")
    }
    $apiModel = $Model -replace '\[1m\]$', ''
    $modelVersion = switch ($apiModel) {
        'deepseek-flash' { 'DeepSeek-V4.1-Flash' }
        'deepseek-v4-pro' { 'DeepSeek-V4-Pro' }
        default { '' }
    }
    $displayModel = if ($modelVersion) { "$Model · $modelVersion" } else { $Model }

    if (-not $ReplaceKey) {
        if ([IO.File]::Exists($keyFile)) {
            try { $secret = ConvertTo-SecureString -String ([IO.File]::ReadAllText($keyFile)) }
            catch { Write-Host (Message 'Windows не смог прочитать сохранённый ключ. Введите его ещё раз.' 'Windows could not read the saved key. Enter it again.') }
        }
        if (-not $secret) {
            $apiKey = $env:DEEPSEEK_API_KEY
            if (-not $apiKey) { $apiKey = [Environment]::GetEnvironmentVariable('DEEPSEEK_API_KEY', 'User') }
        }
    }

    if (-not $secret -and [string]::IsNullOrWhiteSpace($apiKey)) {
        Write-Host "DeepSeek ($displayModel)"
        Write-Host (Message 'Вставьте ключ DeepSeek API и нажмите Enter. Windows сохранит его для следующих запусков.' 'Paste your DeepSeek API key and press Enter. Windows will save it for your next session.')
        $secret = Read-Host -Prompt 'DeepSeek API key' -AsSecureString
        if (-not $secret -or $secret.Length -eq 0) { return }
        $apiKey = [Net.NetworkCredential]::new('', $secret).Password.Trim()
        if (-not $apiKey) { return }
        [IO.Directory]::CreateDirectory($stateDir) | Out-Null
        $pending = Join-Path $stateDir ([Guid]::NewGuid().ToString('N') + '.tmp')
        try {
            [IO.File]::WriteAllText($pending, (ConvertFrom-SecureString $secret))
            try { [IO.File]::Move($pending, $keyFile) }
            catch [IO.IOException] {
                if (-not [IO.File]::Exists($keyFile)) { throw }
                [IO.File]::Replace($pending, $keyFile, [NullString]::Value)
            }
        }
        finally { if ([IO.File]::Exists($pending)) { [IO.File]::Delete($pending) } }
    }

    if (-not $apiKey) { $apiKey = [Net.NetworkCredential]::new('', $secret).Password }
    # This process is dedicated to DeepSeek. Keep other provider credentials out of its client.
    foreach ($name in @('ANTHROPIC_API_KEY','ANTHROPIC_CUSTOM_HEADERS','CLAUDE_CODE_OAUTH_TOKEN',
                         'CLAUDE_CODE_USE_BEDROCK','CLAUDE_CODE_USE_VERTEX','CLAUDE_CODE_USE_FOUNDRY')) {
        [Environment]::SetEnvironmentVariable($name, $null, 'Process')
    }
    $env:CLAUDE_CONFIG_DIR = Join-Path $stateDir 'client'
    $env:ANTHROPIC_BASE_URL = 'https://api.deepseek.com/anthropic'
    $env:ANTHROPIC_AUTH_TOKEN = $apiKey.Trim()
    $env:CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
    $apiKey = $null
    $settingsEnv = [ordered]@{
        ANTHROPIC_BASE_URL = 'https://api.deepseek.com/anthropic'
        ANTHROPIC_MODEL = $Model
        ANTHROPIC_DEFAULT_OPUS_MODEL = 'deepseek-v4-pro[1m]'
        ANTHROPIC_DEFAULT_SONNET_MODEL = 'deepseek-flash[1m]'
        ANTHROPIC_DEFAULT_HAIKU_MODEL = 'deepseek-flash'
        CLAUDE_CODE_SUBAGENT_MODEL = 'deepseek-flash'
    }
    if ($Model.EndsWith('[1m]')) {
        $settingsEnv.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '786432'
    }
    $settingsJson = ConvertTo-Json -Compress -Depth 4 -InputObject ([ordered]@{
        model = $Model
        env = $settingsEnv
    })
    [IO.Directory]::CreateDirectory($stateDir) | Out-Null
    $cutoff = [DateTime]::UtcNow.AddHours(-24)
    foreach ($stale in [IO.Directory]::EnumerateFiles($stateDir, 'settings-*.json')) {
        try { if ([IO.File]::GetLastWriteTimeUtc($stale) -lt $cutoff) { [IO.File]::Delete($stale) } } catch {}
    }
    $settingsFile = Join-Path $stateDir ('settings-' + [Guid]::NewGuid().ToString('N') + '.json')
    [IO.File]::WriteAllText($settingsFile, $settingsJson, [Text.UTF8Encoding]::new($false))
    $cliArgs = @('--setting-sources', 'user', '--settings', $settingsFile, '--model', $Model, '--name', 'DeepSeek')
    if (-not [string]::IsNullOrWhiteSpace($Effort)) { $cliArgs += @('--effort', $Effort) }
    if ($SkipPermissions) { $cliArgs += '--dangerously-skip-permissions' }
    elseif (-not [string]::IsNullOrWhiteSpace($PermissionMode)) { $cliArgs += @('--permission-mode', $PermissionMode) }
    if ($ResumeId) { $cliArgs += @('--resume', $ResumeId) }
    Write-Host (Message "Открываю DeepSeek ($displayModel)…" "Opening DeepSeek ($displayModel)…")
    if ($InitialPrompt) {
        # Recheck the final client command after adding the settings and flags.
        $cliArgs += @('--', $InitialPrompt)
        $payload = ConvertTo-Json -Compress -InputObject @{ command = $client; args = $cliArgs }
        $data = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($payload))
        & (Join-Path $PSScriptRoot 'start-agent.ps1') -LaunchData $data
        exit $LASTEXITCODE
    }
    & $client @cliArgs
    exit $LASTEXITCODE
}
finally {
    if ($secret) { $secret.Dispose() }
    $apiKey = $null
    if ($settingsFile -and [IO.File]::Exists($settingsFile)) {
        try { [IO.File]::Delete($settingsFile) } catch {}
    }
    [Environment]::SetEnvironmentVariable('ANTHROPIC_AUTH_TOKEN', $null, 'Process')
}
