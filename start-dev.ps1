<#
One-click dev start script for Windows PowerShell
- Uses the shared MongoDB/Redis configured in each service's .env
- Starts backend (booking-order) in a new PowerShell window
- Starts frontend (web) in a new PowerShell window

Run from an elevated PowerShell if you need to bind ports or control Docker.
Usage:
  Open PowerShell and run:
    powershell -ExecutionPolicy Bypass -File "d:\cinema\Cinema_Management\start-dev.ps1"
#>

function Write-Line { param($s) Write-Host $s }

$repoRoot = $PSScriptRoot
$backendPath = Join-Path $repoRoot 'backend\services\booking-order'
$frontendPath = Join-Path $repoRoot 'frontend\web'

Write-Line "Starting development environment script"

# 1) Require a configured backend .env
if (!(Test-Path (Join-Path $backendPath '.env'))) {
    Write-Line "Missing $backendPath\.env. Copy .env.example, configure the shared MongoDB URI, then run this script again."
    exit 1
}

# 2) Start backend in new PowerShell window
$backendCmd = @"
Set-Location -Path '$backendPath'
if (!(Test-Path 'node_modules')) { Write-Host 'Installing backend dependencies...' ; npm install }
Write-Host 'Starting booking-order backend (npm start)'
npm start
"@

Write-Line "Opening backend in new PowerShell window..."
Start-Process -FilePath powershell -ArgumentList '-NoExit','-Command',$backendCmd

Start-Sleep -Milliseconds 700

# 4) Start frontend in new PowerShell window
$frontendCmd = @"
Set-Location -Path '$frontendPath'
if (!(Test-Path 'node_modules')) { Write-Host 'Installing frontend dependencies...' ; npm install }
Write-Host 'Starting frontend dev server (npm run dev)'
npm run dev
"@

Write-Line "Opening frontend in new PowerShell window..."
Start-Process -FilePath powershell -ArgumentList '-NoExit','-Command',$frontendCmd

Start-Sleep -Seconds 2

# 5) Quick health checks
Write-Line "Waiting a few seconds for services to start..."
Start-Sleep -Seconds 5

try {
    $health = Invoke-WebRequest -Uri 'http://localhost:4003/health' -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
    Write-Line "Backend health: $($health.StatusCode)"
} catch {
    Write-Line "Backend health check failed — backend may still be starting or not started. Check the backend PowerShell window for logs."
}

# 6) Open frontend URL in default browser
$frontendUrl = 'http://localhost:5173'
Write-Line "Opening frontend in browser: $frontendUrl"
Start-Process $frontendUrl

Write-Line "Done. Check the two new PowerShell windows for backend and frontend logs. If something fails, copy the logs and share them for further debugging."