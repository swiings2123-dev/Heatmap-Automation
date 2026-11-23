# Keeps the ngrok tunnel healthy while the heatmap runs on this laptop.
# Every 2 minutes it opens the public URL; after 3 failed checks in a row (or if ngrok
# is not running at all) it restarts ngrok. The public link stays the same.
# Free ngrok tunnels sometimes get "stuck" (agent online, connections reset - often on
# Airtel), which silently drops clicks from those visitors. A restart fixes it.
# Log: %TEMP%\heatmap-ngrok-watchdog.log      Stop: close this window.

$ErrorActionPreference = "SilentlyContinue"
$exe = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Ngrok.Ngrok_Microsoft.Winget.Source_8wekyb3d8bbwe\ngrok.exe"
$url = "https://dragster-kitchen-petroleum.ngrok-free.dev/api/health"
$log = "$env:TEMP\heatmap-ngrok-watchdog.log"
$fails = 0

function Log($msg) {
  $line = "{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
  Write-Host $line
  Add-Content -Path $log -Value $line
}

function Healthy {
  for ($i = 0; $i -lt 2; $i++) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri $url -Headers @{ "ngrok-skip-browser-warning" = "1" } -TimeoutSec 15
      if ($r.Content -match '"ok":true') { return $true }
    } catch {}
    Start-Sleep -Seconds 5
  }
  return $false
}

function Restart-Ngrok($why) {
  Log "Restarting ngrok ($why)"
  Get-Process ngrok | Stop-Process -Force
  Start-Sleep -Seconds 3
  Start-Process -FilePath "cmd.exe" -ArgumentList '/c', "start `"ngrok tunnel (keep open)`" `"$exe`" http 127.0.0.1:3000"
  Start-Sleep -Seconds 15
}

$host.UI.RawUI.WindowTitle = "ngrok watchdog (keep open)"
Log "Watchdog started"
while ($true) {
  if (-not (Get-Process ngrok)) {
    Restart-Ngrok "ngrok was not running"
    $fails = 0
  } elseif (Healthy) {
    if ($fails -gt 0) { Log "Tunnel OK again" }
    $fails = 0
  } else {
    $fails++
    Log "Public URL check failed ($fails/3)"
    if ($fails -ge 3) {
      Restart-Ngrok "public URL unreachable"
      $fails = 0
    }
  }
  Start-Sleep -Seconds 120
}
