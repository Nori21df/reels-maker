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
- [x] Add PostgreSQL/Prisma, Redis/BullMQ, native Windows service setup, config, logging, and health route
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

## Phases 10–15

You are the lead engineer responsible for completing Faceless Reels
from Phase 10 through Phase 15.

You have full access to the repository.

Your goal is NOT to produce plans only.

Your goal is to AUDIT, IMPLEMENT, TEST, MIGRATE, DOCUMENT, and COMPLETE
Phases 10, 11, 12, 13, 14, and 15 sequentially.

Do not stop after an architecture document.
Do not stop after creating stubs.
Do not declare a phase complete unless its implementation, tests, migrations,
integration seams, and production build are working.

==================================================
PROJECT HISTORY
==================================================

Earlier phases already implemented major parts of the system including:

- video project generation
- scene generation
- generation queues
- render queues
- fan-in rendering
- object storage
- provider abstraction/router
- retry/backoff behavior
- music library/editor functionality
- local TTS integration
- faster-whisper subtitle alignment
- immutable subtitle revisions
- YouTube OAuth
- encrypted social tokens
- YouTube resumable uploads
- publish jobs / publish queue
- social provider registry
- social accounts
- publishing UI
- tests and documentation around previous phases

DO NOT rewrite working systems unnecessarily.

Reuse existing services and abstractions wherever possible.

==================================================
PHASE NUMBERING
==================================================

The roadmap is fixed:

Phase 9:
YouTube publishing

Phase 10:
TikTok publishing

Phase 11:
Facebook Reels publishing

Phase 12:
Publish scheduling

Phase 13:
Analytics collection

Phase 14:
Evidence-based optimization

Phase 15:
Autonomous Channel Manager controlled by Claude Code

DO NOT RENUMBER THESE PHASES.

==================================================
GLOBAL IMPLEMENTATION RULES
==================================================

1. Audit before modifying.

2. Reuse existing:
   - social provider interfaces
   - queues
   - Prisma services
   - encryption
   - OAuth abstractions
   - publishing jobs
   - analytics abstractions
   - object storage
   - renderer
   - TTS
   - subtitle services
   - retry systems

3. Do not bypass application/domain services with arbitrary Prisma writes.

4. Do not expose:
   - access tokens
   - refresh tokens
   - client secrets
   - encryption keys
   - API keys
   - credentials
   in logs, Claude prompts, API responses, or manager context.

5. Never fake:
   - successful OAuth
   - successful publishing
   - analytics
   - API responses
   - social platform IDs
   - successful migrations

6. External APIs must have:
   - clean interfaces
   - typed errors
   - mocks/fakes for tests
   - retry classification
   - authentication error mapping

7. Any unavailable credential or external approval must NOT block local
   implementation.

   In that situation:
   - implement the integration fully
   - create deterministic mocks
   - test the integration
   - document the exact manual configuration needed
   - mark live verification separately

   Do NOT pretend live verification succeeded.

8. Every queue operation must be idempotent.

9. Publishing operations must protect against duplicate publishing.

10. Run tests continuously.

11. Preserve previous behavior.

12. Fix regressions before moving forward.

==================================================
INITIAL AUDIT
==================================================

Before Phase 10 implementation:

Audit the entire repository.

Locate:

- Prisma schema
- migrations
- VideoProject
- Scene
- PublishJob
- social account models
- token encryption
- social provider registry
- YouTube provider
- PublishService
- PublishJobProcessor
- publish queue
- API routes
- web publishing UI
- analytics services
- worker processes
- BullMQ or equivalent queues
- scheduler infrastructure if any
- provider health system
- object storage
- retry policies
- app configuration
- existing documentation
- testing structure

Determine the REAL current state of:

Phase 9
Phase 10
Phase 11
Phase 12
Phase 13
Phase 14

Classify each as:

COMPLETE
PARTIAL
STUB
NOT_IMPLEMENTED

Create:

PHASE10_15_AUDIT.md

Include:

- reusable components
- missing pieces
- technical risks
- schema changes needed
- API changes needed
- migrations needed
- tests needed

After the audit, begin implementation immediately.

