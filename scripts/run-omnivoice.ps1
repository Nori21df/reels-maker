$ErrorActionPreference = "Stop"

$runtimeRoot = if ($env:OMNIVOICE_RUNTIME_ROOT) { $env:OMNIVOICE_RUNTIME_ROOT } else { "E:\OmniVoice" }
$python = Join-Path $runtimeRoot "omnivoice-env\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $python)) { throw "OmniVoice runtime is missing at $python" }
$alignmentPython = Join-Path $runtimeRoot "alignment-env\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $alignmentPython)) { throw "faster-whisper runtime is missing. Run: pnpm subtitles:setup" }

if (-not $env:HF_HOME) { $env:HF_HOME = Join-Path $runtimeRoot "models" }
if (-not $env:OMNIVOICE_TTS_MODEL) { $env:OMNIVOICE_TTS_MODEL = "k2-fsa/OmniVoice" }
if (-not $env:OMNIVOICE_TTS_HOST) { $env:OMNIVOICE_TTS_HOST = "127.0.0.1" }
if (-not $env:OMNIVOICE_TTS_PORT) { $env:OMNIVOICE_TTS_PORT = "8100" }
if (-not $env:OMNIVOICE_TTS_NUM_STEPS) { $env:OMNIVOICE_TTS_NUM_STEPS = "32" }
if (-not $env:OMNIVOICE_TTS_GUIDANCE_SCALE) { $env:OMNIVOICE_TTS_GUIDANCE_SCALE = "2.0" }
if (-not $env:OMNIVOICE_TTS_CHUNK_DURATION) { $env:OMNIVOICE_TTS_CHUNK_DURATION = "12.0" }
if (-not $env:OMNIVOICE_TTS_CHUNK_THRESHOLD) { $env:OMNIVOICE_TTS_CHUNK_THRESHOLD = "18.0" }
if (-not $env:FASTER_WHISPER_MODEL) { $env:FASTER_WHISPER_MODEL = "small.en" }
if (-not $env:FASTER_WHISPER_HOST) { $env:FASTER_WHISPER_HOST = "127.0.0.1" }
if (-not $env:FASTER_WHISPER_PORT) { $env:FASTER_WHISPER_PORT = "8101" }
if (-not $env:FASTER_WHISPER_DEVICE) { $env:FASTER_WHISPER_DEVICE = "cpu" }
if (-not $env:FASTER_WHISPER_COMPUTE_TYPE) { $env:FASTER_WHISPER_COMPUTE_TYPE = "int8" }
if (-not $env:FASTER_WHISPER_DOWNLOAD_ROOT) { $env:FASTER_WHISPER_DOWNLOAD_ROOT = Join-Path $runtimeRoot "models\faster-whisper" }

$logRoot = Join-Path $runtimeRoot "logs"
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null
$aligner = $null
try { $ready = (Invoke-RestMethod -Uri "http://127.0.0.1:$($env:FASTER_WHISPER_PORT)/health" -TimeoutSec 2).status -eq "ready" } catch { $ready = $false }
if (-not $ready) {
  $aligner = Start-Process -FilePath $alignmentPython -ArgumentList (Join-Path $PSScriptRoot "faster_whisper_server.py") -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logRoot "faster-whisper.out.log") -RedirectStandardError (Join-Path $logRoot "faster-whisper.err.log") -PassThru
}

$deadline = (Get-Date).AddMinutes(5)
do {
  if ($aligner -and $aligner.HasExited) { throw "faster-whisper stopped during startup. Check $logRoot" }
  try { $ready = (Invoke-RestMethod -Uri "http://127.0.0.1:$($env:FASTER_WHISPER_PORT)/health" -TimeoutSec 2).status -eq "ready" } catch { $ready = $false }
  if (-not $ready) { Start-Sleep -Seconds 2 }
} while (-not $ready -and (Get-Date) -lt $deadline)
if (-not $ready) { if ($aligner) { Stop-Process -Id $aligner.Id -Force }; throw "faster-whisper did not become ready within 5 minutes" }

try { & $python (Join-Path $PSScriptRoot "omnivoice_tts_server.py") }
finally { if ($aligner -and -not $aligner.HasExited) { Stop-Process -Id $aligner.Id -Force } }
