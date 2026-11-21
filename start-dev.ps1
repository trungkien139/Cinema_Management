<#
One-click dev start script for Windows PowerShell.
Starts PostgreSQL and Redis, then the backend services and web app.
#>

$repoRoot = $PSScriptRoot
$databasePath = Join-Path $repoRoot 'database'
$frontendPath = Join-Path $repoRoot 'frontend\web'

if (!(Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker is required to start PostgreSQL and Redis."
}

Push-Location $databasePath
try {
    & docker compose up -d --build
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to start PostgreSQL, Redis, and backend services."
    }

    $postgresReady = $false
    $redisReady = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        & docker compose exec -T postgres pg_isready -U cinema -d cinema_management *> $null
        if ($LASTEXITCODE -eq 0) { $postgresReady = $true }
        & docker compose exec -T redis redis-cli ping *> $null
        if ($LASTEXITCODE -eq 0) { $redisReady = $true }
        if ($postgresReady -and $redisReady) { break }
        Start-Sleep -Seconds 1
    }
    if (!$postgresReady -or !$redisReady) {
        throw "PostgreSQL or Redis did not become ready in time."
    }
} finally {
    Pop-Location
}

$frontendCommand = @"
Set-Location -Path '$frontendPath'
if (!(Test-Path 'node_modules')) { npm install }
npm run dev
"@
Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') `
    -ArgumentList @('-NoExit', '-Command', $frontendCommand)

Start-Sleep -Seconds 5
try {
    $health = Invoke-WebRequest -Uri 'http://localhost:4003/health' `
        -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
    Write-Host "Booking service health: $($health.StatusCode)"
} catch {
    Write-Host "Booking service is still starting. Check its PowerShell window."
}
Start-Process 'http://localhost:5173'