Do NOT wait for confirmation.

==================================================
PHASE 10 — TIKTOK PUBLISHING
==================================================

Objective:

Add TikTok as a first-class social publishing provider using the existing
social publishing architecture.

Do not build a parallel publishing system.

--------------------------------------------------
PROVIDER
--------------------------------------------------

Implement a TikTok provider compatible with the existing social provider
interface.

Support:

- authorization initiation
- OAuth callback/exchange
- access token handling
- refresh token handling where supported
- token expiration tracking
- encrypted token storage
- account identity retrieval where available
- upload/publish initialization
- media upload
- publish completion
- publish status polling if required by API
- structured provider errors

Normalize errors such as:

AUTH_REQUIRED
AUTH_EXPIRED
RATE_LIMIT
QUOTA
INVALID_MEDIA
INVALID_REQUEST
PROVIDER_UNAVAILABLE
PUBLISH_REJECTED
PROCESSING
UNKNOWN_PROVIDER_ERROR

Never log credentials.

--------------------------------------------------
VIDEO VALIDATION
--------------------------------------------------

Before sending media:

validate platform constraints through a deterministic validator.

Return structured validation output.

Do not silently mutate the rendered source file unless an explicit
platform transcoding step exists.

--------------------------------------------------
PUBLISH JOB
--------------------------------------------------

Integrate TikTok with the existing:

PublishService
PublishJob
PublishJobProcessor
publish queue
provider registry

Publishing must remain idempotent.

Prevent duplicate TikTok posts for the same publish request.

--------------------------------------------------
WEB
--------------------------------------------------

Extend social account UI:

Connect TikTok
Disconnect TikTok
Reauthenticate TikTok
Account status

Extend publishing UI:

YouTube
TikTok

Allow platform-specific publishing metadata.

--------------------------------------------------
TESTS
--------------------------------------------------

Test:

OAuth
token encryption integration
refresh behavior
provider registry
video validation
upload initialization
publish workflow
status polling
auth expiry
rate limits
retry classification
duplicate protection
PublishJobProcessor integration

--------------------------------------------------
DOCS
--------------------------------------------------

Create/update:

SOCIAL_APIS.md
PHASE10_TIKTOK.md

Document environment variables and platform setup.

Run all gates before Phase 11.

==================================================
PHASE 11 — FACEBOOK REELS
==================================================

Objective:

Add Facebook Reels publishing through the same publishing architecture.

--------------------------------------------------
PROVIDER
--------------------------------------------------

Implement Facebook/Meta publishing provider.

Support appropriate OAuth/account/page authorization flow.

Account configuration must distinguish the relevant Facebook identity/page
required for publishing.

Support:

OAuth
token handling
token refresh/long-lived token rules where relevant
page/account resolution
Reel upload
publish
processing status
provider errors

Never fake page access.

--------------------------------------------------
DATA MODEL
--------------------------------------------------

Reuse SocialAccount wherever possible.

Only add fields/models if required.

Do not create separate duplicated account storage.

--------------------------------------------------
PUBLISHING
--------------------------------------------------

Integrate with:

provider registry
PublishService
PublishJobProcessor
publish queue

Support platform-specific:

caption
metadata
scheduled publish compatibility

--------------------------------------------------
UI
--------------------------------------------------

Accounts:

YouTube
TikTok
Facebook

Publishing panel:

platform selection
platform-specific validation
connection health
reauthentication state

--------------------------------------------------
TESTS
--------------------------------------------------

Test:

authorization
page/account selection
upload
publish
processing
token expiry
permissions errors
rate limits
duplicate publish prevention
queue integration

--------------------------------------------------
DOCS
--------------------------------------------------

Create:

PHASE11_FACEBOOK_REELS.md

Update:

SOCIAL_APIS.md

Run all gates.

==================================================
PHASE 12 — PUBLISH SCHEDULING
==================================================

Objective:

Create a reliable centralized scheduler for social publishing.

Do NOT implement individual ad-hoc cron jobs for each platform.

--------------------------------------------------
MODEL
--------------------------------------------------

Create or adapt a scheduling entity.

Suggested concept:

PublishSchedule

