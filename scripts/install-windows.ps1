# install-windows.ps1 — binaries only. Everything after this is node scripts/setup.mjs.
#
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -NoPull
#
# Re-runnable: every step checks first and skips what is already there.

param(
    [switch]$NoPull,
    [switch]$Force,
    [switch]$Cloud,
    [string]$Model
)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

function Write-Step($message) { Write-Host "`n$message" -ForegroundColor Cyan }
function Write-Note($message) { Write-Host "    $message" }

function Update-Path {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

function Test-Command($name) {
    return [bool](Get-Command $name -ErrorAction SilentlyContinue)
}

if (-not (Test-Command "winget")) {
    Write-Host "`nWindows Package Manager (winget) is required." -ForegroundColor Red
    Write-Note "Install 'App Installer' from the Microsoft Store, then run this script again."
    exit 1
}

Write-Step "Windows setup"

# --- Godot 4.7+ -------------------------------------------------------------
Write-Step "Godot"
if (Test-Command "godot") {
    Write-Note "already installed: $(godot --version)"
} else {
    Write-Note "installing Godot (~120 MB)"
    winget install --exact --id GodotEngine.GodotEngine --accept-package-agreements --accept-source-agreements
    Update-Path
    if (-not (Test-Command "godot")) {
        Write-Host "`nGodot installed but 'godot' is not on PATH." -ForegroundColor Yellow
        Write-Note "Find Godot.exe (default: $env:LOCALAPPDATA\Programs\Godot), add its folder to PATH,"
        Write-Note "then re-run this script. doctor.mjs will confirm it."
    }
}

# --- Ollama -----------------------------------------------------------------
Write-Step "Ollama"
if (Test-Command "ollama") {
    Write-Note "already installed: $(ollama --version)"
} else {
    Write-Note "installing Ollama"
    winget install --exact --id Ollama.Ollama --accept-package-agreements --accept-source-agreements
    Update-Path
}
try {
    Invoke-WebRequest -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3 -UseBasicParsing | Out-Null
    Write-Note "Ollama is running"
} catch {
    Write-Note "starting the Ollama app"
    Start-Process "$env:LOCALAPPDATA\Programs\Ollama\ollama app.exe" -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 4
}

# --- uv (runs the Godot AI MCP server) --------------------------------------
Write-Step "uv"
if (Test-Command "uv") {
    Write-Note "already installed: $(uv --version)"
} else {
    powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
    Update-Path
}

# --- pi ---------------------------------------------------------------------
Write-Step "pi"
if (Test-Command "pi") {
    Write-Note "already installed: $(pi --version)"
} else {
    Write-Note "installing pi (pins its own node, so you do not need node installed)"
    powershell -c "irm https://pi.dev/install.ps1 | iex"
    Update-Path
}

# --- the cross-platform half ------------------------------------------------
if (-not (Test-Command "node")) {
    Write-Host "`npi was just installed, and node came with it, but this window cannot see it yet." -ForegroundColor Yellow
    Write-Note "Open a new PowerShell window and run:"
    Write-Note "cd $((Get-Location).Path); node scripts\setup.mjs"
    exit 0
}

Write-Step "configuring pi, models, the godot skill and the LSP"
$arguments = @()
if ($NoPull) { $arguments += "--no-pull" }
if ($Force) { $arguments += "--force" }
if ($Cloud) { $arguments += "--cloud" }
if ($Model) { $arguments += @("--model", $Model) }

node scripts/setup.mjs @arguments
