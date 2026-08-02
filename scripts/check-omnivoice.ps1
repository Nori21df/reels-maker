$ErrorActionPreference = "Stop"

$runtimeRoot = if ($env:OMNIVOICE_RUNTIME_ROOT) { $env:OMNIVOICE_RUNTIME_ROOT } else { "E:\OmniVoice" }
$python = Join-Path $runtimeRoot "omnivoice-env\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $python)) { throw "OmniVoice runtime is missing at $python" }

& $python -c "import torch, omnivoice; print('OmniVoice:', omnivoice.__version__); print('CUDA:', torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU'); print('PyTorch:', torch.__version__)"
if ($LASTEXITCODE -ne 0) { throw "OmniVoice validation failed with exit code $LASTEXITCODE" }
Write-Host "OmniVoice runtime ready at $runtimeRoot"
Write-Host "Start it with: pnpm tts:omnivoice"