Fields should cover:

id
video/project
social account
platform
publish metadata
scheduledAt
timezone
status
publishJobId
idempotencyKey
attempt info
createdAt
updatedAt

Possible states:

DRAFT
SCHEDULED
QUEUED
PUBLISHING
PUBLISHED
FAILED
CANCELLED

Follow existing naming conventions.

--------------------------------------------------
SCHEDULER
--------------------------------------------------

Implement a scheduler service.

Responsibilities:

- create schedule
- update schedule
- cancel schedule
- list schedule
- detect due publications
- enqueue exactly once
- recover safely from process restart
- prevent duplicate jobs
- respect timezone
- preserve platform metadata

Prefer durable queue scheduling/delayed jobs where appropriate.

Do not rely solely on an in-memory timer.

--------------------------------------------------
CONCURRENCY
--------------------------------------------------

Protect against two workers enqueueing the same scheduled publication.

Use:

unique keys
transactional state change
or existing equivalent mechanism

--------------------------------------------------
UI
--------------------------------------------------

Add publishing calendar/schedule UI.

Show:

scheduled posts
platform
time
status
errors

Allow:

schedule
reschedule
cancel
publish now

--------------------------------------------------
API
--------------------------------------------------

Add structured APIs for scheduling.

Validate:

future dates
account ownership
video ownership
account status
platform compatibility

--------------------------------------------------
TESTS
--------------------------------------------------

Test:

timezone behavior
enqueue-once
restart recovery
concurrency
cancel
reschedule
publish now
failed publish
idempotency
multi-platform schedule

--------------------------------------------------
DOCS
--------------------------------------------------

Create:

PHASE12_PUBLISH_SCHEDULING.md

Run all gates.

==================================================
PHASE 13 — ANALYTICS COLLECTION
==================================================

Objective:

Collect social performance analytics into a normalized internal model.

Platforms:

YouTube
TikTok
Facebook

Do not require every provider to expose identical raw metrics.

--------------------------------------------------
NORMALIZED ANALYTICS
--------------------------------------------------

Create provider-neutral concepts.

Example:

SocialMetricSnapshot

Fields approximately:

id
socialAccountId
video/project ID
published platform content ID
platform
capturedAt
ageHours
rawMetrics
normalizedMetrics
providerMetadata

Store raw provider result where safe/useful.

Normalized metrics may include where available:

views
engagedViews
watchTime
averageViewDuration
likes
comments
shares
saves
subscribersGained
subscribersLost
followersGained
impressions
reach

Unavailable metrics must be null/absent.

Never invent values.

--------------------------------------------------
COLLECTION WINDOWS
--------------------------------------------------

Support snapshots approximately around:

1 hour
6 hours
24 hours
72 hours
7 days

Collection must tolerate missed windows.

Do not assume exact execution time.

--------------------------------------------------
ANALYTICS PROVIDER INTERFACE
--------------------------------------------------

Extend provider interfaces cleanly or create a related analytics provider
abstraction.

Each provider translates platform-specific analytics into normalized
metrics.

--------------------------------------------------
QUEUE
--------------------------------------------------

Create analytics collection jobs.

Must support:

retry
rate limiting
auth errors
partial metric availability
provider unavailable
idempotency

--------------------------------------------------
UI
--------------------------------------------------

Create social analytics UI.

Display:

platform
video
views
engagement
watch metrics
subscriber/follower impact
historical snapshots

Do not create misleading comparisons for metrics that are not equivalent
between platforms.

--------------------------------------------------
TESTS
--------------------------------------------------

Test:

snapshot creation
idempotency
provider normalization
missing metrics
failed provider
auth expiry
snapshot windows
multi-platform data

--------------------------------------------------
DOCS
--------------------------------------------------

Create:

PHASE13_ANALYTICS.md

Run all gates.

==================================================
PHASE 14 — EVIDENCE-BASED OPTIMIZATION
==================================================

Objective:

Turn analytics into deterministic, traceable evidence.

IMPORTANT:

Phase 14 is NOT the autonomous AI manager.

Phase 14 calculates evidence.

Phase 15 reasons about that evidence.

