#Requires -RunAsAdministrator
<# Run on Windows C. Preserve live image/env/network/mounts; change only Payment host port.
The worker uses Docker's local socket; state snapshots are stored privately in Docker volume
cinemax-port-repair-backups. No PostgreSQL, Redis, Kafka or other application is recreated.
For Windows B, use -GatewayOnly to update the C upstream without touching Payment B.
#>
param([int]$HostPort = 24004, [switch]$GatewayOnly)
$ErrorActionPreference = 'Stop'
function Docker-Output {
  $result = & docker @args
  if ($LASTEXITCODE -ne 0) { throw ('Docker command failed: ' + ($args | Select-Object -First 2) -join ' ') }
  return $result
}
$items = (Docker-Output ps -a --format '{{json .}}') | ForEach-Object { ConvertFrom-Json $_ }
$gateways = @($items | Where-Object { $_.Names -match '^cinema-lan-[bc]-gateway-1$' })
if ($gateways.Count -ne 1) { throw 'Expected exactly one CineMax B/C gateway in this Docker context.' }
$gateway = $gateways[0].Names
$node = if ($gateway -eq 'cinema-lan-c-gateway-1') { 'c' } else { 'b' }
if (-not $GatewayOnly -and $node -ne 'c') { throw 'Use -GatewayOnly on B.' }
# Locate the actual mounted template, not an assumed checkout in the current directory.
$state = (Docker-Output inspect $gateway | Out-String | ConvertFrom-Json)[0]
$mount = @($state.Mounts | Where-Object { $_.Destination -eq '/etc/nginx/templates/default.conf.template' })
if ($mount.Count -ne 1) { throw 'Cannot locate the gateway template mount.' }
$template = $mount[0].Source
if ($template -match '^/run/desktop/mnt/host/([a-z])/(.*)$') { $template = $Matches[1] + ':\' + $Matches[2].Replace('/', '\') }
elseif ($template -match '^/host_mnt/([a-z])/(.*)$') { $template = $Matches[1] + ':\' + $Matches[2].Replace('/', '\') }
if (-not (Test-Path -LiteralPath $template -PathType Leaf)) { throw "Mounted template is not accessible from Windows: $template" }
$profileDir = Split-Path $template
$backupDir = Join-Path $env:LOCALAPPDATA ('CineMax\port-repair-' + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)
if (-not $GatewayOnly) {
  if ($HostPort -lt 1024 -or $HostPort -gt 65535) { throw 'Invalid host port.' }
  $envFile = Join-Path $profileDir '.env'
  $compose = Join-Path $profileDir 'compose.yml'
  $envText = [IO.File]::ReadAllText($envFile)
  $composeText = [IO.File]::ReadAllText($compose)
  $oldPublish = '${BIND_IP}:14004:4004'
  $newPublish = '${BIND_IP}:${PAYMENT_HOST_PORT:-14004}:4004'
  if (-not $composeText.Contains($oldPublish) -and -not $composeText.Contains($newPublish)) { throw 'Unexpected compose payment port declaration; no changes made.' }
  Copy-Item $envFile (Join-Path $backupDir 'before.env')
  Copy-Item $compose (Join-Path $backupDir 'before-compose.yml')
  $paymentImage = (Docker-Output inspect cinema-lan-c-payment-1 --format '{{.Image}}' | Out-String).Trim()
  $workerPath = Join-Path $PSScriptRoot 'repair-payment-port.js'
  if (-not (Test-Path $workerPath)) { throw 'Keep repair-payment-port.js beside this script.' }
  $code = [IO.File]::ReadAllText($workerPath) + "`nrun().catch(error => { console.error(error.message); process.exitCode=1; });"
  $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($code))
  Write-Host 'Recreating only Payment C with its existing image and environment...'
  $resultText = Docker-Output run --rm --pull=never --network none --memory 128m --user 0 `
    -v /var/run/docker.sock:/var/run/docker.sock -v cinemax-port-repair-backups:/backup `
    -e CINEMAX_PORT_REPAIR_ALLOW=true -e CINEMAX_PORT_REPAIR_NODE=c -e "CINEMAX_PORT_REPAIR_HOST_PORT=$HostPort" `
    --entrypoint node $paymentImage -e "eval(Buffer.from('$encoded','base64').toString())"
  $result = ($resultText | Out-String | ConvertFrom-Json)
  $ready = Invoke-WebRequest -UseBasicParsing -TimeoutSec 15 -Uri "http://127.0.0.1:$HostPort/ready"
  if ($ready.StatusCode -ne 200 -or $ready.Headers['X-Instance-Id'] -ne 'payment-c') { throw 'Published Windows port did not return payment-c. Backup container was retained.' }
  [IO.File]::WriteAllText($compose, $composeText.Replace($oldPublish, $newPublish), $utf8)
  $envText = [regex]::Replace($envText, '(?m)^PAYMENT_HOST_PORT=.*\r?\n?', '')
  [IO.File]::WriteAllText($envFile, $envText.TrimEnd() + "`r`nPAYMENT_HOST_PORT=$HostPort`r`n", $utf8)
  # Scope the new listener to the three existing Tailscale peers.
  $peers = @('IP_A','IP_B','IP_C') | ForEach-Object {
    $match = [regex]::Match($envText, ('(?m)^' + $_ + '=(.+)$'))
    if (-not $match.Success) { throw ('Missing ' + $_ + ' in .env') }
    $match.Groups[1].Value.Trim().Trim('"').Trim("'")
  }
  $ruleName = 'CineMax-Payment-C-HostPort'
  $rule = Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
  if ($rule) {
    $rule | Set-NetFirewallRule -Enabled True -Direction Inbound -Action Allow -Profile Any
    $rule | Get-NetFirewallPortFilter | Set-NetFirewallPortFilter -Protocol TCP -LocalPort $HostPort
    $rule | Get-NetFirewallAddressFilter | Set-NetFirewallAddressFilter -RemoteAddress $peers
  } else {
    New-NetFirewallRule -Name $ruleName -DisplayName 'CineMax Payment C host port' -Direction Inbound -Action Allow -Profile Any -Protocol TCP -LocalPort $HostPort -RemoteAddress $peers | Out-Null
  }
  if ($result.backupContainer) { Docker-Output rm $result.backupContainer | Out-Null }
  Write-Host "Payment C ready on host port $HostPort; live environment preserved."
}
# A/B/C use the same C upstream. The application/container port stays 4004.
Copy-Item $template (Join-Path $backupDir 'before-nginx.conf.template')
$beforeTemplate = [IO.File]::ReadAllText($template)
$paymentBlock = [regex]::Match($beforeTemplate, '(?s)upstream payments\s*\{.*?\r?\n\}')
if (-not $paymentBlock.Success -or $paymentBlock.Value -notmatch 'server \$\{IP_C\}:\d+ backup') { throw 'Payment C upstream not found.' }
$changedBlock = [regex]::Replace($paymentBlock.Value, '(server \$\{IP_C\}:)\d+( backup)', ('${1}' + $HostPort + '${2}'))
$changedTemplate = $beforeTemplate.Replace($paymentBlock.Value, $changedBlock)
[IO.File]::WriteAllText($template, $changedTemplate, $utf8)
try {
  Docker-Output exec $gateway sh /docker-entrypoint.d/20-envsubst-on-templates.sh | Out-Null
  Docker-Output exec $gateway nginx -t | Out-Null
  Docker-Output exec $gateway nginx -s reload | Out-Null
} catch {
  [IO.File]::WriteAllText($template, $beforeTemplate, $utf8)
  Docker-Output exec $gateway sh /docker-entrypoint.d/20-envsubst-on-templates.sh | Out-Null
  throw
}
$profileEnv = Join-Path $profileDir '.env'
if (Test-Path -LiteralPath $profileEnv) {
  $peerEnvText = [IO.File]::ReadAllText($profileEnv)
  $peerEnvText = [regex]::Replace($peerEnvText, '(?m)^PAYMENT_PORT_C=.*\r?\n?', '')
  [IO.File]::WriteAllText($profileEnv, $peerEnvText.TrimEnd() + "`r`nPAYMENT_PORT_C=$HostPort`r`n", $utf8)
}
Write-Host "Gateway $node updated: Payment C upstream port $HostPort."
Write-Host 'Payment A/B states and all databases were kept unchanged.'
