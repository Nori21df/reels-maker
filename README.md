# FACELESS

Production-oriented AI short-video automation platform. Phase 5 turns authenticated, user-owned Series into structured scripts, versioned portrait visuals, normalized narration audio, and word-timed ASS subtitles on the durable runtime.

## What is included

- Next.js 16, React 19, TypeScript, Tailwind CSS
- PostgreSQL/Prisma product state and Redis/BullMQ execution queues
- separate generation, render, publish, and analytics workers plus DLQs
- local and S3-compatible object storage
- AI router, registry, task retries, quota guard, circuit breaker, usage ledger
- immutable render manifests, fan-in barrier, revision invalidation, scene cache
- separate social registry, mock OAuth refresh/publish/analytics contracts
- durable pipeline events and reconnect-safe SSE snapshot route
- structured Pino logs and dependency-aware health endpoint
- Auth.js sessions with safe local-development credentials and optional Google OAuth
- user-scoped Series create, read, update, delete, pause, and resume flows
- PostgreSQL-backed dashboard totals and responsive Series workspace
- complete dark/light themes with system preference detection and device-local persistence
- structured topic, hook, narration, and scene-plan generation through the AI Router
- OpenRouter Free Models Router with deterministic fallback plus an optional OpenAI Responses API adapter
- duplicate-aware topic history, revision-safe regeneration, live SSE progress, and durable AI usage records
- consistent 9:16 visual prompting, deterministic local WebP generation, and per-scene image jobs
- versioned visual assets in local or S3-compatible storage, authenticated previews, and storage usage records
- targeted image regeneration, current-revision removal, and validated JPEG/PNG/WebP replacement uploads normalized to 1080×1920
- whole-script TTS through the AI Router with local OmniVoice, a deterministic mock, and an optional OpenAI adapter
- immutable/versioned `VoiceTrack` assets normalized by FFmpeg to browser-playable mono 48 kHz WAV
- authenticated audio preview, byte-range delivery, retry-safe jobs, and TTS usage in audio seconds
- provider-first word timestamps with local Whisper alignment fallback
- durable `SubtitleTrack`/`SubtitleCue` timing plus immutable ASS subtitle assets
- short-form 1–5 word cues with safe margins and per-word karaoke highlighting

## Requirements

- Node.js 22 or newer
- pnpm 11
- PostgreSQL 17 or newer
- Redis 7-compatible service; Memurai Developer is supported on Windows
- FFmpeg and ffprobe available on `PATH` (or configured with `FFMPEG_PATH` and `FFPROBE_PATH`)
- NVIDIA GPU with about 4 GB or more VRAM for local OmniVoice (CPU mode is supported but slow)

Phase 5 uses FFmpeg only for narration normalization and validation. Subtitles remain a separate ASS layer; full video rendering remains Phase 6.

## Local setup

Start PostgreSQL and Memurai/Redis, then run:

```powershell
Copy-Item .env.example .env
pnpm install
pnpm db:generate
pnpm db:deploy
pnpm dev
```

Open `http://localhost:3000`. In another terminal, start all isolated worker pools:

```bash
pnpm worker
```

The health endpoint is `GET /api/health`. It returns `200` only when PostgreSQL and Redis are reachable; otherwise it returns a truthful `503 degraded` response.

## Local sign-in

Phase 1 includes a local-only Auth.js credentials provider. Set these values in `.env`:

```env
DEV_AUTH_ENABLED=true
DEV_AUTH_PASSWORD=choose-a-local-password
```

