$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$secretsPath = Join-Path $projectRoot '.kijun-secrets.json'
$runnerPath = Join-Path $PSScriptRoot 'run-kijun-task.ps1'
$taskName = 'Coinwatch Daily Kijun'

if (-not (Test-Path -LiteralPath $secretsPath -PathType Leaf)) {
  throw 'Create .kijun-secrets.json from .kijun-secrets.example.json before installing the task.'
}

$secrets = Get-Content -LiteralPath $secretsPath -Raw | ConvertFrom-Json
if (-not $secrets.SUPABASE_URL -or -not $secrets.SUPABASE_SERVICE_ROLE_KEY) {
  throw '.kijun-secrets.json must contain SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
}

$nodeCommand = Get-Command node.exe -ErrorAction Stop
$nodePath = $nodeCommand.Source
$powerShellPath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -NodePath "{1}"' -f $runnerPath, $nodePath
$action = New-ScheduledTaskAction `
  -Execute $powerShellPath `
  -Argument $arguments `
  -WorkingDirectory $projectRoot
$logonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$dailyTrigger = New-ScheduledTaskTrigger -Daily -At '7:05AM'
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 45) `
  -MultipleInstances IgnoreNew `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 10)

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger @($logonTrigger, $dailyTrigger) `
  -Principal $principal `
  -Settings $settings `
  -Description 'Refresh Coinwatch daily Kijun snapshots after 07:05 local time.' `
  -Force | Out-Null

Write-Output "Installed '$taskName' for $user. It runs at logon and daily at 07:05 local time."
