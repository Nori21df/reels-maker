$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$runtimeRoot = if ($env:QWEN_TTS_RUNTIME_ROOT) { $env:QWEN_TTS_RUNTIME_ROOT } else { Join-Path $projectRoot ".qwen-tts" }
$venvRoot = Join-Path $runtimeRoot "venv"
$python = Join-Path $venvRoot "Scripts\python.exe"
$uvCommand = Get-Command uv -ErrorAction SilentlyContinue
if ($uvCommand) {
  $uv = $uvCommand.Source
} else {
  $uv = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages") -Recurse -Filter uv.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $uv) { throw "uv is not installed. Install it with: winget install --id astral-sh.uv --exact --scope user" }

function Invoke-Uv {
  & $uv @args
  if ($LASTEXITCODE -ne 0) { throw "uv failed with exit code $LASTEXITCODE" }
}

New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
Invoke-Uv python install 3.12
if (-not (Test-Path -LiteralPath $python)) { Invoke-Uv venv --python 3.12 $venvRoot }

Write-Host "Installing PyTorch CUDA runtime..."
Invoke-Uv pip install --python $python "torch==2.11.0" "torchaudio==2.11.0" --index-url https://download.pytorch.org/whl/cu128
Write-Host "Installing Qwen3-TTS..."
Invoke-Uv pip install --python $python "qwen-tts==0.1.1"

& $python -c "import torch; import qwen_tts; print('Qwen3-TTS ready'); print('CUDA:', torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU')"
if ($LASTEXITCODE -ne 0) { throw "Qwen3-TTS validation failed with exit code $LASTEXITCODE" }
Write-Host "Runtime installed at $runtimeRoot"
Write-Host "Start it with: pnpm tts:qwen"
