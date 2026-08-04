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
const UPLOAD_ENDPOINT = "https://www.youtube.com/upload/youtube/v3/videos";
const DATA_ENDPOINT = "https://www.googleapis.com/youtube/v3";

export class YouTubeSocialProvider implements SocialProvider {
  readonly id = "youtube";
  readonly platform = "youtube" as const;
  private readonly fetcher: typeof fetch;
  private readonly privacyStatus: string;

  constructor(private readonly config: YouTubeProviderConfig = {}) {
    this.fetcher = config.fetch ?? globalThis.fetch.bind(globalThis);
    this.privacyStatus = config.privacyStatus ?? "private";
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
      throw new DomainError("YOUTUBE_OAUTH_EXCHANGE_FAILED", `Google rejected the authorization code: ${body?.error ?? response.status}`, "permanent", { provider: this.id, status: response.status });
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
    let response: Response;
    try {
      response = await this.fetcher(`${DATA_ENDPOINT}/channels?part=id,snippet&mine=true`, { headers: { Authorization: `Bearer ${accessToken}` } });
    } catch (error) {
      throw new DomainError("YOUTUBE_CHANNEL_LOOKUP_FAILED", `Cannot reach YouTube Data API: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id });
    }
    if (!response.ok) throw this.mapError(response, "YOUTUBE_CHANNEL_LOOKUP_FAILED");
    const body = await response.json().catch(() => null) as { items?: Array<{ id?: string; snippet?: { title?: string } }> } | null;
    const item = body?.items?.[0];
    if (!item?.id) throw new DomainError("YOUTUBE_CHANNEL_NOT_FOUND", "YouTube returned no channel for this account; the OAuth scope may be incomplete", "permanent", { provider: this.id });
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
      throw new DomainError("YOUTUBE_TOKEN_REFRESH_FAILED", `Cannot reach Google token endpoint: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id });
    }
    const body = await response.json().catch(() => null) as { access_token?: string; expires_in?: number; error?: string } | null;
    if (!response.ok) {
      if (response.status === 400 || response.status === 401 || body?.error === "invalid_grant") {
        throw new DomainError("SOCIAL_REAUTH_REQUIRED", `YouTube refresh failed (${body?.error ?? response.status}); reconnect the account`, "permanent", { provider: this.id, status: response.status });
      }
      if (response.status === 429 || response.status >= 500) {
        throw new DomainError("YOUTUBE_TOKEN_REFRESH_FAILED", `YouTube token refresh failed (${response.status})`, "retryable", { provider: this.id, status: response.status });
      }
      throw new DomainError("YOUTUBE_TOKEN_REFRESH_FAILED", `YouTube token refresh failed (${response.status})`, "permanent", { provider: this.id, status: response.status });
    }
    if (!body?.access_token) throw new DomainError("YOUTUBE_TOKEN_REFRESH_FAILED", "Google returned no access token", "retryable", { provider: this.id });
    await this.config.usage?.record({ category: "SOCIAL_API", provider: this.id, operation: "token-refresh", quantity: 1, unit: "API_QUOTA_UNIT" });
    return { ...account, accessToken: body.access_token, expiresAt: new Date(Date.now() + (body.expires_in ?? 3_600) * 1_000) };
  }

  private async upload(video: PublishVideoInput, accessToken: string): Promise<string> {
    const metadata = {
      snippet: { title: video.title, description: video.description, tags: video.tags ?? [] },
      status: { privacyStatus: video.privacyStatus ?? this.privacyStatus, selfDeclaredMadeForKids: false },
    };
    let initiate: Response;
    try {
      initiate = await this.fetcher(`${UPLOAD_ENDPOINT}?uploadType=resumable&part=snippet,status`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "video/*",
          "X-Upload-Content-Length": String(video.body.byteLength),
        },
        body: JSON.stringify(metadata),
      });
    } catch (error) {
      throw new DomainError("YOUTUBE_UPLOAD_INIT_FAILED", `Cannot reach YouTube upload endpoint: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id });
    }
    if (!initiate.ok) throw this.mapError(initiate, "YOUTUBE_UPLOAD_INIT_FAILED");
    const uploadUrl = initiate.headers.get("location");
    if (!uploadUrl) throw new DomainError("YOUTUBE_UPLOAD_INIT_FAILED", "YouTube returned no resumable upload URL", "retryable", { provider: this.id });

    let upload: Response;
    try {
      upload = await this.fetcher(uploadUrl, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "video/*",
          "Content-Range": `bytes 0-${video.body.byteLength - 1}/${video.body.byteLength}`,
        },
        body: video.body as unknown as BodyInit,
      });
    } catch (error) {
      throw new DomainError("YOUTUBE_UPLOAD_FAILED", `Cannot stream the video to YouTube: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id });
    }
    if (upload.status === 308) {
      throw new DomainError("YOUTUBE_UPLOAD_INCOMPLETE", "YouTube reported an incomplete resumable upload", "retryable", { provider: this.id, status: 308 });
    }
    if (!upload.ok) throw this.mapError(upload, "YOUTUBE_UPLOAD_FAILED");
    const body = await upload.json().catch(() => null) as { id?: string } | null;
    if (!body?.id) throw new DomainError("YOUTUBE_UPLOAD_MISSING_ID", "YouTube accepted the upload but returned no video id", "retryable", { provider: this.id });
    return body.id;
  }

  private async videoUploadState(videoId: string, accessToken: string): Promise<PublishResult["status"]> {
    const item = await this.videoResource(videoId, accessToken, "status,processingDetails");
    const uploadStatus = String((item?.status as { uploadStatus?: string } | undefined)?.uploadStatus ?? "");
    if (uploadStatus === "processed") return "PUBLISHED";
    if (uploadStatus === "rejected" || uploadStatus === "failed") throw new DomainError("YOUTUBE_PROCESSING_FAILED", `YouTube rejected the uploaded video (${uploadStatus})`, "permanent", { provider: this.id });
    return "PROCESSING";
  }

  private async videoResource(videoId: string, accessToken: string, part: string): Promise<Record<string, unknown> | undefined> {
    let response: Response;
    try {
      response = await this.fetcher(`${DATA_ENDPOINT}/videos?part=${encodeURIComponent(part)}&id=${encodeURIComponent(videoId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
    } catch (error) {
      throw new DomainError("YOUTUBE_VIDEO_LOOKUP_FAILED", `Cannot reach YouTube Data API: ${error instanceof Error ? error.message : String(error)}`, "retryable", { provider: this.id });
    }
    if (!response.ok) throw this.mapError(response, "YOUTUBE_VIDEO_LOOKUP_FAILED");
    const body = await response.json().catch(() => null) as { items?: Array<Record<string, unknown>> } | null;
    const item = body?.items?.[0];
    if (!item) throw new DomainError("YOUTUBE_VIDEO_NOT_FOUND", "YouTube returned no video record", "retryable", { provider: this.id });
    return item;
  }

  private mapError(response: Response, code: string): DomainError {
    const status = response.status;
    if (status === 401 || status === 403) {
      return new DomainError("SOCIAL_REAUTH_REQUIRED", `YouTube requires reauthentication (${status})`, "permanent", { provider: this.id, status, code: "YOUTUBE_AUTH_FAILED" });
    }
    if (status === 429) {
      return new DomainError("YOUTUBE_QUOTA_EXCEEDED", `YouTube API quota exceeded (${status})`, "retryable", { provider: this.id, status });
    }
    if (status >= 500) {
      return new DomainError("YOUTUBE_API_ERROR", `YouTube API error (${status})`, "retryable", { provider: this.id, status });
    }
    return new DomainError(code, `YouTube request failed (${status})`, "permanent", { provider: this.id, status });
  }
}
