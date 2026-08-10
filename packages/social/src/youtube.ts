import { DomainError, type UsageLedger } from "@faceless/shared";
import type { AnalyticsResult, PublishResult, SocialAccountCredentials, SocialProvider, PublishVideoInput } from "./types";

export type YouTubeProviderConfig = {
  clientId?: string;
  clientSecret?: string;
  apiKey?: string;
  privacyStatus?: "private" | "unlisted" | "public";
  redirectUri?: string;
  usage?: UsageLedger;
  fetch?: typeof fetch;
};

const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const UPLOAD_ENDPOINT = "https://www.googleapis.com/upload/youtube/v3/videos";
const DATA_ENDPOINT = "https://www.googleapis.com/youtube/v3";
const ALLOWED_PRIVACY = new Set(["private", "unlisted", "public"]);
const QUOTA_REASONS = new Set(["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"]);

type RequestStage = "token-refresh" | "upload-init" | "upload-media" | "channel-lookup" | "video-lookup";

function sanitizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete("token");
    parsed.searchParams.delete("key");
    return parsed.toString().slice(0, 500);
  } catch {
    return url.slice(0, 500);
  }
}

type GoogleErrorBody = { error?: { code?: number; message?: string; errors?: Array<{ reason?: string; message?: string; domain?: string }> } };

export class YouTubeSocialProvider implements SocialProvider {
  readonly id = "youtube";
  readonly platform = "youtube" as const;
  private readonly fetcher: typeof fetch;
  private readonly privacyStatus: string;

  constructor(private readonly config: YouTubeProviderConfig = {}) {
    this.fetcher = config.fetch ?? globalThis.fetch.bind(globalThis);
    this.privacyStatus = config.privacyStatus && ALLOWED_PRIVACY.has(config.privacyStatus) ? config.privacyStatus : "private";
  }

