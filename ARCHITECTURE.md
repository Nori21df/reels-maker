# FACELESS Architecture

This document describes the Phase 0 platform skeleton. Architecture V4 is authoritative; earlier requirements supply detail where they do not conflict.

## Principles

- PostgreSQL is the source of truth for product state and metadata. It never stores generated media bytes.
- Object Storage is the shared media bus between generation and rendering.
- Redis/BullMQ carries transient work and live events, not authoritative state.
- Application services own lifecycle transitions. Workers execute bounded tasks and never trigger unrelated domains.
- Every worker persists its durable result before publishing a realtime event.
- Jobs, assets, manifests, and invalidation decisions are revision-aware and idempotent.

## Repository ownership

```text
apps/
  web/                       Next.js dashboard, route handlers, SSE
  workers/                   separate generation/render/publish/analytics entrypoints
packages/
  ai/                        AI router, registry, quota, circuit breaker, retry
  config/                    validated environment configuration
  db/                        Prisma schema/client and persistence boundaries
  pipeline/                  lifecycle, fan-in, revisions, invalidation, DLQ
  queue/                     queue topology and BullMQ/in-memory brokers
  renderer/                  immutable manifests, cache, render retry policy
  social/                    independent social registry and OAuth lifecycle
  storage/                   local and S3-compatible object storage
  shared/                    domain types, errors, hashing, logging
infra/                       local infrastructure notes
docs/                        focused subsystem documentation
```

The Phase 0 implementation keeps packages source-based under one lockfile. Runtime entrypoints and queue concurrency remain separate.

## Runtime topology

```mermaid
flowchart TD
  Web["Next.js dashboard / API"] --> Services["Application services"]
  Services --> PG[(PostgreSQL)]
  Services --> Q[(Redis / BullMQ)]
  Q --> GW["Generation workers"]
  Q --> RW["Render workers"]
  Q --> PW["Publish workers"]
  Q --> AW["Analytics workers"]
  GW --> AI["AI router"]
  GW --> OS["Object storage"]
  RW --> OS
  RW --> PG
  GW --> PG
  PW --> Social["Social provider registry"]
  AW --> Social
  PG --> SSE["Durable snapshot"]
  Q --> SSE
  SSE --> Web
```

## Queue ownership

| Queue | Producers | Consumer | Policy |
|---|---|---|---|
| `generation-queue` | `VideoPipelineService`, `RevisionService` | Generation workers | provider/task-aware retries |
| `render-queue` | `VideoPipelineService` after fan-in | Render workers | independent render retry policy |
| `publish-queue` | `PublishService`, schedulers, auto-policy | Publish workers | per-platform retry/rate limits |
| `analytics-queue` | `AnalyticsScheduler` | Analytics workers | adaptive polling |

Each has a matching finite dead-letter queue and a durable `DeadLetterJob` record.

## Durable generation-to-render flow

1. A service creates generation jobs for revision N.
2. A generation worker writes bytes to `StorageProvider`, then persists the `Asset` and marks a `PipelineDependency` ready in one durable transition.
3. `DependencyService` evaluates the complete required set using PostgreSQL.
4. An atomic transition creates one immutable `RenderManifest` and one deterministic identity, `render:{videoProjectId}:{revision}`.
5. A render worker loads only the manifest ID, resolves active asset records, reads their object keys, and writes the final output back through storage.
6. The worker records render/storage usage, marks the project ready, commits, then emits the live event.

## AI routing

Business logic calls `AIRouter.execute(task)` only. The router filters registered providers by capability, enabled state, local quota, and circuit state. It applies a task policy, records failures, retries retryable faults, falls back by priority, and emits a `UsageRecord` for successful paid operations. Circuit state can use Redis in production and an in-memory store in tests.

## Revisions and invalidation

`RevisionService` is the sole mutation boundary for generated state. It increments the revision when required, maps the edit type to dependencies, preserves unaffected assets, and schedules the minimum work.

| Edit | Invalidated |
|---|---|
| image replacement | scene render, final composition |
| visual prompt | scene image, scene render, final composition |
| narration | scene TTS, alignment/subtitles, scene render, final composition |
| scene reorder | final composition and transition-bound intermediates |
| subtitle style | subtitle render layer, final composition |

Stale jobs cannot activate assets for a newer revision.

## Realtime state

On SSE connect, the route first returns a snapshot reconstructed from PostgreSQL and then subscribes to Redis Pub/Sub. Event loss therefore cannot corrupt the UI. Event persistence precedes publication.

## Security boundary

Provider secrets and encrypted OAuth credentials stay server-side. API inputs are Zod-validated and every Series query includes the authenticated `userId`. Phase 1 uses Auth.js JWT sessions, a development-only credentials provider, and optional Google OAuth. The development provider is rejected in production unless an explicit one-process smoke-test override is supplied.

## Phase 0 deliberate limits

No real AI provider, FFmpeg media rendering, social API connection, or production scheduler is implemented. Mocks prove architectural behavior without paid credentials. The S3-compatible adapter is present but local storage is the development default. Series CRUD is now implemented as the Phase 1 product layer.