--------------------------------------------------
CONTENT METADATA
--------------------------------------------------

Ensure published videos can be analyzed by relevant dimensions.

Examples:

content pillar
topic
hook type
duration bucket
voice
visual style
upload time
platform
CTA style
format

Do not require every dimension.

--------------------------------------------------
EVIDENCE MODEL
--------------------------------------------------

Create a concept such as:

OptimizationEvidence

Include:

id
channel/account scope
metric
dimension
control
variant
sample size
observed effect
confidence/statistical metadata
time range
supporting video IDs
status
createdAt

The exact statistical method should be conservative.

Do not claim certainty from tiny sample sizes.

--------------------------------------------------
DERIVED METRICS
--------------------------------------------------

Compute deterministic metrics such as where data exists:

view velocity
engagement per 1000 views
likes per 1000 views
comments per 1000 views
shares per 1000 views
subscriber conversion per 1000 views
relative retention
relative performance against channel median

Handle zero denominators correctly.

--------------------------------------------------
MINIMUM SAMPLE RULES
--------------------------------------------------

Do not allow optimization conclusions from one viral video.

Implement configurable:

minimum sample size
minimum observation age
outlier handling
confidence threshold

Evidence may be:

INSUFFICIENT_DATA
WEAK
MODERATE
STRONG

Do not represent WEAK evidence as truth.

--------------------------------------------------
EXPERIMENTS
--------------------------------------------------

Create controlled experiment support.

Possible dimensions:

hook type
duration
content pillar
upload time
voice
visual style

Experiment:

hypothesis
control
variant
start
end
required sample
metric
result
status

Possible statuses:

DRAFT
RUNNING
INSUFFICIENT_DATA
COMPLETE
CANCELLED

--------------------------------------------------
RECOMMENDATION OUTPUT
--------------------------------------------------

Provide machine-readable evidence output.

Example CLI/API response:

{
  "observations": [
    {
      "statement": "...",
      "strength": "MODERATE",
      "sampleSize": 24,
      "metric": "averageViewDuration",
      "relativeLift": 0.18,
      "supportingEvidenceIds": [...]
    }
  ]
}

Do not put LLM-generated claims inside the evidence engine.

--------------------------------------------------
UI
--------------------------------------------------

Add Optimization/Evidence UI.

Show:

experiments
evidence strength
sample sizes
metrics
effect size
supporting videos
insufficient-data warnings

--------------------------------------------------
TESTS
--------------------------------------------------

Test:

derived metrics
zero handling
sample thresholds
outlier handling
evidence strength
experiment lifecycle
multi-platform normalization
insufficient data behavior

--------------------------------------------------
DOCS
--------------------------------------------------

Create:

PHASE14_EVIDENCE_OPTIMIZATION.md

Run all gates.

==================================================
PHASE 15 — AUTONOMOUS CHANNEL MANAGER
==================================================

Objective:

Turn Faceless Reels into an AI-operated social channel management system.

Claude Code becomes the CHANNEL MANAGER.

Faceless Reels remains the deterministic execution platform.

Relationship:

Phase 9-11:
social publishing execution

Phase 12:
publish scheduling

Phase 13:
analytics observation

Phase 14:
deterministic evidence

Phase 15:
reasoning
planning
content management
operations
experiments
strategy
incident management

Claude MUST consume previous phases.

Do not duplicate them.

==================================================
PHASE 15.1 — CHANNEL CONTROL LAYER
==================================================

Claude must NOT manipulate the production DB directly.

Create a Channel Control Layer.

Expose machine-readable commands approximately:

pnpm channel context --json
pnpm channel status --json
pnpm channel plan --json
pnpm channel ideas --json
pnpm channel produce --idea <id> --json
pnpm channel schedule --video <id> --json
pnpm channel publish --video <id> --json
pnpm channel analytics --period 7d --json
pnpm channel evidence --period 30d --json
pnpm channel incidents --json
pnpm channel recover --incident <id> --json
pnpm channel approvals --json
pnpm channel pause --json
pnpm channel resume --json

Exact CLI syntax may follow project conventions.

All commands must:

- validate inputs
- return structured JSON
- use domain/application services
- never leak secrets

