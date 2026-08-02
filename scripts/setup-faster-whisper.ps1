$ErrorActionPreference = "Stop"

$runtimeRoot = if ($env:OMNIVOICE_RUNTIME_ROOT) { $env:OMNIVOICE_RUNTIME_ROOT } else { "E:\OmniVoice" }
$systemPython = if ($env:FACELESS_PYTHON) { $env:FACELESS_PYTHON } else { Join-Path $env:LOCALAPPDATA "Programs\Python\Python314\python.exe" }
$environmentRoot = Join-Path $runtimeRoot "alignment-env"
$python = Join-Path $environmentRoot "Scripts\python.exe"

if (-not (Test-Path -LiteralPath $systemPython)) { throw "Python 3.14 is missing at $systemPython" }
if (-not (Test-Path -LiteralPath $python)) { & $systemPython -m venv $environmentRoot }
& $python -m pip install --disable-pip-version-check -r (Join-Path $PSScriptRoot "faster-whisper-requirements.txt")
if ($LASTEXITCODE -ne 0) { throw "faster-whisper installation failed with exit code $LASTEXITCODE" }
Write-Host "faster-whisper runtime ready at $environmentRoot"
