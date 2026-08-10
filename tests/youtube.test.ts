import { describe, expect, it } from "vitest";
import { DomainError, MemoryUsageLedger } from "@faceless/shared";
import { decryptToken, encryptToken, YouTubeSocialProvider } from "@faceless/social";

const KEY = Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");

function response(body: unknown, init: ResponseInit & { headers?: Record<string, string> } = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status: init.status ?? 200,
    statusText: init.statusText ?? "OK",
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}

function mockFetch(routes: Array<{ match: (url: string, init?: RequestInit) => boolean; respond: (url: string, init?: RequestInit) => Response }>) {
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    for (const route of routes) {
      if (route.match(url, init)) return route.respond(url, init);
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  return fetcher as typeof fetch;
}

describe("Phase 9 YouTube publishing", () => {
  it("round-trips tokens through AES-256-GCM and falls back to plain:", () => {
    const token = "ya29.secret-token";
    const encrypted = encryptToken(token, KEY);
    expect(encrypted).not.toContain(token);
    expect(decryptToken(encrypted, KEY)).toBe(token);
    expect(decryptToken(encryptToken(token), undefined)).toBe(token);
    expect(() => decryptToken(encrypted, undefined)).toThrowError(DomainError);
    expect(() => decryptToken(encrypted, Buffer.alloc(32).toString("base64"))).toThrowError(DomainError);
    expect(() => encryptToken(token, "too-short")).toThrowError(DomainError);
  });

  it("builds an offline-consent authorization URL with the requested state", () => {
    const provider = new YouTubeSocialProvider({ clientId: "client-1", redirectUri: "http://localhost:3000/api/social/oauth/callback" });
    const url = provider.authorizeUrl("state-abc");
    expect(url).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    const params = new URLSearchParams(url.split("?")[1] ?? "");
    expect(params.get("client_id")).toBe("client-1");
    expect(params.get("state")).toBe("state-abc");
    expect(params.get("access_type")).toBe("offline");
    expect(params.get("response_type")).toBe("code");
    expect(params.get("scope")).toContain("youtube.upload");
    expect(params.get("redirect_uri")).toContain("/api/social/oauth/callback");
    expect(() => new YouTubeSocialProvider({}).authorizeUrl("s")).toThrowError(DomainError);
  });

  it("exchanges an authorization code and records usage", async () => {
    const usage = new MemoryUsageLedger();
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      redirectUri: "http://localhost:3000/api/social/oauth/callback",
      usage,
      fetch: mockFetch([
        { match: (url) => url === "https://oauth2.googleapis.com/token", respond: () => response({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 }) },
      ]),
    });
    const result = await provider.exchangeCode("code-1");
    expect(result.accessToken).toBe("access-1");
    expect(result.refreshToken).toBe("refresh-1");
    expect(usage.records.some((record) => record.operation === "oauth-token-exchange")).toBe(true);
  });

  it("maps Google rejection of the code to a permanent error", async () => {
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([{ match: () => true, respond: () => response({ error: "invalid_grant" }, { status: 400 }) }]),
    });
    await expect(provider.exchangeCode("bad-code")).rejects.toMatchObject({ code: "YOUTUBE_OAUTH_EXCHANGE_FAILED", kind: "permanent" });
  });

  it("refreshes expired tokens and requires reauth on invalid_grant", async () => {
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([{ match: () => true, respond: () => response({ access_token: "access-2", expires_in: 3600 }) }]),
    });
    const refreshed = await provider.ensureValidCredentials({ accessToken: "stale", refreshToken: "refresh-1", expiresAt: new Date(0) });
    expect(refreshed.accessToken).toBe("access-2");

    const failing = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([{ match: () => true, respond: () => response({ error: "invalid_grant" }, { status: 400 }) }]),
    });
    await expect(failing.ensureValidCredentials({ accessToken: "stale", refreshToken: "refresh-1", expiresAt: new Date(0) })).rejects.toMatchObject({ code: "SOCIAL_REAUTH_REQUIRED" });
    await expect(failing.ensureValidCredentials({ accessToken: "", refreshToken: "", expiresAt: new Date(0) })).rejects.toMatchObject({ code: "SOCIAL_REAUTH_REQUIRED" });
  });

  it("publishes a video through the resumable protocol", async () => {
    const usage = new MemoryUsageLedger();
    let uploadBytes: string | null = null;
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      privacyStatus: "unlisted",
      usage,
      fetch: mockFetch([
        { match: (url) => url.includes("uploadType=resumable"), respond: () => response({}, { status: 200, headers: { location: "https://upload.googleapis.com/up/1" } }) },
        { match: (url) => url === "https://upload.googleapis.com/up/1", respond: (_url, init) => { uploadBytes = String(init?.body instanceof Uint8Array ? init.body.byteLength : String(init?.body ?? "").length); return response({ id: "vid-123" }, { status: 200 }); } },
        { match: (url) => url.includes("/videos?part="), respond: () => response({ items: [{ status: { uploadStatus: "processed" } }] }) },
      ]),
    });
    const result = await provider.publishVideo(
      { title: "My reel", description: "desc", tags: ["a", "b"], privacyStatus: "unlisted", body: Buffer.from([1, 2, 3]) },
      { accessToken: "access-1", refreshToken: "refresh-1", expiresAt: new Date(Date.now() + 3_600_000) },
    );
    expect(result.externalPostId).toBe("vid-123");
    expect(result.status).toBe("PUBLISHED");
    expect(uploadBytes).toBe("3");
    expect(usage.records.filter((record) => record.category === "SOCIAL_API").length).toBe(2);
  });

  it("classifies upload failures as reauth, quota, incomplete, or retryable", async () => {
    const cases: Array<{ status: number; body?: unknown; headers?: Record<string, string>; expectCode: string }> = [
      { status: 401, body: { error: { code: 401 } }, expectCode: "SOCIAL_REAUTH_REQUIRED" },
      { status: 403, body: { error: { code: 403 } }, expectCode: "SOCIAL_REAUTH_REQUIRED" },
      { status: 429, body: { error: { code: 429 } }, expectCode: "YOUTUBE_QUOTA_EXCEEDED" },
      { status: 500, body: {}, expectCode: "YOUTUBE_API_ERROR" },
      { status: 400, body: { error: { code: 400 } }, expectCode: "YOUTUBE_UPLOAD_INIT_FAILED" },
    ];
    for (const testCase of cases) {
      const provider = new YouTubeSocialProvider({
        clientId: "client-1",
        clientSecret: "secret-1",
        fetch: mockFetch([{ match: () => true, respond: () => response(testCase.body, { status: testCase.status, headers: testCase.headers }) }]),
      });
      const error = await provider.publishVideo({ title: "t", description: "d", body: Buffer.from([1]) }, { accessToken: "a" }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe(testCase.expectCode);
      if (testCase.expectCode === "YOUTUBE_QUOTA_EXCEEDED") expect((error as DomainError).kind).toBe("retryable");
      if (testCase.expectCode === "SOCIAL_REAUTH_REQUIRED") expect((error as DomainError).kind).toBe("permanent");
    }
  });

  it("reports an incomplete resumable upload", async () => {
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([
        { match: (url) => url.includes("uploadType=resumable"), respond: () => response({}, { status: 200, headers: { location: "https://upload.googleapis.com/up/2" } }) },
        { match: (url) => url === "https://upload.googleapis.com/up/2", respond: () => response({}, { status: 308 }) },
      ]),
    });
    await expect(provider.publishVideo({ title: "t", description: "d", body: Buffer.from([1]) }, { accessToken: "a" })).rejects.toMatchObject({ code: "YOUTUBE_UPLOAD_INCOMPLETE" });
  });

  it("reads analytics from video statistics", async () => {
    const provider = new YouTubeSocialProvider({
      fetch: mockFetch([{ match: () => true, respond: () => response({ items: [{ statistics: { viewCount: "42", likeCount: "7", commentCount: "2" } }] }) }]),
    });
    const result = await provider.getAnalytics("vid-123", { accessToken: "a", expiresAt: new Date(Date.now() + 3_600_000) });
    expect(result.views).toBe(42);
    expect(result.likes).toBe(7);
    expect(result.comments).toBe(2);
  });

  it("resolves the connected channel for an account", async () => {
    const provider = new YouTubeSocialProvider({
      fetch: mockFetch([{ match: (url) => url.includes("/channels?part="), respond: () => response({ items: [{ id: "channel-1", snippet: { title: "My Channel" } }] }) }]),
    });
    const channel = await provider.me("access-1");
    expect(channel.id).toBe("channel-1");
    expect(channel.title).toBe("My Channel");
    await expect(provider.me("access-1")).resolves.toBeDefined();
  });

  it("refuses to publish when credentials are missing or reauth is required", async () => {
    const provider = new YouTubeSocialProvider({ clientId: "client-1", clientSecret: "secret-1" });
    await expect(provider.publishVideo({ title: "t", description: "d", body: Buffer.from([1]) }, { accessToken: "", expiresAt: new Date(0) })).rejects.toMatchObject({ code: "SOCIAL_REAUTH_REQUIRED" });
    await expect(provider.publishVideo({ title: "t", description: "d", body: Buffer.from([1]) }, { accessToken: "a", reauthRequired: true, expiresAt: new Date(Date.now() + 3_600_000) })).rejects.toMatchObject({ code: "SOCIAL_REAUTH_REQUIRED" });
  });
});

