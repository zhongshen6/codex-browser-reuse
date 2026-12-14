param(
    [int]$Port = 4387
)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot

# Restart is deliberately composed from the same safe stop/start operations
# used by normal maintenance, so PID and port checks cannot diverge.
# Both PowerShell scripts throw on failure. LASTEXITCODE only describes the
# most recent native program and may be unset before the start script runs.
& (Join-Path $project 'stop-backend.ps1') -Port $Port
& (Join-Path $project 'start-backend.ps1') -Port $Port
