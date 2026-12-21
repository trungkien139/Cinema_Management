#Requires -RunAsAdministrator
<#
Allow only the configured CineMax peers to reach this Windows host's app ports.
Run from PowerShell as Administrator on B/C, after updating this file locally:
  .\infra\multihost\open-app-firewall.ps1
No container restart, database operation or disabling of Windows Firewall.
#>
$ErrorActionPreference = 'Stop'
$envFile = Join-Path $PSScriptRoot '.env'
if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) { throw 'Missing infra\multihost\.env.' }
$values = @{}
foreach ($line in Get-Content -LiteralPath $envFile) {
  if ($line -match '^\s*(NODE|IP_A|IP_B|IP_C)\s*=\s*(.*?)\s*$') {
    $values[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
  }
}
if ($values['NODE'] -notin @('b', 'c')) { throw 'Run on Windows node B or C with its own .env.' }
$peers = @('IP_A', 'IP_B', 'IP_C') | ForEach-Object {
  $parsed = $null
  if (-not [System.Net.IPAddress]::TryParse($values[$_], [ref]$parsed) -or $parsed.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) {
    throw "Invalid IPv4 address in $_."
  }
  $parsed.ToString()
}
$ports = @('14001', '14003', '14004', '14005', '14006')
$name = 'CineMax-Backend-Apps-Tailscale'
$existing = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
if ($existing) {
  # Modify only the dedicated rule managed by this helper.
  $existing | Set-NetFirewallRule -Enabled True -Direction Inbound -Action Allow -Profile Any
  $existing | Get-NetFirewallPortFilter | Set-NetFirewallPortFilter -Protocol TCP -LocalPort $ports
  $existing | Get-NetFirewallAddressFilter | Set-NetFirewallAddressFilter -RemoteAddress $peers
} else {
  New-NetFirewallRule -Name $name -DisplayName 'CineMax backend apps - Tailscale peers' `
    -Direction Inbound -Action Allow -Enabled True -Profile Any -Protocol TCP `
    -LocalPort $ports -RemoteAddress $peers | Out-Null
}
Write-Host ('Allowed TCP ' + ($ports -join ', ') + ' from ' + ($peers -join ', '))
Write-Host 'Keep Payment A/B stopped for KB2.3. Verify C:14004/ready and the owner API from A.'
Write-Host 'If still unreachable, inspect Docker published ports and explicit blocking/Tailscale ACL rules.'