==================================================
PHASE 15.2 — CHANNEL MANAGER PACKAGE
==================================================

Create:

packages/channel-manager/

or equivalent based on monorepo conventions.

Modules should roughly cover:

manager
planner
strategy
content
decision-engine
risk
qa
analytics-consumer
evidence-consumer
experiments
incidents
recovery
commands

Do not put everything in one giant class.

==================================================
PHASE 15.3 — MANAGER STATE
==================================================

Create or adapt models for:

Channel
ChannelStrategyVersion
ContentIdea
ManagerRun
ManagerDecision
ManagerIncident
ManagerApprovalRequest

Do not duplicate Phase 13 analytics.

Do not duplicate Phase 14 evidence.

ManagerDecision should include approximately:

id
managerRunId
channelId
action
reason
inputReferences
evidenceIds
expectedOutcome
output
executed
createdAt

Every important autonomous decision must be auditable.

==================================================
PHASE 15.4 — CONTENT PIPELINE
==================================================

Ideas should move through deterministic lifecycle states such as:

DISCOVERED
RESEARCHING
RESEARCHED
SCORED
SELECTED
SCRIPTING
PRODUCING
QA
READY
SCHEDULED
PUBLISHED
ANALYZING
COMPLETE
REJECTED

Use explicit allowed transitions.

Make transitions idempotent.

ContentIdea should be able to hold:

topic
hook
angle
sources
claims
scores
similarity information
content pillar
platform targets
metadata

==================================================
PHASE 15.5 — IDEA SCORING
==================================================

Support configurable scoring dimensions:

hook strength
novelty
visual potential
channel fit
story potential
competition

Weights must live in ChannelStrategyVersion.

Do not hardcode business strategy.

==================================================
PHASE 15.6 — DUPLICATION / CONTENT FARM PROTECTION
==================================================

Implement similarity checks against published/planned content.

Compare:

topic
hook
script
title

Store similarity score.

Reject or require approval above configurable thresholds.

Do not create interchangeable mass-generated videos.

==================================================
PHASE 15.7 — STRATEGY
==================================================

Strategy must be versioned.

Never mutate historical strategy.

Strategy may contain:

channel goals
platform goals
content pillars
content mix
cadence
target duration
language
scoring thresholds
similarity thresholds
experiment limits
risk rules
approval rules
daily limits

Strategy changes should record the supporting evidence.

==================================================
PHASE 15.8 — AUTONOMY MODES
==================================================

Implement:

OBSERVE
SUPERVISED
AUTONOMOUS

OBSERVE:

Claude may:
- analyze
- plan
- recommend

Claude may not execute production actions.

SUPERVISED:

Claude may:
- research
- create ideas
- trigger generation
- render
- QA
- propose schedules

Publishing requires approval.

AUTONOMOUS:

Low-risk content may:

research
produce
QA
schedule
publish
analyze

Always require human approval for:

credentials
OAuth reauthentication
billing
security-sensitive actions
destructive DB actions
mass deletion
mass publishing
high-risk content
uncertain copyright
persistent UNKNOWN incidents

DEFAULT:

SUPERVISED

==================================================
PHASE 15.9 — MANAGER LOOP
==================================================

Build a manager tick.

It should roughly:

1. collect context
2. inspect provider/queue health
3. inspect incidents
4. inspect upcoming schedule
5. inspect pending approvals
6. inspect recent analytics
7. inspect Phase 14 evidence
8. inspect active experiments
9. determine content gaps
10. score/select ideas
11. enqueue safe work
12. write decisions
13. create manager report

The tick must be safe to run repeatedly.

Use idempotency keys.

==================================================
PHASE 15.10 — CLAUDE CODE INTEGRATION
==================================================

Create:

CHANNEL_MANAGER.md

This is the operating manual for Claude Code.

Create:

pnpm channel context --json

It should produce an intentionally compact context containing:

channel goals
strategy
recent published videos
upcoming schedule
pending content
recent normalized analytics
Phase 14 evidence
experiments
provider health
queue health
incidents
approval requests
recent manager decisions

Do not dump the whole database.

