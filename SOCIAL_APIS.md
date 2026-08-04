# Social publishing APIs

Phase 9 adds YouTube publishing behind the existing social registry. All platform credentials are scoped to the owning user and never leave the server.

## Providers

- `mock` (default, `SOCIAL_PROVIDER=mock`): deterministic `MockSocialProvider` — no external calls, records `PublishJob` + `PublishedPost` rows.
- `youtube`: `YouTubeSocialProvider` — real OAuth 2.0 and the YouTube Data/Upload API.

## Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `SOCIAL_PROVIDER` | `mock` or `youtube` | `mock` |
| `GOOGLE_CLIENT_ID` | OAuth client (requires Google Cloud console credentials with the YouTube Data API v3 enabled) | – |
| `GOOGLE_CLIENT_SECRET` | OAuth secret | – |
| `SOCIAL_OAUTH_REDIRECT_URL` | Authorized redirect URI, must match the Google Cloud console entry | `http://localhost:3000/api/social/oauth/callback` |
| `YOUTUBE_API_KEY` | Optional API key for public reads | – |
| `YOUTUBE_PRIVACY_STATUS` | `private`, `unlisted`, or `public` | `private` |
| `TOKEN_ENCRYPTION_KEY` | Base64 string decoding to exactly 32 bytes; AES-256-GCM for stored tokens | – |

Without `TOKEN_ENCRYPTION_KEY` tokens are stored with a `plain:` prefix (development only). Without `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, OAuth endpoints return `YOUTUBE_OAUTH_NOT_CONFIGURED`.

## OAuth flow

1. `POST /api/social/oauth/start` validates the user and returns `{ authorizeUrl }` with an offline/consent URL (scopes `youtube.upload` + `youtube.readonly`).
2. The user approves in the browser; Google redirects to `SOCIAL_OAUTH_REDIRECT_URL` with `code` + `state`.
3. `GET /api/social/oauth/callback` verifies `state`, exchanges the code, resolves the channel with `me()`, and upserts a `SocialAccount` (encrypted tokens). The browser is redirected back with `?oauth=connected` or `?oauth=error&message=...`.
4. Refresh tokens are used automatically when `accessTokenExpiresAt` passes; a 400/`invalid_grant` maps to `SOCIAL_REAUTH_REQUIRED`.

## Publishing

- `POST /api/videos/:videoId/publish` with `{ socialAccountId }` queues a `publish-queue` job (deduplicated per video/account/platform). The video must be `READY` with a `finalAssetId`.
- `GET /api/videos/:videoId/publish` lists the last 10 `PublishJob` rows for the video.
- The publish worker: refreshes credentials → streams the final asset through the resumable protocol → records `PublishedPost`, sets the project `PUBLISHED`, and emits `publish.completed`.
- Failure states: `REAUTH_REQUIRED` (reconnect in the UI, retry later), `QUEUED` (retryable), `FAILED` (exhausted permanent failure; captured in the publish DLQ and video returns to `READY`).

## Analytics

`getAnalytics(externalPostId, credentials)` reads YouTube `statistics` for a published post; phase 13 wires it into scheduled collection.

## Error mapping

| HTTP / error | DomainError | Kind |
| --- | --- | --- |
| 401 / 403 | `SOCIAL_REAUTH_REQUIRED` | permanent |
| 429 | `YOUTUBE_QUOTA_EXCEEDED` | retryable |
| 5xx | `YOUTUBE_API_ERROR` | retryable |
| 308 upload | `YOUTUBE_UPLOAD_INCOMPLETE` | retryable |
| 4xx other | provider-specific codes | permanent |

Every real provider call is recorded in the usage ledger (`SOCIAL_API` / `API_QUOTA_UNIT`).

## UI

The video workspace (videos/[id]) shows a Publishing panel for `READY` videos: connect a channel, publish, view job history with YouTube links, and disconnect. Accounts can also be removed via `DELETE /api/social/accounts/:id`.
