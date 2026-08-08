param(
  [string]$ConfigFile = "W:\src\cora\server\examples\mqtt-topics.template.json",
  [string]$OutputFile = "W:\src\cora\server\examples\mqtt-rules.generated.json"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -Path $ConfigFile)) {
  throw "Config file not found: $ConfigFile"
}

$config = Get-Content -Path $ConfigFile -Raw | ConvertFrom-Json

$motionPath = if ($config.paths.motion) { $config.paths.motion } else { "payload.occupied" }
$tempPath = if ($config.paths.temperature) { $config.paths.temperature } else { "payload.temperature" }
$batteryPath = if ($config.paths.battery) { $config.paths.battery } else { "payload.battery" }
$doorPath = if ($config.paths.door) { $config.paths.door } else { "payload.open" }
$highTemp = if ($config.thresholds.highTemperature -ne $null) { [double]$config.thresholds.highTemperature } else { 28 }
$lowBattery = if ($config.thresholds.lowBattery -ne $null) { [double]$config.thresholds.lowBattery } else { 20 }

$rules = @(
  @{
    name = "Motion -> hallway light ON"
    enabled = $true
    trigger = @{
      protocol = "mqtt"
      device = "mqtt:$($config.motionTopic)"
      path = $motionPath
      operator = "=="
      value = $true
    }
    actions = @(
      @{
        protocol = "mqtt"
        topic = "$($config.lightSetTopic)"
        payload = @{ state = "ON" }
      }
    )
  },
  @{
    name = "No motion -> hallway light OFF"
    enabled = $true
    trigger = @{
      protocol = "mqtt"
      device = "mqtt:$($config.motionTopic)"
      path = $motionPath
      operator = "=="
      value = $false
    }
    actions = @(
      @{
        protocol = "mqtt"
        topic = "$($config.lightSetTopic)"
        payload = @{ state = "OFF" }
      }
    )
  },
  @{
    name = "High temperature alert"
    enabled = $true
    trigger = @{
      protocol = "mqtt"
      device = "mqtt:$($config.temperatureTopic)"
      path = $tempPath
      operator = ">"
      value = $highTemp
    }
    actions = @(
      @{
        protocol = "mqtt"
        topic = "$($config.alertTopic)"
        payload = @{ type = "temperature_high"; threshold = $highTemp; source = "cora" }
      }
    )
  },
  @{
    name = "Low battery alert"
    enabled = $true
    trigger = @{
      protocol = "mqtt"
      device = "mqtt:$($config.batteryTopic)"
      path = $batteryPath
      operator = "<"
      value = $lowBattery
    }
    actions = @(
      @{
        protocol = "mqtt"
        topic = "$($config.alertTopic)"
        payload = @{ type = "battery_low"; threshold = $lowBattery; source = "cora" }
      }
    )
  },
  @{
    name = "Door opened -> notify"
    enabled = $true
    trigger = @{
      protocol = "mqtt"
      device = "mqtt:$($config.doorTopic)"
      path = $doorPath
      operator = "=="
      value = $true
    }
    actions = @(
      @{
        protocol = "mqtt"
        topic = "$($config.alertTopic)"
        payload = @{ type = "door_open"; zone = "front"; source = "cora" }
      }
    )
  }
)

$rules | ConvertTo-Json -Depth 20 | Set-Content -Path $OutputFile -Encoding UTF8
Write-Host "Generated $($rules.Count) rules to $OutputFile"

