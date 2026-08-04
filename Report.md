# Phase 7 implementation

Implemented user music-library records, deterministic local WAV seed tracks, render-only assignment/clear revisions, authenticated byte-range music streaming, scene motion/transition/narration override edits, shared narration resolution, renderer fallback overrides, and minimal video-page controls. The narration architecture remains one joined voice track per project; no timeline or per-scene audio system was introduced. Duration editing returns `UNSUPPORTED_TIMELINE_EDIT`.

# Phase 8 implementation

Implemented per-series manual/daily/weekly scheduling using the existing `Series` automation fields. A worker-side minute poller atomically claims due active series, advances `nextGenerationAt`, creates a normal topic-generation project/event, and queues the existing generation job. The Series workspace exposes enable, cadence, next-run, and ownership-validated schedule updates.

# Phase 9 implementation

Implemented YouTube publishing behind the social provider registry. `YouTubeSocialProvider` covers OAuth 2.0 offline/consent authorize, code exchange, token refresh with `SOCIAL_REAUTH_REQUIRED` on `invalid_grant`, resumable uploads with privacy defaults, channel lookup, and analytics reads; all real calls are usage-ledgered. Tokens are encrypted with AES-256-GCM under `TOKEN_ENCRYPTION_KEY` (plain-text fallback only in dev). `PrismaSocialAccountService` and `PublishJobProcessor` persist `SocialAccount`/`PublishJob` (now with `createdAt`/`updatedAt`) and `PublishedPost` rows and drive the video through `PUBLISHING` → `PUBLISHED`; reauth pauses for reconnection while exhausted permanent failures dead-letter and return the video to `READY`. The web layer adds OAuth start/callback, account management, and publish APIs plus a Publishing panel in the video workspace. `pnpm typecheck`, `pnpm lint`, 80 tests (14 files), and `pnpm build` pass.

# FACELESS — Project Report

Technical report of the FACELESS codebase as of `v.0.0` (commit `a19f391`, Aug 2026).

## 1. Summary

FACELESS is a production-oriented AI short-video automation platform. A user creates a *Series* (niche, language, visual style, voice, duration), and the platform advances it through a fully automated pipeline:

```text
Topic -> Script -> Scene plan -> Visual generation -> Narrated voice track -> Word-timed subtitles -> Rendered vertical MP4
```

Phase 6 (the renderer) is complete, so the pipeline now produces a real downloadable **1080×1920 @ 30 fps H.264/AAC MP4** with Ken Burns motion, crossfade transitions, normalized narration, optional sidechain-ducked music, and ASS subtitles burned in. Phase 9 publishes that MP4 to YouTube (or the deterministic mock provider) with encrypted OAuth credentials and durable publish history; analytics collection remains a future phase.

Three core principles govern the design (from `ARCHITECTURE.md`, V4):

- **PostgreSQL is the source of truth** for product state; it never stores generated media bytes.
- **Object storage (local or S3-compatible) is the media bus** between generation and rendering.
- **Redis/BullMQ carries transient work and live events only**, never authoritative state.

Everything is **revision-aware and idempotent**: stale jobs cannot write to a newer revision, assets and media are immutable and versioned, and unchanged work is reused instead of regenerated.

## 2. Technology stack

| Layer | Choice |
|---|---|
| Language | TypeScript (strict, `--noEmit` typecheck) |
| Frontend / Web | Next.js 16 (`16.2.12`), React 19, Tailwind CSS 4, lucide-react |
| Auth | Auth.js (`next-auth` 5.0.0-beta.32) with dev credentials + optional Google OAuth |
| Data | PostgreSQL 17+, Prisma 6 |
| Queues | Redis 7 / Memurai, BullMQ 5 |
| Media processing | FFmpeg / ffprobe, sharp |
| AI orchestrator | Custom `AIRouter` with registry, circuit breaker, quota, retries |
| Logging | Pino |
| Validation | Zod 4 |
| Tests | Vitest (unit) + TypeScript smoke suites against real PostgreSQL/storage |
| Tooling | pnpm 11 monorepo, ESLint, TypeScript 5.9 |

