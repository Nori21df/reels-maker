# Phase 7 — Music library and lightweight scene editing

- Per-user deterministic demo music library with safe authenticated preview streaming.
- Music assignment/clear creates a render-only revision; whole-project narration remains unchanged.
- Scene motion, transition, and narration overrides are revisioned. Narration edits regenerate the existing whole-project voice/subtitle chain; duration edits remain unsupported.

# Phase 8 — Series scheduling

- Daily and weekly per-series automatic generation, with durable next-run state.
- Worker scheduler uses atomic due-row claims, then reuses the existing topic-generation queue pipeline.
- Paused series are excluded from scheduled runs.

# Phase 9 — YouTube publishing

- OAuth 2.0 offline/consent connect flow with encrypted token storage (AES-256-GCM via `TOKEN_ENCRYPTION_KEY`, `plain:` fallback without a key).
- YouTube resumable-upload publishing with privacy defaults, channel lookup, and analytics reads.
- Encrypted `SocialAccount` records, durable `PublishJob` history with `createdAt`/`updatedAt`, and `PublishedPost` linkage.
- Publish worker consumes `publish-queue`, deduplicates per video/account/platform, and marks the project `PUBLISHING` → `PUBLISHED`.
- Reauth failures (`SOCIAL_REAUTH_REQUIRED`) pause the job for reconnection; exhausted permanent failures dead-letter and return the video to `READY`.

# FACELESS Roadmap

## Phase 0 — Foundation (complete)

- [x] Define V4 lifecycle, ownership, queue topology, and data model
- [x] Scaffold Next.js/TypeScript monorepo and dark system dashboard
- [x] Add PostgreSQL/Prisma, Redis/BullMQ, Docker Compose, config, logging, and health route
- [x] Add local and S3-compatible storage boundaries
- [x] Add AI and social registries, circuit breaker, quota, retry, OAuth mock
- [x] Add revision invalidation, fan-in, immutable manifests, render cache, DLQ contracts
- [x] Add generation/render/publish/analytics worker entrypoints and SSE route
- [x] Add architecture acceptance tests
- [x] Verify native PostgreSQL 18 and Memurai integration on Windows

Exit gate: typecheck, lint, tests, production build, plus the final Phase 0 architecture acceptance suite. The native Windows runtime has passed migration, health, and four-queue smoke tests.

## Phase 1 — Series management (complete)

- [x] Auth.js sign-in and protected workspace
- [x] User-scoped authorization for pages and APIs
- [x] Create, view, edit, delete, pause, and resume Series
- [x] Persist every Series setting in PostgreSQL
- [x] Dashboard counts from durable product state
- [x] Responsive empty, list, detail, and form states
- [x] Dark and light themes with a persistent user preference
- [x] Validation, ownership, reload, and lifecycle acceptance tests

No AI generation is included.

## Phase 2 — Script engine (complete)

- [x] Structured topic, hook, narration, and scene-plan contracts
- [x] Duplicate-aware prompts and durable topic history
- [x] Deterministic mock provider and optional OpenAI Responses API adapter
- [x] AI Router retries, provider health boundary, and durable usage accounting
- [x] PostgreSQL-first lifecycle events followed by BullMQ jobs and SSE updates
- [x] User-owned Videos list and live project detail workspace
- [x] Revision-safe topic, script, and individual-scene regeneration
- [x] Unit, build, and PostgreSQL lifecycle smoke acceptance tests

Exit gate: Series → Generate Video reaches `SCRIPT_READY` with a valid topic, complete narration, and ordered scene plan. Regeneration increments the revision and stale results cannot overwrite current state.

## Phase 3 — Visual generation (complete)

- [x] Unified ImageProvider routing with a deterministic free mock provider
- [x] Shared visual-style prefix and scene-specific 9:16 prompts
- [x] Parallel, idempotent scene image jobs with durable dependency state
- [x] WebP assets in LocalStorageProvider or S3-compatible storage
- [x] Authenticated image delivery without permanent public URLs
- [x] Versioned per-scene regeneration with unaffected visual reuse
- [x] Validated manual uploads, current-revision removal, and 1080×1920 normalization
- [x] Visual previews, thumbnails, progress, events, and usage records
- [x] Unit, production build, and PostgreSQL/object-storage smoke tests

Exit gate: every current-revision scene has one active visual asset and the project reaches `VISUALS_READY`. Replacing one image increments only that lineage while other scene objects are reused.