--------------------------------------------------
CLAUDE RUNNER
--------------------------------------------------

Create an example short-lived headless runner.

Conceptually:

claude -p
--output-format json
--max-turns <bounded>
--allowedTools <restricted>

Do NOT require:

--dangerously-skip-permissions

Claude should be launched for discrete manager cycles.

Do not use one infinitely growing conversation as long-term memory.

Persistent state belongs in Faceless Reels.

==================================================
PHASE 15.11 — MANAGER ACTION FORMAT
==================================================

Claude must return structured actions.

Example:

{
  "summary": "...",
  "actions": [
    {
      "type": "CREATE_IDEA",
      "payload": {...},
      "reason": "...",
      "evidenceIds": [...]
    }
  ]
}

Validate actions through a strict schema.

Never execute arbitrary text as shell commands.

Unknown action types must be rejected.

==================================================
PHASE 15.12 — MULTI-PLATFORM MANAGEMENT
==================================================

Claude must understand:

YouTube
TikTok
Facebook

One video may have different:

title
caption
description
hashtags
CTA
publish time

per platform.

Do not assume all platforms should publish identical metadata at identical
times.

However, Phase 15 must use provider functionality created in Phases 9-11.

==================================================
PHASE 15.13 — ANALYTICS + EVIDENCE LOOP
==================================================

Claude should consume Phase 13/14 results.

Example:

Analytics raw snapshots
→ Phase 14 deterministic evidence
→ Phase 15 reasoning
→ strategy/experiment decision

Claude should NOT recompute trusted metrics from raw numbers when Phase 14
already provides them.

Every strategy adjustment should reference evidence IDs.

Example:

Decision:
Increase technology-history content from 30% to 40%.

Evidence:
ev_123
ev_148

Expected:
+10% median 24h performance

Evaluation date:
14 days

==================================================
PHASE 15.14 — DECISION EVALUATION
==================================================

Autonomous decisions must be reviewable later.

Store:

expected outcome
evaluation window
actual result
KEEP / REVERT / INCONCLUSIVE

Do not assume a decision worked just because one later video performed well.

==================================================
PHASE 15.15 — INCIDENT MANAGER
==================================================

Normalize failures:

PROVIDER_RATE_LIMIT
PROVIDER_DOWN
AUTH_EXPIRED
BAD_ASSET
GENERATION_FAILURE
TTS_FAILURE
WHISPER_FAILURE
RENDER_FAILURE
PUBLISH_FAILURE
ANALYTICS_FAILURE
SCHEDULER_FAILURE
UNKNOWN

Safe automatic recovery may include:

retry
backoff
provider fallback
requeue idempotent job
restart explicitly approved local workers

Require human action for:

OAuth
credential changes
billing
persistent UNKNOWN failures
destructive fixes

Record:

incident
attempt
action
result

==================================================
PHASE 15.16 — QA
==================================================

Before content becomes READY/SCHEDULED verify:

render exists
audio exists
duration valid
subtitle timing valid
no major dead-air issues
sources exist where required
claim checks passed
similarity below threshold
asset-rights metadata available
required metadata exists
platform validation passes

QA output must be structured.

==================================================
PHASE 15.17 — CHANNEL MANAGER UI
==================================================

Create:

/channel-manager

or the equivalent application route.

Tabs:

Overview
Strategy
Ideas
Schedule
Experiments
Analytics
Evidence
Decisions
Incidents
Approvals
Manager Runs

Overview should show:

manager status
autonomy mode
platform/account health
queue health
next scheduled posts
pending approvals
recent decisions
recent incidents
current recommendation

Controls:

Approve
Reject
Pause Manager
Resume Manager

==================================================
PHASE 15.18 — MANAGER REPORT
==================================================

Generate a structured human-readable report.

Example:

Channel: Daily Wiki

Publishing:
2 posts scheduled today.

Production:
1 rendering.
2 ready.

Performance:
Recent technology-history content is above channel median.

Evidence:
Question hooks currently have MODERATE evidence of improved retention.

Experiments:
1 active.

Incidents:
No unresolved critical incidents.

Manager actions:
Created 4 ideas.
Selected 2.
Scheduled 1.