## 3. Repository layout

Monorepo under a single lockfile (`pnpm-workspace.yaml`: `apps/*`, `packages/*`).

```text
apps/
  web/next.config.ts                  Next.js dashboard, API routes, SSE
  web/app/(workspace)/                dashboard, series CRUD, videos list/detail
  web/app/api/                        REST routes, asset delivery, SSE events
  workers/src/                        generation, render, publish, analytics entrypoints
packages/
  ai/             AI router, registry, circuit breaker, quota, retry, usage
  config/         Zod-validated environment configuration
  db/             Prisma client boundary, PrismaClient singleton, event/usage stores
  pipeline/       lifecycle services: generation, visual, voice, subtitles, render
  queue/          queue names, BullMQ broker, in-memory broker, Redis helpers, SSE publisher
  renderer/       immutable manifests, scene hash cache, FFmpeg composition, validation
  social/         social provider registry + OAuth/publish/analytics contracts
  storage/        local filesystem and S3-compatible object storage providers
  shared/         domain errors, stable hashing, pipeline events, usage ledger, series
infra/            local infrastructure notes (native Windows + optional Docker)
docs/             AI_PROVIDERS.md, RENDERER.md, SOCIAL_APIS.md
tests/            Vitest units + phase2–phase6 smoke suites + test helpers
```

All packages are source-based (`@faceless/<pkg>`) and reachable under one tsconfig/vitest root.

## 4. Runtime topology

```mermaid
flowchart TD
  Web["Next.js dashboard / API"] --> Services[Application services]
  Services --> PG[(PostgreSQL)]
  Services --> Q[(Redis / BullMQ)]
  Q --> GW[Generation worker]
  Q --> RW[Render worker]
  Q --> PW[Publish worker]
  Q --> AW[Analytics worker]
  GW --> AI[AI router]
  GW --> OS[Object storage]
  RW --> PG & OS
  GW --> PG
  PW --> Social[Social registry - mock]
  AW --> Social
  PG --> SSE[Durable snapshot]
  Q --> SSE
  SSE --> Web
```

Four isolated BullMQ domains (`packages/queue/src/index.ts`):

| Queue | Producer | Consumer | Concurrency (default) |
| --- | --- | --- | --- |
| `generation-queue` | services | generation worker (topic/script/scene/image/voice/subtitle jobs) | 10 |
| `render-queue` | render coordinator after fan-in | render worker (FFmpeg) | 1 |
| `publish-queue` | `PublishService` / scheduler | publish worker | 3 |
| `analytics-queue` | `AnalyticsScheduler` | analytics worker | 5 |

Each queue has a matching DLQ name; exhausted failures are captured durably in the `DeadLetterJob` table rather than lost. Job IDs use a readable `a:b:c` identity, encoded with base64url by BullMQ (`toBullJobId`) because BullMQ reserves `:` in custom IDs.

## 5. Data model (`packages/db/prisma/schema.prisma`)

Main entities:

- **User** — email/name; owns series, social accounts, usage.
- **Series** — product settings: niche, language, target duration, aspect ratio, visual style, provider-neutral `voiceId`, automation + pause/resume.
- **VideoProject** — the durable lifecycle record. Carries `status` (a 19-state machine), `progress` (0–100), `revision` (increments on every edit), `currentStage`, error fields, `finalAssetId`, `lastRenderedRevision`.
- **TopicHistory** — per-revision, duplicate-aware topic record (`@@unique[videoProjectId, revision]`).
- **Scene** — per-revision scene plan: narration, visual prompt, duration; `@@unique[videoProjectId, revision, sceneIndex]`.
- **Asset** — the media ledger: type, `lifecycle` (`SOURCE | INTERMEDIATE | FINAL | CACHE | TEMPORARY`), provider, `objectKey`, sha256 `hash`, size, `version`, `revision`, `active`, lineage key. Never stores bytes.
- **VoiceTrack / SubtitleTrack / SubtitleCue** — revision + version-aware immutable media metadata pointing to `Asset`.
- **PipelineDependency** — fan-in barrier per revision (`PENDING/RUNNING/READY/DIRTY/INVALID/FAILED`).
- **PipelineEvent** — durable event log for SSE.
- **RenderManifest / RenderJob** — one immutable manifest per `[project, revision]`.
- **SocialAccount / PublishJob / PublishedPost / VideoAnalytics** — publishing + analytics; encrypted tokens.
- **UsageRecord** — per-op cost ledgers (`LLM`, `IMAGE_GENERATION`, `TTS`, `RENDER_CPU`, storage, etc.).
- **DeadLetterJob** — DLQ capture with payload snapshot and status (`OPEN/RETRIED/RESOLVED/DISCARDED`).