## Phase 4 — TTS (complete)

- [x] Unified `TTSProvider` capability routed through the generation worker
- [x] Whole-narration synthesis instead of sentence-by-sentence requests
- [x] Deterministic mock, local OmniVoice, and optional OpenAI speech provider
- [x] Series-level provider-neutral voice selection
- [x] FFmpeg normalization and ffprobe validation to mono 48 kHz WAV
- [x] Immutable object storage asset plus revision/version-aware `VoiceTrack`
- [x] Durable `voice-track` dependency, events, retry state, and `AUDIO_SECOND` usage
- [x] Authenticated browser preview with HTTP byte-range support and synthetic-voice disclosure
- [x] Narration regeneration plus TTS reuse when only a visual changes
- [x] Unit, production build, PostgreSQL, storage, and real Windows-provider acceptance checks

Exit gate: a complete visual revision can generate and play one normalized narration track, reach `VOICE_READY`, regenerate to a new immutable version, reject stale writes, and preserve valid TTS across image-only edits.

## Phase 5 — Subtitle timing (complete)

- [x] Provider word timestamps are preferred when TTS exposes them
- [x] Isolated faster-whisper CPU INT8 word alignment fallback
- [x] Source-transcript reconciliation rejects low-confidence mismatches
- [x] Durable revision/version-aware `SubtitleTrack` and `SubtitleCue` records
- [x] Immutable ASS assets stored through `StorageProvider`
- [x] Short-form preset with 1–5 centered words, safe margins, and word highlighting
- [x] Automatic voice → subtitle job chaining plus manual realignment
- [x] Authenticated cue viewer and ASS download in the video workspace
- [x] Unit, production build, PostgreSQL/storage lifecycle, and real Whisper checks

Exit gate: a current-revision voice track automatically produces validated word-level timing and a separate ASS layer, reaches `SUBTITLES_READY`, can realign to a new immutable version, and never substitutes uniform whole-track word division for missing alignment.

## Phase 6 — Renderer milestone (complete)

- [x] Immutable revision-bound manifest queued only by `renderManifestId`
- [x] FFmpeg 1080×1920 at 30 fps with H.264 High Profile and AAC audio
- [x] Ken Burns zoom/pan motion plus restrained crossfade transitions
- [x] Narration loudness normalization and optional music sidechain ducking
- [x] ASS subtitle burn-in as a separate render layer
- [x] Content-hashed scene intermediates persisted as reusable cache assets
- [x] Durable render progress, retry state, final asset metadata, and render DLQ capture
- [x] FFprobe validation for dimensions, frame rate, duration, codecs, and audio stream
- [x] Authenticated MP4 streaming, browser preview, byte ranges, and download
- [x] Unit, production build, PostgreSQL/storage lifecycle, and real FFmpeg E2E checks

Exit gate: a complete current revision automatically reaches `READY` with a validated downloadable vertical MP4. The Windows E2E fixture produced 37.267 seconds at 1080×1920/30 fps, H.264/AAC, with seven cached scene intermediates and an 8,045,280-byte final asset.

## Phase 9 — YouTube (complete)

- [x] `YouTubeSocialProvider` OAuth authorize/exchange/refresh with offline consent scope
- [x] AES-256-GCM token encryption with deterministic key validation
- [x] Resumable upload protocol with privacy status, upload state lookup, and quota/reauth error mapping
- [x] `PrismaSocialAccountService` connect/disconnect/credentials with token refresh persistence
- [x] `PublishJobProcessor` run/fail lifecycle: RUNNING → READY + `PublishedPost`, or REAUTH_REQUIRED/FAILED/QUEUED + DLQ
- [x] Publish worker with BullMQ delay support and permanent-failure isolation
- [x] Web OAuth start/callback, account management, and video publish API routes
- [x] Publishing panel in the video workspace with channel connect, publish, and job history
- [x] Unit tests for crypto, YouTube protocol, and processor lifecycle (mock + real provider paths)

Exit gate: a `READY` video with a final asset can publish to a connected YouTube channel (or the mock provider), persist the post, and surface reauth/retry/failure states in the UI.

## Phases 10–14

10. TikTok
11. Facebook Reels
12. Publish scheduling
13. Analytics collection
14. Evidence-based optimization

Each phase updates this file and cannot weaken revision safety, source-of-truth rules, independent platform jobs, or usage accounting.
