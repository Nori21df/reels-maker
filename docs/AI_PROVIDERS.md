# AI providers

All AI work enters through `AIRouter`. Adapters register capabilities and metadata; direct provider calls from business logic are prohibited. Routing supplies capability-specific retries, quota rejection, circuit breaking, fallback order, and durable usage recording.

## Active capabilities

| Capability | Default | Optional real adapter | Usage unit |
|---|---|---|---|
| LLM | OpenRouter Free Models Router with deterministic fallback | OpenAI Responses API | `TOKEN` |
| Image | Cloudflare FLUX.2 Klein 4B | NVIDIA NIM FLUX.2 Klein 4B | `IMAGE` |
| TTS | Local OmniVoice 0.6B on Windows, deterministic mock elsewhere | OpenAI Audio speech | `AUDIO_SECOND` |

## TTS configuration

```env
AI_TTS_PROVIDER=omnivoice-local # mock | omnivoice-local | openai
OMNIVOICE_TTS_URL=http://127.0.0.1:8100
OMNIVOICE_TTS_MODEL=k2-fsa/OmniVoice
OPENAI_API_KEY=
OPENAI_TTS_MODEL=gpt-4o-mini-tts
FFMPEG_PATH=ffmpeg
FFPROBE_PATH=ffprobe
```

`omnivoice-local` calls the native local service started by `pnpm tts:omnivoice`; the 0.6B model runs on the NVIDIA GPU and costs no API fees. If OmniVoice is unavailable, the job follows the normal retry and DLQ policy. `mock` produces a deterministic audio fixture for development and CI. `openai` calls the server-side `/v1/audio/speech` endpoint and requires an API key. Provider output never becomes authoritative directly: the generation worker normalizes it to mono 48 kHz WAV, stores it through `StorageProvider`, then writes the `Asset` and `VoiceTrack` records.

The OmniVoice package code is Apache-2.0, but the released pretrained model is CC-BY-NC. Do not use that model for commercial production without replacing it with a checkpoint whose license permits the intended use.

The Series stores provider-neutral IDs (`narrator-male-warm`, `narrator-female-clear`, `narrator-male-deep`). Each adapter maps those IDs to an installed or hosted voice, keeping business state portable across providers.

## OpenRouter configuration

```env
AI_LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=
OPENROUTER_MODEL=openrouter/free
```

`openrouter/free` selects an available zero-cost model that supports the structured-output parameters required by the request. Free capacity has lower rate limits and variable availability, so the AI Router keeps the deterministic structured provider as a fallback. API keys remain server-side and must never use a `NEXT_PUBLIC_` prefix.

## Image configuration

```env
AI_IMAGE_PROVIDER=nvidia-nim # cloudflare | nvidia-nim
NVIDIA_NIM_KEY=
NVIDIA_NIM_IMAGE_MODEL=black-forest-labs/flux.2-klein-4b
```

Set `AI_IMAGE_PROVIDER=nvidia-nim` to generate scene visuals through NVIDIA NIM. Faceless uses the safe `reel` preset (`768×1344`) for vertical scenes. The adapter also preserves aspect ratio while enforcing NIM's 512–1568 pixel, 16-pixel-step dimensions and `1,062,400` maximum-pixel area; final assets are normalized to `1080×1920` WebP by the existing visual pipeline. Keep `NVIDIA_NIM_KEY` server-side; never use a `NEXT_PUBLIC_` prefix.
