# FACELESS

Production-oriented AI short-video automation platform. Phase 3 turns authenticated, user-owned Series into structured scripts and versioned portrait visual sets on the durable runtime.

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
- deterministic free mock generation plus an optional OpenAI Responses API adapter
- duplicate-aware topic history, revision-safe regeneration, live SSE progress, and durable AI usage records
- consistent 9:16 visual prompting, deterministic local WebP generation, and per-scene image jobs
- versioned visual assets in local or S3-compatible storage, authenticated previews, and storage usage records
- targeted image regeneration, current-revision removal, and validated JPEG/PNG/WebP replacement uploads normalized to 1080×1920

## Requirements

- Node.js 22 or newer
- pnpm 11
- PostgreSQL 17 or newer
- Redis 7-compatible service; Memurai Developer is supported on Windows

FFmpeg is not used until Phase 6.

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

After updating to Phase 3, restart any already-running worker so it loads the visual processor. Both deterministic providers are enabled by default:

```env
AI_LLM_PROVIDER=mock
AI_IMAGE_PROVIDER=mock
MOCK_AI=true
```

To use OpenAI instead, set `AI_LLM_PROVIDER=openai`, `OPENAI_API_KEY`, and optionally `OPENAI_MODEL`. The adapter uses the Responses API with strict JSON Schema output. Never expose the key to browser code.

## Architecture notes

PostgreSQL stores metadata and durable lifecycle state. Media bytes always pass through `StorageProvider`. BullMQ coordinates execution but never replaces product state. Rendering begins only after the revision-specific dependency fan-in is complete and receives an immutable manifest reference. Rendering cannot publish; publishing is produced only by `PublishService` or a scheduler/policy. See [ARCHITECTURE.md](./ARCHITECTURE.md) and [ROADMAP.md](./ROADMAP.md).

## Development without paid services

`AI_LLM_PROVIDER=mock` and `AI_IMAGE_PROVIDER=mock` are the defaults. Topic, script, scene-plan, portrait image, regeneration, and upload flows work without a paid account. Run `pnpm test:phase3:smoke` to verify the complete lifecycle against PostgreSQL and isolated local object storage; test records and files are automatically cleaned up.

## Current boundary

Phase 3 ends at a complete `VISUALS_READY` set with one active image per current-revision scene. TTS, subtitles, rendering, publishing, and analytics remain locked to their later roadmap phases.
