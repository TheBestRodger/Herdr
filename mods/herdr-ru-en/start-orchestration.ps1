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
$rawArgs = @($launch.args | ForEach-Object { [string]$_ })
& "$PSScriptRoot\start-agent.ps1" -WithPrompt ([string]$launch.agent) $launch.command @rawArgs
exit $LASTEXITCODE
