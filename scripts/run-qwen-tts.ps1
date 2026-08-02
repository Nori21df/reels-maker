$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$runtimeRoot = if ($env:QWEN_TTS_RUNTIME_ROOT) { $env:QWEN_TTS_RUNTIME_ROOT } else { Join-Path $projectRoot ".qwen-tts" }
$python = Join-Path $runtimeRoot "venv\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $python)) { throw "Qwen3-TTS runtime is missing. Run: pnpm tts:qwen:setup" }

if (-not $env:HF_HOME) { $env:HF_HOME = Join-Path $runtimeRoot "models" }
if (-not $env:QWEN_TTS_MODEL) { $env:QWEN_TTS_MODEL = "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice" }
if (-not $env:QWEN_TTS_HOST) { $env:QWEN_TTS_HOST = "127.0.0.1" }
if (-not $env:QWEN_TTS_PORT) { $env:QWEN_TTS_PORT = "8100" }
if (-not $env:QWEN_TTS_ATTENTION) { $env:QWEN_TTS_ATTENTION = "sdpa" }

& $python (Join-Path $PSScriptRoot "qwen_tts_server.py")
