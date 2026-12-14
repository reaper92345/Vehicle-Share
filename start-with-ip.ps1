# Auto-detects this computer's LAN IPv4 address, updates HOST_LAN_IP in .env, and starts Docker Compose.
$ErrorActionPreference = "Stop"

$lanIp = (
  Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object {
      $_.IPAddress -ne "127.0.0.1" -and
      $_.PrefixOrigin -ne "WellKnown" -and
      $_.InterfaceAlias -notmatch "vEthernet|WSL|Docker|Loopback"
    } |
    Select-Object -First 1 -ExpandProperty IPAddress
)

$envFile = Join-Path $PSScriptRoot ".env"
if ($lanIp -and (Test-Path $envFile)) {
  $content = Get-Content $envFile -Raw
  if ($content -match "(?m)^HOST_LAN_IP=") {
    $content = $content -replace "(?m)^HOST_LAN_IP=.*$", "HOST_LAN_IP=$lanIp"
  } else {
    $content = "$content`r`nHOST_LAN_IP=$lanIp"
  }
  Set-Content -Path $envFile -Value $content -NoNewline
  Write-Host "Updated HOST_LAN_IP=$lanIp in .env"
} elseif (-not $lanIp) {
  Write-Warning "Could not detect a non-virtual LAN IPv4 address; leaving .env unchanged."
}

docker compose up -d @args
