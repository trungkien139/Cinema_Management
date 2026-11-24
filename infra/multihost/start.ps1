<#
CineMax multihost (Tailscale) - Windows helper for machines B and C.
Usage (from the repo root):  .\infra\multihost\start.ps1 <step>
Steps, in order:
  build    build images (backend, Patroni) and the frontend bundle
  etcd     start etcd                  (all machines at about the same time)
  pg       start PostgreSQL/Patroni    (B first, wait for primary, then C)
  haproxy  start the edge proxy        (B, C)
  redis    start Redis + Sentinel      (B first, then A and C)
  kafka    start Kafka                 (all machines)
  init     create Kafka topic + database schema   (ONLY on B, ONLY once)
  apps     start this machine's services + Nginx
  status   show containers and health checks
  stop     stop containers (data volumes are kept)
#>
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('build', 'etcd', 'pg', 'haproxy', 'redis', 'kafka', 'init', 'apps', 'status', 'stop')]
  [string]$Step
)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = Resolve-Path (Join-Path $here '..\..')
$envFile = Join-Path $here '.env'
$composeFile = Join-Path $here 'compose.yml'
if (-not (Test-Path $envFile)) { throw "Missing infra\multihost\.env - copy .env.example and fill it in." }

function Read-EnvValue([string]$name) {
  $line = Get-Content $envFile | Where-Object { $_ -match "^\s*$name\s*=" } | Select-Object -First 1
  if (-not $line) { return '' }
  return (($line -replace "^\s*$name\s*=\s*", '') -replace '\s+#.*$', '').Trim()
}
$node = Read-EnvValue 'NODE'
$nodeIp = Read-EnvValue 'NODE_IP'
if ($node -notin @('a', 'b', 'c')) { throw "NODE in .env must be a, b or c (found '$node')." }
if ((Read-EnvValue 'JWT_SECRET') -eq 'replace-me') { throw "Fill in the secrets in infra\multihost\.env first." }

function Invoke-Compose {
  & docker compose --env-file $envFile -f $composeFile @args
  if ($LASTEXITCODE -ne 0) { throw "docker compose $($args -join ' ') failed (exit $LASTEXITCODE)." }
}
function Require-Node([string[]]$allowed) {
  if ($node -notin $allowed) { throw "Step '$Step' is not used on machine $node." }
}
$apps = @{
  a = @('catalog', 'notification')
  b = @('catalog', 'seat', 'booking', 'payment', 'gateway')
  c = @('seat', 'booking', 'payment', 'notification', 'gateway')
}

Write-Host "== Machine $node ($nodeIp) - step: $Step"
switch ($Step) {
  'build' {
    Invoke-Compose build bootstrap
    if ($node -in @('b', 'c')) {
      Invoke-Compose build pg
      Push-Location (Join-Path $root 'frontend\web')
      try {
        npm ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
        npm run build
        if ($LASTEXITCODE -ne 0) { throw 'frontend build failed' }
      } finally { Pop-Location }
    }
  }
  'etcd' { Invoke-Compose up -d etcd }
  'pg' { Require-Node @('b', 'c'); Invoke-Compose up -d --no-recreate pg }
  'haproxy' { Require-Node @('b', 'c'); Invoke-Compose up -d haproxy }
  'redis' { Invoke-Compose up -d redis sentinel }
  'kafka' { Invoke-Compose up -d kafka }
  'init' {
    Require-Node @('b')
    Invoke-Compose run --rm kafka-init
    Invoke-Compose run --rm bootstrap
  }
  'apps' { Invoke-Compose up -d @($apps[$node]) }
  'status' {
    Invoke-Compose ps
    $checks = [ordered]@{
      'etcd health'    = "http://${nodeIp}:2379/health"
      'patroni (pg)'   = "http://${nodeIp}:18080/patroni"
      'web (haproxy)'  = "http://${nodeIp}:5174/"
      'nginx internal' = "http://${nodeIp}:18082/health"
    }
    foreach ($name in $checks.Keys) {
      $code = & curl.exe -s -m 4 --noproxy '*' -o NUL -w '%{http_code}' $checks[$name]
      Write-Host ("{0,-16} {1,-45} HTTP {2}" -f $name, $checks[$name], $code)
    }
  }
  'stop' { Invoke-Compose stop }
}
