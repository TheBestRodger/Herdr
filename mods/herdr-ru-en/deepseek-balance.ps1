$ErrorActionPreference = 'Stop'
$secret = $null
try {
    # Use the same key and precedence as the DeepSeek launcher.
    $keyFile = Join-Path $env:LOCALAPPDATA 'HerdrCustoms\DeepSeek\api-key.dpapi'
    if ([IO.File]::Exists($keyFile)) {
        $secret = ConvertTo-SecureString -String ([IO.File]::ReadAllText($keyFile))
        $apiKey = [Net.NetworkCredential]::new('', $secret).Password
    } else {
        $apiKey = $env:DEEPSEEK_API_KEY
        if (-not $apiKey) { $apiKey = [Environment]::GetEnvironmentVariable('DEEPSEEK_API_KEY', 'User') }
    }
    if ([string]::IsNullOrWhiteSpace($apiKey)) { '{"state":"key"}'; return }
    $balance = Invoke-RestMethod -Uri 'https://api.deepseek.com/user/balance' -Method Get -TimeoutSec 15 -MaximumRedirection 0 -Headers @{ Authorization = 'Bearer ' + $apiKey.Trim() }
    @{ balance_infos = @($balance.balance_infos | Select-Object currency,total_balance) } | ConvertTo-Json -Compress -Depth 3
} catch {
    if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { '{"state":"badKey"}' }
    else { '{"state":"unknown"}' }
} finally {
    if ($secret) { $secret.Dispose() }
    $apiKey = $null
}
