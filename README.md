# FACELESS

Production-oriented foundation for an AI short-video automation platform. Phase 0 establishes the architecture and developer runtime only; Series CRUD and media generation begin in later phases.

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

Docker is optional. Developers who prefer containers may run `docker compose up -d`; the application uses the same `DATABASE_URL` and `REDIS_URL` either way.

## Validation

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Run one worker pool independently with `pnpm worker:generation`, `pnpm worker:render`, `pnpm worker:publish`, or `pnpm worker:analytics`.

## Architecture notes

PostgreSQL stores metadata and durable lifecycle state. Media bytes always pass through `StorageProvider`. BullMQ coordinates execution but never replaces product state. Rendering begins only after the revision-specific dependency fan-in is complete and receives an immutable manifest reference. Rendering cannot publish; publishing is produced only by `PublishService` or a scheduler/policy. See [ARCHITECTURE.md](./ARCHITECTURE.md) and [ROADMAP.md](./ROADMAP.md).

## Development without paid services

`MOCK_AI=true` is the default. The architecture tests use deterministic AI and social adapters, temporary local object storage, and an in-memory queue broker. Real provider SDKs and credentials are deliberately absent from Phase 0.

## Current boundary

The dashboard is a system-readiness surface, not a fake working product. Controls for Series, generation, rendering, and publishing remain disabled until their respective phases deliver durable behavior.