Open `http://localhost:3000/login` and use any valid development email, a display name, and that password. The credentials provider refuses authentication in production. To use Google OAuth, configure `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; do not enable development credentials for a deployed environment.

Docker is optional. Developers who prefer containers may run `docker compose up -d`; the application uses the same `DATABASE_URL` and `REDIS_URL` either way.

## Validation

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Run one worker pool independently with `pnpm worker:generation`, `pnpm worker:render`, `pnpm worker:publish`, or `pnpm worker:analytics`.

For local neural narration, this Windows setup uses the existing OmniVoice environment under `E:\OmniVoice`. Validate it, then start the persistent local service:

```powershell
pnpm subtitles:setup
pnpm tts:omnivoice:check
pnpm tts:omnivoice
```

Leave the OmniVoice service running, then restart any already-running worker in another terminal. OmniVoice failures are surfaced to the job retry/DLQ flow instead of silently changing voices.

Subtitle fallback runs in a separate `faster-whisper` process on port `8102`, using `small.en` with CPU INT8. This avoids loading PyTorch Whisper in the OmniVoice process and keeps alignment memory near 1 GB. Install its isolated runtime once with `pnpm subtitles:setup`; models are cached under `E:\OmniVoice\models\faster-whisper`.

OmniVoice local inference has no per-request API charge. Its code is Apache-2.0, while the released pretrained model is CC-BY-NC and therefore restricted to non-commercial use. See the [official OmniVoice repository](https://github.com/k2-fsa/OmniVoice).

```env
AI_LLM_PROVIDER=openrouter
AI_IMAGE_PROVIDER=nvidia-nim
AI_TTS_PROVIDER=omnivoice-local
OPENROUTER_API_KEY=
OPENROUTER_MODEL=openrouter/free
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_KEY=
CLOUDFLARE_IMAGE_MODEL=@cf/black-forest-labs/flux-2-klein-4b
NVIDIA_NIM_KEY=
NVIDIA_NIM_IMAGE_MODEL=black-forest-labs/flux.2-klein-4b
OMNIVOICE_TTS_URL=http://127.0.0.1:8101
OMNIVOICE_TTS_MODEL=k2-fsa/OmniVoice
SUBTITLE_ALIGNMENT_PROVIDER=faster-whisper-local
SUBTITLE_ALIGNMENT_URL=http://127.0.0.1:8102
SUBTITLE_ALIGNMENT_MODEL=small.en
MOCK_AI=true
```

The local profile uses OpenRouter's `openrouter/free` route for structured topic, script, and scene generation. Set `AI_IMAGE_PROVIDER=nvidia-nim` and `NVIDIA_NIM_KEY` to generate visuals with NVIDIA NIM FLUX.2 Klein 4B at the renderer's native portrait dimensions, then normalize the result to WebP. Set `AI_IMAGE_PROVIDER=cloudflare` to retain the Cloudflare adapter. Mock image generation is not registered, and prior mock assets are never reused in a new revision. OpenRouter generation can still fall back to its deterministic provider. To use OpenAI instead, set `AI_LLM_PROVIDER=openai` and/or `AI_TTS_PROVIDER=openai`, `OPENAI_API_KEY`, and optionally `OPENAI_MODEL` / `OPENAI_TTS_MODEL`. Never expose provider keys to browser code.

## Architecture notes

PostgreSQL stores metadata and durable lifecycle state. Media bytes always pass through `StorageProvider`. BullMQ coordinates execution but never replaces product state. Rendering begins only after the revision-specific dependency fan-in is complete and receives an immutable manifest reference. Rendering cannot publish; publishing is produced only by `PublishService` or a scheduler/policy. See [ARCHITECTURE.md](./ARCHITECTURE.md) and [ROADMAP.md](./ROADMAP.md).

## Development without paid services

The checked-in example selects `AI_LLM_PROVIDER=openrouter` with `OPENROUTER_MODEL=openrouter/free`; the schema-level fallback remains `mock` when no provider is configured. Images remain deterministic and free. On Windows, `AI_TTS_PROVIDER=omnivoice-local` provides neural offline narration without an API key after the model is downloaded; `mock` remains available for tests. OmniVoice supports more than 600 languages and the current provider uses voice-design prompts for the three provider-neutral narrator choices. Run `pnpm test:phase4:smoke` to verify the complete visual/voice revision lifecycle against PostgreSQL and isolated local object storage; test records and files are automatically cleaned up.

Run `pnpm test:phase5:smoke` to verify automatic voice-to-subtitle chaining, cue persistence, ASS output, and immutable realignment against PostgreSQL and isolated local storage.

## YouTube publishing

Publishing defaults to the deterministic `mock` provider (`SOCIAL_PROVIDER=mock`), which records `PublishJob` history and `PublishedPost` rows without external calls. To enable real uploads, set `SOCIAL_PROVIDER=youtube` with `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `SOCIAL_OAUTH_REDIRECT_URL` (`http://localhost:3000/api/social/oauth/callback`), plus a 32-byte base64 `TOKEN_ENCRYPTION_KEY` for encrypted token storage. `YOUTUBE_PRIVACY_STATUS` (default `private`) and optional `YOUTUBE_API_KEY` are supported. The video workspace shows a Publishing panel once a video has a `READY` final asset. See [SOCIAL_APIS.md](./SOCIAL_APIS.md).

## Current boundary

Phase 6 renders a validated vertical MP4; Phase 9 publishes it to YouTube (or the mock provider) with durable `PublishJob` history. TikTok, Facebook Reels, publish scheduling, and analytics collection remain locked to their later roadmap phases.