Human actions:
1 video awaiting approval.

Expose this report in CLI/API/UI.

==================================================
TEST REQUIREMENTS
==================================================

Add extensive tests across Phases 10-15.

At minimum cover:

TikTok:
- OAuth
- tokens
- publishing
- status
- retries
- errors

Facebook:
- OAuth
- account/page
- publishing
- permissions
- retries

Scheduling:
- timezone
- concurrency
- idempotency
- cancellation
- rescheduling

Analytics:
- normalization
- snapshots
- missing metrics
- retries

Evidence:
- derived metrics
- minimum sample
- weak evidence
- experiments
- zero denominator
- outliers

Manager:
- state transitions
- manager actions
- JSON schema validation
- autonomy modes
- approvals
- strategy versioning
- evidence references
- idea scoring
- duplicate detection
- incidents
- recovery
- publish restrictions
- idempotency
- decision evaluation

Existing tests must continue passing.

==================================================
MIGRATIONS
==================================================

Create proper Prisma migrations for every schema change.

Use descriptive migration names.

Do not edit old migrations that have already shipped unless there is an
extremely strong reason.

Verify migration application.

==================================================
DOCUMENTATION
==================================================

Create/update:

PHASE10_15_AUDIT.md

PHASE10_TIKTOK.md

PHASE11_FACEBOOK_REELS.md

PHASE12_PUBLISH_SCHEDULING.md

PHASE13_ANALYTICS.md

PHASE14_EVIDENCE_OPTIMIZATION.md

PHASE15_CHANNEL_MANAGER.md

CHANNEL_MANAGER.md

CHANNEL_MANAGER_ARCHITECTURE.md

CHANNEL_MANAGER_OPERATIONS.md

SOCIAL_APIS.md

Document:

setup
environment variables
OAuth configuration
scheduler
analytics collection
optimization/evidence
manager operation
autonomy modes
Claude runner
manual approval
incident recovery
pause/resume
local development
production deployment

==================================================
PHASE COMPLETION CHECKPOINT
==================================================

After EACH phase:

1. run typecheck
2. run lint
3. run relevant tests
4. run full tests when practical
5. run production build
6. fix failures
7. write a phase completion summary

Do not stop and ask me whether to continue.

Automatically proceed:

Phase 10
→ Phase 11
→ Phase 12
→ Phase 13
→ Phase 14
→ Phase 15

==================================================
FINAL VERIFICATION
==================================================

After Phase 15:

Run the complete repository verification suite.

At minimum:

typecheck
lint
all unit tests
all integration tests available locally
production build
Prisma validation
migration verification

Fix all failures caused by this work.

Then produce:

PHASE10_15_COMPLETION_REPORT.md

Include:

1. Phase 10 status
2. Phase 11 status
3. Phase 12 status
4. Phase 13 status
5. Phase 14 status
6. Phase 15 status
7. migrations created
8. tests added
9. test totals
10. build status
11. external configuration still required
12. OAuth/provider actions requiring human setup
13. known limitations
14. recommended next steps

==================================================
DEFINITION OF DONE
==================================================

A phase is COMPLETE only when:

- actual implementation exists
- services are integrated
- database changes have migrations
- UI/API is wired where required
- tests pass
- errors are handled
- docs exist
- production build passes

A live social API that cannot be tested because credentials/platform approval
are unavailable must be reported as:

IMPLEMENTATION_COMPLETE_LIVE_VERIFICATION_PENDING

Do NOT call it LIVE_VERIFIED.

==================================================
EXECUTION STYLE
==================================================

Work autonomously.

Inspect before editing.

Prefer small coherent commits/changes.

Do not destroy existing architecture.

Do not replace working systems because a cleaner rewrite looks attractive.

When discovering a bug in an earlier phase that blocks current work:
- diagnose it
- fix the minimum necessary root cause
- add a regression test
- continue

Do not wait for user confirmation between phases.

Do not stop after planning.

Start with the repository audit now.
Then implement Phase 10 through Phase 15 to completion.

Each phase updates this file and cannot weaken revision safety, source-of-truth rules, independent platform jobs, or usage accounting.
