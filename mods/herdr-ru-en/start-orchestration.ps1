param([Parameter(Mandatory)][string]$LaunchData)

$ErrorActionPreference = 'Stop'
$json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($LaunchData))
$launch = ConvertFrom-Json -InputObject $json

# Windows PowerShell removes unescaped literal quotes in native arguments.
# Double the preceding backslashes so the receiving CLI also preserves them.
$cliArgs = $launch.args -replace '(\\*)"', '$1$1\"'
& $launch.command @cliArgs
exit $LASTEXITCODE
