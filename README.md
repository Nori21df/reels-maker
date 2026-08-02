# FACELESS

Production-oriented AI short-video automation platform. Phase 4 turns authenticated, user-owned Series into structured scripts, versioned portrait visuals, and normalized narration audio on the durable runtime.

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
- whole-script TTS through the AI Router with local Qwen3-TTS, free Windows SAPI fallback, a deterministic mock, and optional OpenAI adapter
- immutable/versioned `VoiceTrack` assets normalized by FFmpeg to browser-playable mono 48 kHz WAV
- authenticated audio preview, byte-range delivery, retry-safe jobs, and TTS usage in audio seconds

## Requirements

- Node.js 22 or newer
- pnpm 11
- PostgreSQL 17 or newer
- Redis 7-compatible service; Memurai Developer is supported on Windows
- FFmpeg and ffprobe available on `PATH` (or configured with `FFMPEG_PATH` and `FFPROBE_PATH`)
- NVIDIA GPU with about 4 GB or more VRAM for local Qwen3-TTS (CPU mode is supported but slow)

Phase 4 uses FFmpeg only for narration normalization and validation. Full video rendering remains Phase 6.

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

For free local neural narration, install the isolated Qwen3-TTS runtime once. It uses Python 3.12 and stores its environment and downloaded model under `E:\Enless\.qwen-tts` (ignored by Git):

```powershell
pnpm tts:qwen:setup
pnpm tts:qwen
```

Leave the Qwen service running, then restart any already-running worker in another terminal. Qwen is primary and Windows SAPI is the automatic fallback if the local service is unavailable:

The Qwen3-TTS code and released model are Apache-2.0 licensed; local inference has no per-request API charge. See the [official Qwen3-TTS repository](https://github.com/QwenLM/Qwen3-TTS).

```env
AI_LLM_PROVIDER=openrouter
AI_IMAGE_PROVIDER=mock
AI_TTS_PROVIDER=qwen-local
OPENROUTER_API_KEY=
OPENROUTER_MODEL=openrouter/free
QWEN_TTS_URL=http://127.0.0.1:8100
QWEN_TTS_MODEL=Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice
MOCK_AI=true
```

The local profile uses OpenRouter's `openrouter/free` route for structured topic, script, and scene generation. If its free quota or capacity is unavailable, generation falls back to the deterministic provider. To use OpenAI instead, set `AI_LLM_PROVIDER=openai` and/or `AI_TTS_PROVIDER=openai`, `OPENAI_API_KEY`, and optionally `OPENAI_MODEL` / `OPENAI_TTS_MODEL`. Never expose either provider key to browser code.

## Architecture notes

PostgreSQL stores metadata and durable lifecycle state. Media bytes always pass through `StorageProvider`. BullMQ coordinates execution but never replaces product state. Rendering begins only after the revision-specific dependency fan-in is complete and receives an immutable manifest reference. Rendering cannot publish; publishing is produced only by `PublishService` or a scheduler/policy. See [ARCHITECTURE.md](./ARCHITECTURE.md) and [ROADMAP.md](./ROADMAP.md).

## Development without paid services

The checked-in example selects `AI_LLM_PROVIDER=openrouter` with `OPENROUTER_MODEL=openrouter/free`; the schema-level fallback remains `mock` when no provider is configured. Images remain deterministic and free. On Windows, `AI_TTS_PROVIDER=qwen-local` provides neural offline narration without an API key after the model is downloaded; `windows-sapi` and `mock` remain available. Qwen3-TTS supports English, Chinese, French, German, Italian, Japanese, Korean, Portuguese, Russian, and Spanish; this local integration intentionally does not target Vietnamese. Run `pnpm test:phase4:smoke` to verify the complete visual/voice revision lifecycle against PostgreSQL and isolated local object storage; test records and files are automatically cleaned up.

## Current boundary

Phase 4 ends at `VOICE_READY` with one normalized, previewable whole-narration track for the current revision. Subtitle timing, final video rendering, publishing, and analytics remain locked to their later roadmap phases.