### Revision & invalidation model

`RevisionService` maps an edit type to invalidated dependencies (script → topic history; image → scene render; narration → subtitles; reorder → final composition; etc.). The key guarantee: **stale jobs cannot activate assets for a newer revision** — a `STALE_REVISION` `DomainError` is thrown when a job's `revision` doesn't match the project.

`VoiceTrack`/`SubtitleTrack` metadata rows are cloned on visual-only edits so TTS cost is never re-incurred.

## 6. Pipeline lifecycle (`packages/pipeline`)

The full path is orchestrated by:

- `VideoGenerationService`/`GenerationJobProcessor` (`generation.ts`) — topic → script → scenes → `SCRIPT_READY`.
- `VisualGenerationService` + `VisualJobProcessor` (`visual.ts`) — scene images → `VISUALS_READY` at 50%.
- `VoiceGenerationService` + `VoiceJobProcessor` + `VoiceAssetWriter` (`voice.ts`) — narration → `VOICE_READY` at 65%.
- `SubtitleGenerationService` + `SubtitleJobProcessor` (`subtitles.ts`) — word alignment → `SUBTITLES_READY` at 75%.
- `VideoRenderService` + `PrismaRenderCoordinator` + `PrismaRenderWorker` (`render.ts`) — compose → `READY` at 100%.

Services are wired in `apps/workers/src/generation.ts` where voice completion chain-opens subtitles and subtitle completion chain-opens render.

## 7. AI providers (`packages/ai`)

Everything flows through the single `AIRouter.execute()` gate which applies per-capability retry policies, timeouts, quota refill, circuit breaking, and durable `UsageRecord` writing.

| Capability | Default | Optional adapters | Usage unit |
| --- | --- | --- | --- |
| LLM | deterministic structured mock | OpenRouter (free models router), OpenAI Responses API | `TOKEN` |
| Image | deterministic WebP fixture (removed in Phase 4) | **Cloudflare Workers AI** `@cf/black-forest-labs/flux-2-klein-4b` (Klein 9B in earlier commits) | `IMAGE` |
| TTS | deterministic mock | Local OmniVoice 0.6B (GPU, offline), OpenAI Audio speech endpoint | `AUDIO_SECOND` |

Important details:
- **Schema enforcing JSON** — every LLM call uses `response_format: json_schema` with strict Zod-validated output (`topicOutputSchema`, `scriptOutputSchema`, `scenePlanOutputSchema`).
- **OpenRouter `require_parameters: true`** so the free route only selects models that support structured output.
- **Provider stacks** are config-driven in `createGenerationRouter()` (`generation.ts`), throwing `CLOUDFLARE_IMAGE_CONFIG_REQUIRED` if a configured provider is missing credentials.
- **Reuse gate** — a generated visual is only considered reusable if its provider matches the currently configured Cloudflare model (`isReusableVisualAsset`). Before "mock" visuals are never reused after switching to real generation.

## 8. Storage

`packages/storage` exposes:
- `StorageProvider` interface — `putObject/getObject/deleteObject/objectExists/getSignedUrl`.
- `LocalStorageProvider` — filesystem-backed with `sha256` hashing and per-put usage records.
- `S3CompatibleStorageProvider` — AWS SDK v3 with SigV4, forcePathStyle support.

