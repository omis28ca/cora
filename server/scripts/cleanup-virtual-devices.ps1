param(
  [ValidateSet("matter", "ble")]
  [string]$Protocol = "matter",
  [int]$OlderThanHours = 24,
  [string]$BaseUrl = ${env:CORA_BASE_URL},
  [string]$Token = ${env:CORA_API_TOKEN},
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

if (-not $BaseUrl) {
  $BaseUrl = "http://127.0.0.1:4000"
}

$headers = @{ "Content-Type" = "application/json" }
if ($Token) {
  $headers["Authorization"] = "Bearer $Token"
}

$body = @{
  olderThanSeconds = [Math]::Max(0, $OlderThanHours) * 3600
  dryRun = [bool]$DryRun
} | ConvertTo-Json -Compress

$result = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/controllers/$Protocol/cleanup-virtual" -Headers $headers -Body $body
Write-Host "Protocol : $($result.protocol)"
Write-Host "DryRun   : $($result.dryRun)"
Write-Host "Removed  : $($result.count)"
if ($result.removed) {
  $result.removed | ForEach-Object { Write-Host "- $_" }
}