  authorizeUrl(state: string) {
    if (!this.config.clientId) throw new DomainError("YOUTUBE_OAUTH_NOT_CONFIGURED", "GOOGLE_CLIENT_ID is required to connect a YouTube account");
    const params = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.redirectUri(),
      response_type: "code",
      scope: SCOPES.join(" "),
      state,
      access_type: "offline",
      prompt: "consent",
    });
    return `${AUTH_ENDPOINT}?${params.toString()}`;
  }

  async exchangeCode(code: string): Promise<{ accessToken: string; refreshToken?: string; expiresAt: Date }> {
    if (!this.config.clientId || !this.config.clientSecret) throw new DomainError("YOUTUBE_OAUTH_NOT_CONFIGURED", "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required to exchange an OAuth code");
    const response = await this.fetcher(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        code,
        redirect_uri: this.redirectUri(),
        grant_type: "authorization_code",
      }),
    });
    const body = await response.json().catch(() => null) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string } | null;
    if (!response.ok || !body?.access_token) {
      throw new DomainError("YOUTUBE_OAUTH_EXCHANGE_FAILED", `Google rejected the authorization code: ${body?.error ?? response.status}`, "permanent", { provider: this.id, status: response.status, stage: "oauth-exchange", url: sanitizeUrl(TOKEN_ENDPOINT) });
    }
    await this.config.usage?.record({ category: "SOCIAL_API", provider: this.id, operation: "oauth-token-exchange", quantity: 1, unit: "API_QUOTA_UNIT" });
    return { accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: new Date(Date.now() + (body.expires_in ?? 3_600) * 1_000) };
  }

  async ensureValidCredentials(account: SocialAccountCredentials): Promise<SocialAccountCredentials> {
    if (account.reauthRequired || (!account.accessToken && !account.refreshToken)) {
      throw new DomainError("SOCIAL_REAUTH_REQUIRED", "Reconnect the YouTube account", "permanent", { provider: this.id });
    }
    if (account.expiresAt && account.expiresAt.getTime() <= Date.now()) {
      if (!account.refreshToken) throw new DomainError("SOCIAL_REAUTH_REQUIRED", "The YouTube refresh token is unavailable", "permanent", { provider: this.id });
      return this.refresh(account);
    }
    return account;
  }

  async publishVideo(video: PublishVideoInput, account: SocialAccountCredentials): Promise<PublishResult> {
    const credentials = await this.ensureValidCredentials(account);
    const videoId = await this.upload(video, credentials.accessToken);
    await this.config.usage?.record({ category: "SOCIAL_API", provider: this.id, operation: "publish-video", quantity: 1, unit: "API_QUOTA_UNIT", metadata: { videoId, bytes: video.body.byteLength } });
    const state = await this.videoUploadState(videoId, credentials.accessToken);
    await this.config.usage?.record({ category: "SOCIAL_API", provider: this.id, operation: "video-lookup", quantity: 1, unit: "API_QUOTA_UNIT", metadata: { videoId } });
    return { externalPostId: videoId, status: state };
  }

  async getAnalytics(externalPostId: string, account: SocialAccountCredentials): Promise<AnalyticsResult> {
    const credentials = await this.ensureValidCredentials(account);
    const item = await this.videoResource(externalPostId, credentials.accessToken, "statistics");
    await this.config.usage?.record({ category: "SOCIAL_API", provider: this.id, operation: "video-lookup", quantity: 1, unit: "API_QUOTA_UNIT", metadata: { videoId: externalPostId } });
    const stats = (item?.statistics ?? {}) as Record<string, string>;
    return {
      views: Number(stats.viewCount ?? 0),
      likes: Number(stats.likeCount ?? 0),
      comments: Number(stats.commentCount ?? 0),
      shares: 0,
    };
  }

  async me(accessToken: string): Promise<{ id: string; title: string }> {
    const url = `${DATA_ENDPOINT}/channels?part=id,snippet&mine=true`;
    let response: Response;
    try {
      response = await this.fetcher(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    } catch (error) {
      throw new DomainError("YOUTUBE_CHANNEL_LOOKUP_FAILED", `Cannot reach YouTube Data API: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id, stage: "channel-lookup", url: sanitizeUrl(url) });
    }
    if (!response.ok) throw await this.mapError(response, "YOUTUBE_CHANNEL_LOOKUP_FAILED", "channel-lookup", url, "YouTube channel lookup failed");
    const body = await response.json().catch(() => null) as { items?: Array<{ id?: string; snippet?: { title?: string } }> } | null;
    const item = body?.items?.[0];
    if (!item?.id) throw new DomainError("YOUTUBE_CHANNEL_NOT_FOUND", "YouTube returned no channel for this account; the OAuth scope may be incomplete", "permanent", { provider: this.id, stage: "channel-lookup" });
    await this.config.usage?.record({ category: "SOCIAL_API", provider: this.id, operation: "channel-lookup", quantity: 1, unit: "API_QUOTA_UNIT" });
    return { id: item.id, title: item.snippet?.title ?? "YouTube channel" };
  }

  private redirectUri() {
    return this.config.redirectUri ?? `${process.env.NEXTAUTH_URL ?? process.env.AUTH_URL ?? "http://localhost:3000"}/api/social/oauth/callback`;
  }

  private async refresh(account: SocialAccountCredentials): Promise<SocialAccountCredentials> {
    if (!this.config.clientId || !this.config.clientSecret) throw new DomainError("YOUTUBE_OAUTH_NOT_CONFIGURED", "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required to refresh YouTube tokens");
    let response: Response;
    try {
      response = await this.fetcher(TOKEN_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          refresh_token: account.refreshToken ?? "",
          grant_type: "refresh_token",
        }),
      });
    } catch (error) {
      throw new DomainError("YOUTUBE_TOKEN_REFRESH_FAILED", `Cannot reach Google token endpoint: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id, stage: "token-refresh", url: sanitizeUrl(TOKEN_ENDPOINT) });
    }
    const body = await response.json().catch(() => null) as { access_token?: string; expires_in?: number; error?: string } | null;
    const details = { provider: this.id, status: response.status, stage: "token-refresh" as RequestStage, url: sanitizeUrl(TOKEN_ENDPOINT) };
    if (!response.ok) {
      if (response.status === 400 || response.status === 401 || body?.error === "invalid_grant") {
        throw new DomainError("SOCIAL_REAUTH_REQUIRED", `YouTube refresh failed (${body?.error ?? response.status}); reconnect the account`, "permanent", details);
      }
      if (response.status === 429 || response.status >= 500) {
        throw new DomainError("YOUTUBE_TOKEN_REFRESH_FAILED", `YouTube token refresh failed (${response.status})`, "retryable", details);
      }
      throw new DomainError("YOUTUBE_TOKEN_REFRESH_FAILED", `YouTube token refresh failed (${response.status})`, "permanent", details);
    }
    if (!body?.access_token) throw new DomainError("YOUTUBE_TOKEN_REFRESH_FAILED", "Google returned no access token", "retryable", { provider: this.id, stage: "token-refresh" });
    await this.config.usage?.record({ category: "SOCIAL_API", provider: this.id, operation: "token-refresh", quantity: 1, unit: "API_QUOTA_UNIT" });
    return { ...account, accessToken: body.access_token, expiresAt: new Date(Date.now() + (body.expires_in ?? 3_600) * 1_000) };
  }

  private async upload(video: PublishVideoInput, accessToken: string): Promise<string> {
    const metadata = {
      snippet: { title: video.title, description: video.description, tags: video.tags ?? [] },
      status: { privacyStatus: video.privacyStatus ?? this.privacyStatus, selfDeclaredMadeForKids: false },
    };
    const initUrl = new URL(UPLOAD_ENDPOINT);
    initUrl.searchParams.set("uploadType", "resumable");
    initUrl.searchParams.set("part", "snippet,status");

    let initiate: Response;
    try {
      initiate = await this.fetcher(initUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "video/mp4",
          "X-Upload-Content-Length": String(video.body.byteLength),
        },
        body: JSON.stringify(metadata),
      });
    } catch (error) {
      throw new DomainError("YOUTUBE_UPLOAD_INIT_FAILED", `Cannot reach YouTube upload endpoint: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id, stage: "upload-init", url: sanitizeUrl(initUrl.href) });
    }
    if (!initiate.ok) throw await this.mapError(initiate, "YOUTUBE_UPLOAD_INIT_FAILED", "upload-init", initUrl.href, "YouTube upload initialization failed");
    const uploadUrl = initiate.headers.get("location");
    if (!uploadUrl) throw new DomainError("YOUTUBE_UPLOAD_SESSION_MISSING", "YouTube returned no resumable upload session Location header", "retryable", { provider: this.id, status: initiate.status, stage: "upload-init", url: sanitizeUrl(initUrl.href) });

    let upload: Response;
    try {
      upload = await this.fetcher(uploadUrl, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "video/mp4",
          "Content-Length": String(video.body.byteLength),
          "Content-Range": `bytes 0-${video.body.byteLength - 1}/${video.body.byteLength}`,
        },
        body: video.body as unknown as BodyInit,
      });
    } catch (error) {
      throw new DomainError("YOUTUBE_UPLOAD_FAILED", `Cannot stream the video to YouTube: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id, stage: "upload-media", url: sanitizeUrl(uploadUrl) });
    }
    if (upload.status === 308) {
      throw new DomainError("YOUTUBE_UPLOAD_INCOMPLETE", "YouTube reported an incomplete resumable upload", "retryable", { provider: this.id, status: 308, stage: "upload-media", url: sanitizeUrl(uploadUrl) });
    }
    if (!upload.ok) throw await this.mapError(upload, "YOUTUBE_UPLOAD_FAILED", "upload-media", uploadUrl, "YouTube media upload failed");
    const body = await upload.json().catch(() => null) as { id?: string } | null;
    if (!body?.id) throw new DomainError("YOUTUBE_UPLOAD_MISSING_ID", "YouTube accepted the upload but returned no video id", "retryable", { provider: this.id, stage: "upload-media", url: sanitizeUrl(uploadUrl) });
    return body.id;
  }

  private async videoUploadState(videoId: string, accessToken: string): Promise<PublishResult["status"]> {
    const item = await this.videoResource(videoId, accessToken, "status,processingDetails");
    const uploadStatus = String((item?.status as { uploadStatus?: string } | undefined)?.uploadStatus ?? "");
    if (uploadStatus === "processed") return "PUBLISHED";
    if (uploadStatus === "rejected" || uploadStatus === "failed") throw new DomainError("YOUTUBE_PROCESSING_FAILED", `YouTube rejected the uploaded video (${uploadStatus})`, "permanent", { provider: this.id, stage: "video-lookup" });
    return "PROCESSING";
  }

  private async videoResource(videoId: string, accessToken: string, part: string): Promise<Record<string, unknown> | undefined> {
    const url = `${DATA_ENDPOINT}/videos?${new URLSearchParams({ part, id: videoId }).toString()}`;
    let response: Response;
    try {
      response = await this.fetcher(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    } catch (error) {
      throw new DomainError("YOUTUBE_VIDEO_LOOKUP_FAILED", `Cannot reach YouTube Data API: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id, stage: "video-lookup", url: sanitizeUrl(url) });
    }
    if (!response.ok) throw await this.mapError(response, "YOUTUBE_VIDEO_LOOKUP_FAILED", "video-lookup", url, "YouTube video lookup failed");
    const body = await response.json().catch(() => null) as { items?: Array<Record<string, unknown>> } | null;
    const item = body?.items?.[0];
    if (!item) throw new DomainError("YOUTUBE_VIDEO_NOT_FOUND", "YouTube returned no video record", "retryable", { provider: this.id, stage: "video-lookup", url: sanitizeUrl(url) });
    return item;
  }

  private async googleError(response: Response): Promise<{ reason?: string; message?: string; code?: string }> {
    if (!response.body) return {};
    try {
      const body = await response.json() as GoogleErrorBody;
      const err = body?.error;
      if (!err) return {};
      return {
        reason: err.errors?.[0]?.reason,
        message: err.errors?.[0]?.message ?? err.message,
        code: err.code != null ? String(err.code) : undefined,
      };
    } catch {
      return {};
    }
  }

  private async mapError(response: Response, code: string, stage: RequestStage, url: string, fallback: string): Promise<DomainError> {
    const status = response.status;
    const google = await this.googleError(response);
    const details = { provider: this.id, status, stage, url: sanitizeUrl(url), googleCode: google.code, googleReason: google.reason, googleMessage: google.message };
    if (status === 429 || (google.reason && QUOTA_REASONS.has(google.reason))) {
      return new DomainError("YOUTUBE_QUOTA_EXCEEDED", `YouTube API quota exceeded (${status})`, "retryable", details);
    }
    if (status === 401 || status === 403) {
      return new DomainError("SOCIAL_REAUTH_REQUIRED", `YouTube requires reauthentication (${status})`, "permanent", { ...details, code: "YOUTUBE_AUTH_FAILED" });
    }
    if (status >= 500) {
      return new DomainError("YOUTUBE_API_ERROR", `YouTube API error (${status})`, "retryable", details);
    }
    const message = google.message ? `${fallback} (${status}): ${google.message}` : `${fallback} (${status})`;
    return new DomainError(code, message, "permanent", details);
  }
}
