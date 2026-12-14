param(
    [int]$Port = 4387
)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$serverFile = Join-Path $project 'src\server.js'
$logs = Join-Path $project 'logs'
$pidFile = Join-Path $logs 'browser-backend.pid'
$stdoutFile = Join-Path $logs 'browser-backend.stdout.log'
$stderrFile = Join-Path $logs 'browser-backend.stderr.log'

if (-not (Test-Path -LiteralPath $serverFile -PathType Leaf)) {
    throw "Backend entry point not found: $serverFile"
}
# Startup is fully offline; neither system Node nor npm participates.
. (Join-Path $project 'tools\bundled-runtime.ps1')
$node = Get-BundledNodePath -ProjectPath $project
$rendererRoot = & $node -e 'console.log(require(process.argv[1]).PACKAGED_FRONTEND_ROOT)' (Join-Path $project 'src\frontend-assets.js')
if ($LASTEXITCODE -ne 0) { throw 'Invalid frontend configuration.' }
$rendererIndex = Join-Path $project (Join-Path $rendererRoot 'index.html')
if (-not (Test-Path -LiteralPath $rendererIndex -PathType Leaf)) {
    throw "Packaged Codex frontend not found: $rendererIndex"
}
New-Item -ItemType Directory -Path $logs -Force | Out-Null
$basePath = & $node -e 'console.log(require(process.argv[1]).loadDeployment(process.argv[2]).basePath)' `
    (Join-Path $project 'src\deployment.js') $project
if ($LASTEXITCODE -ne 0) { throw 'Invalid deployment configuration.' }

function Get-Listener {
    Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -First 1
}

if (Get-Listener) {
    throw "Port $Port is already in use. Use .\restart-backend.ps1 to replace this project's backend."
}

# The server performs the same lookup. Doing it here gives a visible error
# before a hidden background process can fail.
function Resolve-CodexExecutable {
    $candidates = [System.Collections.Generic.List[string]]::new()
    if ($env:CODEX_BIN) {
        $candidates.Add([IO.Path]::GetFullPath($env:CODEX_BIN))
    } else {
        $package = Get-AppxPackage -Name 'OpenAI.Codex*' -ErrorAction SilentlyContinue |
            Sort-Object Version -Descending |
            Select-Object -First 1
        if ($package) {
            # Accept both known AppX layouts, but only return an existing file.
            $candidates.Add((Join-Path $package.InstallLocation 'app\resources\codex.exe'))
            $candidates.Add((Join-Path $package.InstallLocation 'app\codex.exe'))
        }
        $pathCommand = Get-Command codex.exe -ErrorAction SilentlyContinue
        if ($pathCommand) { $candidates.Add($pathCommand.Source) }
    }
    $resolved = $candidates |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
        Select-Object -First 1
    if ($resolved) { return $resolved }
    throw 'Codex CLI was not found. Install Codex, add codex.exe to PATH, or set CODEX_BIN to an existing file.'
}
$env:CODEX_BIN = Resolve-CodexExecutable

# Expose only the bundled Node to child processes, without changing system PATH.
$env:PATH = (Split-Path -Parent $node) + [IO.Path]::PathSeparator + $env:PATH
$git = Get-Command git.exe -ErrorAction SilentlyContinue
if (-not $git) {
    Write-Warning 'System Git is not installed. Git features are unavailable; chat remains available.'
}
$env:PORT = [string]$Port
$backend = Start-Process -FilePath $node -ArgumentList "`"$serverFile`"" `
    -WorkingDirectory $project -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $stdoutFile -RedirectStandardError $stderrFile

$baseUri = "http://127.0.0.1:$Port$basePath"
$cookieContainer = New-Object System.Net.CookieContainer

function Get-LanCredentials {
    # Startup checks must use the same credentials as the backend, including
    # process-only overrides used by service wrappers and test environments.
    if ($env:CODEX_BROWSER_LAN_PASSWORD) {
        return @{
            username = if ($env:CODEX_BROWSER_LAN_USERNAME) {
                $env:CODEX_BROWSER_LAN_USERNAME
            } else { 'codex' }
            password = $env:CODEX_BROWSER_LAN_PASSWORD
        }
    }
    $file = Join-Path $project 'config\lan-auth.json'
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "LAN credentials file not found: $file"
    }
    $value = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if (-not $value.username -or -not $value.password) {
        throw "LAN credentials file is invalid: $file"
    }
    return @{ username = [string]$value.username; password = [string]$value.password }
}

