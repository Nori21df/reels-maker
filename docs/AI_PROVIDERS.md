# AI providers

All AI work enters through `AIRouter`. Adapters register capabilities and metadata; direct provider calls from business logic are prohibited. Routing supplies capability-specific retries, quota rejection, circuit breaking, fallback order, and durable usage recording.

## Active capabilities

| Capability | Default | Optional real adapter | Usage unit |
|---|---|---|---|
| LLM | deterministic structured mock | OpenAI Responses API | `TOKEN` |
| Image | deterministic portrait WebP mock | later phase | `IMAGE` |
| TTS | Windows SAPI on Windows, deterministic mock elsewhere | OpenAI Audio speech | `AUDIO_SECOND` |

## TTS configuration

```env
AI_TTS_PROVIDER=windows-sapi # mock | windows-sapi | openai
OPENAI_API_KEY=
OPENAI_TTS_MODEL=gpt-4o-mini-tts
FFMPEG_PATH=ffmpeg
FFPROBE_PATH=ffprobe
```

`windows-sapi` is free, native, and offline but Windows-only. `mock` produces a deterministic audio fixture for development and CI. `openai` calls the server-side `/v1/audio/speech` endpoint and requires an API key. Provider output never becomes authoritative directly: the generation worker normalizes it to mono 48 kHz WAV, stores it through `StorageProvider`, then writes the `Asset` and `VoiceTrack` records.

The Series stores provider-neutral IDs (`narrator-male-warm`, `narrator-female-clear`, `narrator-male-deep`). Each adapter maps those IDs to an installed or hosted voice, keeping business state portable across providers.