Media objects live under `users/{user}/series/{series}/videos/{video}/…` with immutable versioned names (e.g. `renders/v{n}.mp4`, `audio/narration/v{n}.wav`, `subtitles/v{n}.ass`, `render-cache/{hash}.mp4`). **Local storage is the dev default**; `STORAGE_PROVIDER=s3` (incl. MinIO/R2) configures the same path.

## 9. Renderer (`packages/renderer`)

- `createManifest()` — a Phase 6 render manifest is **immutable**, content-hashed, and ties to the revision.
- `sceneRenderHash()` — decides scene-intermediate cache key.
- `renderSceneIntermediate()` — per scene `scale+center-crop+zoompan` → `libx264 ... @.mp4`.
- `composeVerticalVideo()` — xfade chained transitions (`fade`, `smoothleft`, `dissolve`), `tpad`/`trim`, burned-in ASS, narration `loudnorm` to -16 LUFS, optional `sidechaincompress` music ducking, H.264 High Profile + `-b:v 192k` AAC.
- `validateRenderedVideo()` — ffprobe-gated check of width/height/fps/duration/codecs (throws `INVALID_RENDER_OUTPUT` on mismatch).
- `RenderExecutionPolicy`: 3 attempts, 15-minute timeout per attempt; `isRetryable()` covers storage/FFmpeg/filesystem/timeout/resource failures.

The render worker in `render.ts`:
1. Loads only `renderManifestId`.
2. Resolves assets by their object keys.
3. Renders each scene (or reuse cache asset row from `scene-render` lineage by `cache-hash`).
4. Composites, validates via ffprobe.
5. Writes final MP4, marks project `READY`, records `RENDER_CPU` usage, publishes `render.completed`.

## 10. Web application (`apps/web`)

- React 19 server components, dark/light theme (persisted per-user device).
- `app/(auth)` dashboard (`/`, `/series`, `/series/new`, `/series/[id]/edit`, `/videos`).
- `/videos/[id]` video rig page: topic / script / shot-list (9:16 images with thumbnails, generation buttons per scene) / voice track audio preview / subtitle cue viewer + ASS download / final MP4 player.
- Auth: Auth.js JWT, local dev-only credentials provider, optional Google OAuth.
- Server-side API routes all scope queries by `userId`; media is served through authenticated `/api/assets/[assetId]` (no public buckets), voice assets support byte-range HTTP streaming.
- SSE: `/api/videos/[videoId]/events` returns a PostgreSQL-sourced snapshot then subscribes to Redis Pub/Sub on `video:{id}:events`, so a drop of the Redis channel can't corrupt the UI.

## 11. Workers (`apps/workers`)

Built from domain modules, each can run independently:

- `generation.ts` — routes jobs by name to the correct processor; `permanent` errors reject as BullMQ `UnrecoverableError`.
- `render.ts` — FFmpeg render with failure persistence + DLQ capture on final failure.
- `publish.ts` — Phase 9 `PublishJobProcessor` (credentials refresh → resumable upload → `PublishedPost` + `PUBLISHED`) and `PrismaSocialAccountService` with AES-256-GCM token storage.
- `analytics.ts` — Phase 0 topology proof; the real adapter contract exists in `YouTubeSocialProvider.getAnalytics` (phase 13 wires scheduled collection).
- `index.ts` — starts all four worker pools.

## 12. Tests

- **unit** — Vitest (`tests/*.test.ts`): AI routing, generation contracts, pipeline, series, social/queue, storage-render, subtitles, TTS, visual generation, YouTube provider (`tests/youtube.test.ts`), publish processor (`tests/publish-processor.test.ts`).
- **smoke suites** (`tests/phase{2..6}-smoke.ts`) — run against real PostgreSQL + isolated local storage, then clean up their records:
  - `phase3` — topic→script→scenes, per-scene visuals, replay idempotency, one-scene regeneration versioning, manual upload normalization to 1080×1920, removal/restart.
  - `phase4` — voice final: synthesizes one `VoiceTrack` (mono 48 kHz WAV), version increments, TTS reuse on image-only edits.
  - `phase5` — subtitle: word timestamps (provider) vs Whisper fallback, ASS "Clean Pop" preset, re-align immutable version, no uniform word division.
  - `phase6` — render to real MP4, ffprobe profile gate, final asset/`READY`.

Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.

