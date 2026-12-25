# Codex http_headers_helper. Only the requesting process should see stdout.
param(
    [Parameter(Mandatory = $true)][string]$YcProfile,
    [string]$YcPath = (Join-Path $env:USERPROFILE 'yandex-cloud\bin\yc.exe')
)

if (-not [Console]::IsOutputRedirected) {
    throw 'This helper returns a secret. Run it through Codex MCP only.'
}
if (-not [IO.File]::Exists($YcPath)) {
    throw 'Install Yandex Cloud CLI or specify its absolute path with -YcPath.'
}

# Keep the selected account even if yc switches its active profile. A background
# connection must never open the browser or forward CLI diagnostics as headers.
$token = & $YcPath iam create-token --profile $YcProfile --no-browser 2>$null
if ($LASTEXITCODE -ne 0 -or $token -isnot [string] -or $token -notmatch '^\S+$') {
    throw 'Could not get a Tracker IAM token. Check the selected profile with yc iam whoami and sign in with yc init.'
}
@{ Authorization = "Bearer $token" } | ConvertTo-Json -Compress
