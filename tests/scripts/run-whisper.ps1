$ErrorActionPreference = "Stop"

$runtimeRoot = if ($env:OMNIVOICE_RUNTIME_ROOT) {
    $env:OMNIVOICE_RUNTIME_ROOT
} else {
    "E:\OmniVoice"
}

$alignmentPython = Join-Path $runtimeRoot "alignment-env\Scripts\python.exe"
$serverScript = "E:\Enless\tests\scripts\faster_whisper_server.py"

if (-not (Test-Path -LiteralPath $alignmentPython)) {
    throw "faster-whisper runtime is missing at $alignmentPython. Run: pnpm subtitles:setup"
}

if (-not (Test-Path -LiteralPath $serverScript)) {
    throw "Whisper server script is missing at $serverScript"
}

if (-not $env:FASTER_WHISPER_MODEL) {
    $env:FASTER_WHISPER_MODEL = "small.en"
}

if (-not $env:FASTER_WHISPER_HOST) {
    $env:FASTER_WHISPER_HOST = "127.0.0.1"
}

if (-not $env:FASTER_WHISPER_PORT) {
    $env:FASTER_WHISPER_PORT = "8102"
}

if (-not $env:FASTER_WHISPER_DEVICE) {
    $env:FASTER_WHISPER_DEVICE = "cpu"
}

if (-not $env:FASTER_WHISPER_COMPUTE_TYPE) {
    $env:FASTER_WHISPER_COMPUTE_TYPE = "int8"
}

if (-not $env:FASTER_WHISPER_DOWNLOAD_ROOT) {
    $env:FASTER_WHISPER_DOWNLOAD_ROOT = Join-Path $runtimeRoot "models\faster-whisper"
}

Write-Host ""
Write-Host "Starting Faster-Whisper..."
Write-Host "Host: $($env:FASTER_WHISPER_HOST)"
Write-Host "Port: $($env:FASTER_WHISPER_PORT)"
Write-Host "Model: $($env:FASTER_WHISPER_MODEL)"
Write-Host "Device: $($env:FASTER_WHISPER_DEVICE)"
Write-Host "Compute type: $($env:FASTER_WHISPER_COMPUTE_TYPE)"
Write-Host ""

try {
    $healthUrl = "http://$($env:FASTER_WHISPER_HOST):$($env:FASTER_WHISPER_PORT)/health"
    $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2

    if ($health.status -eq "ready") {
        Write-Host "Faster-Whisper is already running at $healthUrl"
        exit 0
    }
} catch {
    # Service is not running yet.
}

& $alignmentPython $serverScript

if ($LASTEXITCODE -ne 0) {
    throw "Faster-Whisper exited with code $LASTEXITCODE"
}
