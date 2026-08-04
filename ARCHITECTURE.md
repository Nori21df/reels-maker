# FACELESS Architecture

This document describes the platform through Phase 5. Architecture V4 is authoritative; earlier requirements supply detail where they do not conflict.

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

Phase 3 registers an image capability independently from the LLM capability. `generate-visual` jobs combine a project-level visual style prefix with the scene prompt, request a portrait image through the router, write bytes through `StorageProvider`, then atomically persist an `Asset`, resolve the scene dependency, update progress, and emit SSE state. The free provider produces deterministic WebP fixtures; provider selection remains configuration-driven.

Phase 4 registers TTS independently from both LLM and image capabilities. `VoiceGenerationService` persists `voice-track=PENDING` before enqueueing `voice:{videoProjectId}:{revision}`. The generation worker synthesizes the complete narration through `AIRouter`, normalizes the provider output with FFmpeg, validates mono 48 kHz audio with ffprobe, writes the immutable WAV through `StorageProvider`, and commits `Asset`, `VoiceTrack`, dependency, project status, and event before publishing SSE. `VOICE_READY` is reached at 65%.

Phase 5 automatically enqueues `generate-subtitles` after the voice transition commits. Provider word timestamps take priority. When absent, the worker sends narration audio to an isolated faster-whisper service using `small.en` with CPU INT8, reconciles recognized words to the canonical script, and rejects low-match or invalid timing rather than evenly dividing the track. Keeping CTranslate2 alignment separate from GPU OmniVoice prevents the two models from sharing one Python/PyTorch memory space. The worker groups one to five words per cue, writes a portrait-safe ASS file with karaoke highlighting to `StorageProvider`, then atomically persists `SubtitleTrack`, ordered `SubtitleCue` rows, the `subtitles` dependency, and `SUBTITLES_READY` at 75%. Manual realignment marks the prior track inactive and creates a new immutable timing and ASS version.

Phase 9 publishes through the social registry. `PublishService` enqueues a deterministic `publish:{videoProjectId}:{socialAccountId}:{platform}` job (with BullMQ delay for scheduling); the publish worker validates the project/account/final asset, refreshes provider credentials, streams the final MP4 through the provider's resumable upload, and atomically commits `PublishJob` READY, `PublishedPost`, `PUBLISHED`, and a `publish.completed` event in one serializable transaction. Reauth failures keep the job paused at `REAUTH_REQUIRED` for user reconnection; exhausted permanent failures are captured in the publish DLQ and return the video to `READY` for retry. Real provider tokens are encrypted with AES-256-GCM under `TOKEN_ENCRYPTION_KEY`; every provider call is usage-ledgered.

The provider-neutral Series voice IDs map inside adapters. OmniVoice supplies local neural speech, the deterministic mock keeps tests portable, and OpenAI uses the Audio speech endpoint when explicitly configured. All successful providers record `TTS` usage in `AUDIO_SECOND`. The UI discloses that playback is synthetic.

Scene image lineages use `scene:{index}:image`. Regeneration creates a new project revision and a new asset version for only the selected lineage. Unchanged current assets receive revision-specific metadata rows pointing to the same immutable object, avoiding duplicate generation and storage. Uploads follow the same path after server-side MIME, size, decode, and 1080×1920 normalization checks. Removing an image creates a revision with that lineage intentionally absent; historical objects remain immutable for audit and a missing-visual retry restores only that dependency.

Logical deterministic job identities retain their readable colon-delimited architecture form. The BullMQ broker encodes those identities as base64url before using them as custom queue IDs because BullMQ reserves `:` in custom IDs.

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

Whole narration uses lineage `narration:voice`. Explicit narration regeneration creates a project revision and a new immutable voice version while reusing current scene visuals. Image-only replacement creates a revision-specific `VoiceTrack` metadata row pointing to the same immutable audio object, so it invokes neither TTS nor additional TTS cost. Scene narration regeneration rebuilds the canonical full script and invalidates the voice dependency.

## Realtime state

On SSE connect, the route first returns a snapshot reconstructed from PostgreSQL and then subscribes to Redis Pub/Sub. Event loss therefore cannot corrupt the UI. Event persistence precedes publication.

## Security boundary

Provider secrets and encrypted OAuth credentials stay server-side. API inputs are Zod-validated and every Series query includes the authenticated `userId`. Phase 1 uses Auth.js JWT sessions, a development-only credentials provider, and optional Google OAuth. The development provider is rejected in production unless an explicit one-process smoke-test override is supplied.

## Current deliberate limits

No final FFmpeg video composition, social API connection, or production scheduler is implemented yet. ASS subtitles are generated and versioned but are not burned into source images; Phase 6 consumes them as a separate render layer. FFmpeg is currently limited to narration normalization. Mocks prove text/image/audio behavior without paid credentials, Windows can synthesize speech and align words locally, and the S3-compatible adapter is present while local storage remains the development default.
