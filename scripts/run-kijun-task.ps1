param(
  [Parameter(Mandatory = $true)]
  [string]$NodePath
)

$ErrorActionPreference = 'Stop'
$now = Get-Date
$dailyStart = [TimeSpan]::FromMinutes(7 * 60 + 5)
$logDirectory = Join-Path $env:LOCALAPPDATA 'Coinwatch\logs'
$logPath = Join-Path $logDirectory 'kijun-task.log'
$scannerPath = Join-Path $PSScriptRoot 'refresh-kijun-signals.mjs'

New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null

if ($now.TimeOfDay -lt $dailyStart) {
  "[$($now.ToString('o'))] Skipping startup run before 07:05 local time." |
    Add-Content -LiteralPath $logPath
  exit 0
}

$maxNetworkRetries = 20
$networkRetryDelaySeconds = 15
$supabaseHost = 'bimczreuicrybkclefrp.supabase.co'
$networkReady = $false
for ($attempt = 1; $attempt -le $maxNetworkRetries; $attempt++) {
  try {
    $null = [System.Net.Dns]::GetHostAddresses($supabaseHost)
    $networkReady = $true
    break
  } catch {
    "[$((Get-Date).ToString('o'))] Waiting for network ($attempt/$maxNetworkRetries)..." |
      Add-Content -LiteralPath $logPath
    Start-Sleep -Seconds $networkRetryDelaySeconds
  }
}
if (-not $networkReady) {
  "[$((Get-Date).ToString('o'))] Network check timed out after $maxNetworkRetries attempts; proceeding anyway." |
    Add-Content -LiteralPath $logPath
}

"[$((Get-Date).ToString('o'))] Starting Kijun scan." | Add-Content -LiteralPath $logPath
$previousErrorAction = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  & $NodePath $scannerPath 2>&1 | ForEach-Object {
    $_.ToString() | Add-Content -LiteralPath $logPath
  }
  $exitCode = $LASTEXITCODE
} finally {
  $ErrorActionPreference = $previousErrorAction
}
"[$((Get-Date).ToString('o'))] Scanner exited with code $exitCode." |
  Add-Content -LiteralPath $logPath
exit $exitCode
