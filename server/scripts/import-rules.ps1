param(
  [string]$BaseUrl = "http://127.0.0.1:4000",
  [string]$Token = $env:CORA_API_TOKEN,
  [string]$RulesFile = "W:\src\cora\server\examples\mqtt-rules.starter.json",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -Path $RulesFile)) {
  throw "Rules file not found: $RulesFile"
}

$raw = Get-Content -Path $RulesFile -Raw
$rules = $raw | ConvertFrom-Json
if (-not $rules -or $rules.Count -eq 0) {
  throw "No rules found in $RulesFile"
}

$headers = @{ "Content-Type" = "application/json" }
if ($Token) {
  $headers["Authorization"] = "Bearer $Token"
}

Write-Host "Loaded $($rules.Count) rule(s) from $RulesFile"
if ($DryRun) {
  Write-Host "Dry run enabled. No API requests will be sent."
  $rules | ForEach-Object { Write-Host "- $($_.name)" }
  return
}

foreach ($rule in $rules) {
  $body = $rule | ConvertTo-Json -Depth 20
  try {
    $response = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/rules" -Headers $headers -Body $body
    Write-Host "Created: $($response.name) [$($response.id)]"
  } catch {
    Write-Warning "Failed to create rule '$($rule.name)': $($_.Exception.Message)"
  }
}

