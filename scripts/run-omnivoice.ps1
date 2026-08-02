$ErrorActionPreference = "Stop"

$runtimeRoot = if ($env:OMNIVOICE_RUNTIME_ROOT) { $env:OMNIVOICE_RUNTIME_ROOT } else { "E:\OmniVoice" }
$python = Join-Path $runtimeRoot "omnivoice-env\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $python)) { throw "OmniVoice runtime is missing at $python" }

if (-not $env:HF_HOME) { $env:HF_HOME = Join-Path $runtimeRoot "models" }
if (-not $env:OMNIVOICE_TTS_MODEL) { $env:OMNIVOICE_TTS_MODEL = "k2-fsa/OmniVoice" }
if (-not $env:OMNIVOICE_TTS_HOST) { $env:OMNIVOICE_TTS_HOST = "127.0.0.1" }
if (-not $env:OMNIVOICE_TTS_PORT) { $env:OMNIVOICE_TTS_PORT = "8100" }
if (-not $env:OMNIVOICE_TTS_NUM_STEPS) { $env:OMNIVOICE_TTS_NUM_STEPS = "16" }
if (-not $env:OMNIVOICE_ASR_MODEL) { $env:OMNIVOICE_ASR_MODEL = "openai/whisper-large-v3-turbo" }
if (-not $env:OMNIVOICE_ASR_DEVICE) { $env:OMNIVOICE_ASR_DEVICE = "cpu" }

& $python (Join-Path $PSScriptRoot "omnivoice_tts_server.py")
