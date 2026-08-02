# AI providers

All AI work enters through `AIRouter`. Adapters register capabilities and metadata; direct provider calls from business logic are prohibited. Routing supplies capability-specific retries, quota rejection, circuit breaking, fallback order, and durable usage recording.

## Active capabilities

| Capability | Default | Optional real adapter | Usage unit |
|---|---|---|---|
| LLM | OpenRouter Free Models Router with deterministic fallback | OpenAI Responses API | `TOKEN` |
| Image | deterministic portrait WebP mock | later phase | `IMAGE` |
| TTS | Local Qwen3-TTS 0.6B on Windows, deterministic mock elsewhere | Windows SAPI fallback / OpenAI Audio speech | `AUDIO_SECOND` |

## TTS configuration

```env
AI_TTS_PROVIDER=qwen-local # mock | qwen-local | windows-sapi | openai
QWEN_TTS_URL=http://127.0.0.1:8100
QWEN_TTS_MODEL=Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice
OPENAI_API_KEY=
OPENAI_TTS_MODEL=gpt-4o-mini-tts
FFMPEG_PATH=ffmpeg
FFPROBE_PATH=ffprobe
```

`qwen-local` calls the native local service started by `pnpm tts:qwen`; the 0.6B CustomVoice model runs on the NVIDIA GPU, costs no API fees, and supports the project's English narration workflow. On Windows, the router falls back to `windows-sapi` when the Qwen service is unavailable. `mock` produces a deterministic audio fixture for development and CI. `openai` calls the server-side `/v1/audio/speech` endpoint and requires an API key. Provider output never becomes authoritative directly: the generation worker normalizes it to mono 48 kHz WAV, stores it through `StorageProvider`, then writes the `Asset` and `VoiceTrack` records.

The Series stores provider-neutral IDs (`narrator-male-warm`, `narrator-female-clear`, `narrator-male-deep`). Each adapter maps those IDs to an installed or hosted voice, keeping business state portable across providers.

## OpenRouter configuration

```env
AI_LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=
OPENROUTER_MODEL=openrouter/free
```

`openrouter/free` selects an available zero-cost model that supports the structured-output parameters required by the request. Free capacity has lower rate limits and variable availability, so the AI Router keeps the deterministic structured provider as a fallback. API keys remain server-side and must never use a `NEXT_PUBLIC_` prefix.