function Invoke-BackendHttpRequest {
    param(
        [Uri]$Uri,
        [ValidateSet('GET', 'POST')][string]$Method,
        [System.Net.CookieContainer]$Cookies,
        [string]$Body = ''
    )
    # HttpWebRequest lets the script retain the login cookie while refusing
    # redirects, so a 303 login response cannot hide an authentication failure.
    $request = [System.Net.HttpWebRequest]::Create($Uri)
    $request.Method = $Method
    $request.AllowAutoRedirect = $false
    $request.CookieContainer = $Cookies
    if ($Method -eq 'POST') {
        $bytes = [Text.Encoding]::UTF8.GetBytes($Body)
        $request.ContentType = 'application/x-www-form-urlencoded'
        $request.ContentLength = $bytes.Length
        $stream = $request.GetRequestStream()
        try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
    }
    try {
        $response = $request.GetResponse()
    } catch [System.Net.WebException] {
        if (-not $_.Exception.Response) { throw }
        $response = $_.Exception.Response
    }
    try {
        $reader = New-Object IO.StreamReader($response.GetResponseStream())
        try { $content = $reader.ReadToEnd() } finally { $reader.Dispose() }
        return [pscustomobject]@{
            StatusCode = [int]$response.StatusCode
            Content = $content
            Location = $response.Headers['Location']
        }
    } finally {
        $response.Dispose()
    }
}

$httpReady = $false
# A clean installation prepares the complete renderer before listening.
# Stop immediately on process exit; allow a slower disk time for the first build.
$startupDeadline = [DateTime]::UtcNow.AddMinutes(4)
while ([DateTime]::UtcNow -lt $startupDeadline) {
    Start-Sleep -Milliseconds 500
    if ($backend.HasExited) { break }
    try {
        $result = Invoke-BackendHttpRequest -Uri ([Uri]($baseUri + '__bridge/lan-login')) `
            -Method GET -Cookies $cookieContainer
        if ($result.StatusCode -eq 200) {
            $httpReady = $true
            break
        }
    } catch {}
}

if (-not $httpReady) {
    if (-not $backend.HasExited) { Stop-Process -Id $backend.Id -Force }
    $details = if (Test-Path -LiteralPath $stderrFile) {
        (Get-Content -LiteralPath $stderrFile -Tail 12) -join [Environment]::NewLine
    } else { '' }
    throw "Backend did not become ready on port $Port. $details"
}

$appServerReady = $false
try {
    $credentials = Get-LanCredentials
    $encodedUser = [Uri]::EscapeDataString($credentials.username)
    $encodedPassword = [Uri]::EscapeDataString($credentials.password)
    $loginBody = "username=$encodedUser&password=$encodedPassword&next=%2F"
    $login = Invoke-BackendHttpRequest -Uri ([Uri]($baseUri + '__bridge/lan-login')) `
        -Method POST -Cookies $cookieContainer -Body $loginBody
    if ($login.StatusCode -ne 303) {
        throw "LAN login failed during startup check with HTTP $($login.StatusCode)."
    }
} catch {
    if (-not $backend.HasExited) { Stop-Process -Id $backend.Id -Force }
    throw "Backend authentication check failed. $($_.Exception.Message)"
}

for ($attempt = 0; $attempt -lt 40; $attempt++) {
    Start-Sleep -Milliseconds 500
    try {
        $statusResponse = Invoke-BackendHttpRequest -Uri ([Uri]($baseUri + '__bridge/status')) `
            -Method GET -Cookies $cookieContainer
        $status = $statusResponse.Content | ConvertFrom-Json
        if ($statusResponse.StatusCode -eq 200 -and $status.appServer -eq 'running') {
            $appServerReady = $true
            break
        }
    } catch {}
}

if (-not $appServerReady) {
    if (-not $backend.HasExited) { Stop-Process -Id $backend.Id -Force }
    $details = if (Test-Path -LiteralPath $stderrFile) {
        (Get-Content -LiteralPath $stderrFile -Tail 12) -join [Environment]::NewLine
    } else { '' }
    throw "Codex app-server did not become ready on port $Port. $details"
}

Set-Content -LiteralPath $pidFile -Value $backend.Id
Write-Host "Backend ready: http://127.0.0.1:$Port$basePath"
Write-Host "Codex CLI: $env:CODEX_BIN"
Write-Host "Node: $node"
Write-Host "App Server: running"
Write-Host "PID: $($backend.Id)"
Write-Host "Logs: $stdoutFile ; $stderrFile"