describe("Phase 9 resumable upload protocol", () => {
  const future = new Date(Date.now() + 3_600_000);

  it("initializes against the correct Google endpoint with OAuth and media headers", async () => {
    let initUrl = "";
    let initHeaders: Record<string, string> = {};
    let initBody: { snippet?: { title?: string }; status?: { privacyStatus?: string } } = {};
    const body = Buffer.from([1, 2, 3, 4]);
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([
        { match: (url) => url.includes("uploadType=resumable"), respond: (url, init) => { initUrl = url; initHeaders = Object.fromEntries(new Headers(init?.headers).entries()); initBody = JSON.parse(String(init?.body)); return response({}, { status: 200, headers: { location: "https://upload.googleapis.com/up/9" } }); } },
        { match: (url) => url === "https://upload.googleapis.com/up/9", respond: () => response({ id: "vid-9" }, { status: 200 }) },
        { match: () => true, respond: () => response({ items: [{ status: { uploadStatus: "processed" } }] }) },
      ]),
    });
    await provider.publishVideo({ title: "T", description: "D", tags: ["x"], body }, { accessToken: "token-1", refreshToken: "refresh-1", expiresAt: future });
    const parsed = new URL(initUrl);
    expect(`${parsed.origin}${parsed.pathname}`).toBe("https://www.googleapis.com/upload/youtube/v3/videos");
    expect(parsed.searchParams.get("uploadType")).toBe("resumable");
    expect(parsed.searchParams.get("part")).toBe("snippet,status");
    expect(initUrl).toContain("snippet%2Cstatus");
    expect(initHeaders.authorization).toBe("Bearer token-1");
    expect(initHeaders["x-upload-content-type"]).toBe("video/mp4");
    expect(initHeaders["x-upload-content-length"]).toBe("4");
    expect(initHeaders["content-type"]).toContain("application/json");
    expect(initBody.snippet?.title).toBe("T");
    expect(initBody.status?.privacyStatus).toBe("private");
  });

  it("PUTs the exact video bytes to the upload session Location", async () => {
    let putUrl = "";
    let putHeaders: Record<string, string> = {};
    let putBody: Uint8Array = new Uint8Array(0);
    const body = Buffer.from([9, 8, 7, 6, 5]);
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([
        { match: (url) => url.includes("uploadType=resumable"), respond: () => response({}, { status: 200, headers: { location: "https://upload.googleapis.com/up/42" } }) },
        { match: (url) => url === "https://upload.googleapis.com/up/42", respond: (url, init) => { putUrl = url; putHeaders = Object.fromEntries(new Headers(init?.headers).entries()); putBody = init?.body as Uint8Array; return response({ id: "vid-42" }, { status: 200 }); } },
        { match: () => true, respond: () => response({ items: [{ status: { uploadStatus: "processed" } }] }) },
      ]),
    });
    await provider.publishVideo({ title: "T", description: "D", body }, { accessToken: "a", refreshToken: "r", expiresAt: future });
    expect(putUrl).toBe("https://upload.googleapis.com/up/42");
    expect(putHeaders["content-type"]).toBe("video/mp4");
    expect(putHeaders["content-length"]).toBe("5");
    expect(Array.from(new Uint8Array(putBody))).toEqual(Array.from(body));
  });

  it("surfaces Google diagnostics for a 404 initialization", async () => {
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([
        { match: () => true, respond: () => response({ error: { code: 404, message: "The video was not found", errors: [{ reason: "notFound", message: "The video was not found" }] } }, { status: 404 }) },
      ]),
    });
    const error = await provider.publishVideo({ title: "t", description: "d", body: Buffer.from([1]) }, { accessToken: "a" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe("YOUTUBE_UPLOAD_INIT_FAILED");
    expect((error as DomainError).kind).toBe("permanent");
    expect(String((error as DomainError).message)).toContain("YouTube upload initialization failed (404)");
    expect(String((error as DomainError).message)).toContain("The video was not found");
    expect((error as DomainError).details).toMatchObject({ stage: "upload-init", status: 404, googleReason: "notFound" });
    expect(JSON.stringify((error as DomainError).details)).not.toContain("accessToken");
  });

  it("requires the upload session Location header", async () => {
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([{ match: () => true, respond: () => response({}, { status: 200 }) }]),
    });
    await expect(provider.publishVideo({ title: "t", description: "d", body: Buffer.from([1]) }, { accessToken: "a" })).rejects.toMatchObject({ code: "YOUTUBE_UPLOAD_SESSION_MISSING", kind: "retryable" });
  });

  it("keeps quota and reauth mappings with staged diagnostics", async () => {
    const quota = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([{ match: () => true, respond: () => response({ error: { errors: [{ reason: "quotaExceeded", message: "The request cannot be completed" }] } }, { status: 429 }) }]),
    });
    const quotaError = await quota.publishVideo({ title: "t", description: "d", body: Buffer.from([1]) }, { accessToken: "a" }).catch((caught: unknown) => caught);
    expect(quotaError).toMatchObject({ code: "YOUTUBE_QUOTA_EXCEEDED", kind: "retryable" });
    expect((quotaError as DomainError).details).toMatchObject({ stage: "upload-init", status: 429, googleReason: "quotaExceeded" });

    const reauth = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([{ match: () => true, respond: () => response({ error: { code: 401 } }, { status: 401 }) }]),
    });
    const reauthError = await reauth.publishVideo({ title: "t", description: "d", body: Buffer.from([1]) }, { accessToken: "a" }).catch((caught: unknown) => caught);
    expect(reauthError).toMatchObject({ code: "SOCIAL_REAUTH_REQUIRED", kind: "permanent" });
    expect((reauthError as DomainError).details).toMatchObject({ stage: "upload-init", status: 401 });
  });

  it("does not misclassify YouTube's HTTP 403 quota response as reauthentication", async () => {
    const provider = new YouTubeSocialProvider({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: mockFetch([{ match: () => true, respond: () => response({ error: { code: 403, errors: [{ reason: "quotaExceeded", message: "Daily quota exhausted" }] } }, { status: 403 }) }]),
    });
    const error = await provider.publishVideo({ title: "t", description: "d", body: Buffer.from([1]) }, { accessToken: "a" }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "YOUTUBE_QUOTA_EXCEEDED", kind: "retryable" });
    expect((error as DomainError).details).toMatchObject({ stage: "upload-init", status: 403, googleReason: "quotaExceeded" });
  });
});