## 13. Configuration (`packages/config` + `.env.example`)

All settings are Zod-validated with sensible defaults, e.g.:
`DATABASE_URL`, `REDIS_URL`, `STORAGE_PROVIDER`, `LOCAL_STORAGE_ROOT`, `S3_*`, `MOCK_AI`, `AI_LLM_PROVIDER` (`mock | openai | openrouter`), `AI_TTS_PROVIDER` (`mock | omnivoice-local | openai`), `CLOUDFLARE_*`, `OPENAI_*`, `OMNIVOICE_*`, `SUBTITLE_ALIGNMENT_*`, `FFMPEG_PATH`/`FFPROBE_PATH`, concurrency settings, `MAX_VIDEO_COST_USD`, `SOCIAL_PROVIDER` (`mock | youtube`), `GOOGLE_CLIENT_ID/SECRET`, `YOUTUBE_API_KEY`, `YOUTUBE_PRIVACY_STATUS`, `SOCIAL_OAUTH_REDIRECT_URL`, `TOKEN_ENCRYPTION_KEY`.

Local neural narration uses the existing OmniVoice environment at `E\:\OmniVoice`; `faster-whisper` runs as a separate CPU process on port `8102` for alignment.

## 14. Security & reliability properties

- Zod-validated API inputs; every Series query is scoped by the authenticated `userId`.
- Secrets never reach browser code; JWT sessions; the development credentials provider refuses auth in production.
- Immutable content-hashed objects; `active` flags flip but bytes never mutate; audit-friendly history.
- Job execution is idempotent per logical job ID; replayed jobs early-resolve if already `READY`.
- Event persistence precedes realtime publication (SSE reconnect **never loses data**).

## 15. Current boundaries & roadmap

**Implementation block**: phases 0–9 are all marked `complete`. The chain now ends at `PUBLISHED` — a `READY` video with a final asset can be queued to the `publish-queue` and uploaded to YouTube (or the deterministic mock provider), with encrypted credentials, durable `PublishJob` history, reauth pauses, and DLQ capture. Analytics collection (`analytics-queue`) still runs the mocked contract only.

Phases 10–14 (from `ROADMAP.md`): 10) TikTok; 11) Facebook Reels; 12) publish scheduling; 13) analytics collection; 14) evidence-based optimization.

## 16. Key file index

| What you’re looking for | File |
| --- | --- |
| Architecture V4 principles | `ARCHITECTURE.md` |
| Phase-by-phase status | `ROADMAP.md` |
| Prisma schema (all models) | `packages/db/prisma/schema.prisma` |
| AI router + registry | `packages/ai/src/index.ts` |
| Provider adapters | `packages/ai/src/*.ts` |
| Pipeline services | `packages/pipeline/src/*.ts` |
| FFmpeg renderer | `packages/renderer/src/ffmpeg.ts` |
| Queue/BullMQ topology | `packages/queue/src/index.ts` |
| Storage providers | `packages/storage/src/index.ts` |
| Env config | `packages/config/src/index.ts` |
| SSE events route | `apps/web/app/api/videos/[videoId]/events/route.ts` |
| Video detail UI | `apps/web/app/(workspace)/videos/[id]/page.tsx` |
| Social publishing | `packages/social/src/*.ts`, `packages/pipeline/src/publish.ts`, `apps/workers/src/publish.ts` |
| Publish APIs + UI | `apps/web/app/api/social/**`, `apps/web/components/publish-controls.tsx`, `SOCIAL_APIS.md` |
| Windows smoke tests | `tests/phase6-smoke.ts` … `tests/phase2-smoke.ts` |