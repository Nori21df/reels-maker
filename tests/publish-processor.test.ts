import { describe, expect, it, vi, beforeEach } from "vitest";
import { DomainError } from "@faceless/shared";
import { MockSocialProvider, SocialProviderRegistry } from "@faceless/social";

const db = vi.hoisted(() => {
  const pipelineEvents: unknown[] = [];
  const state: { jobStatus: string | null; videoStatus: string; postCreated: boolean } = { jobStatus: null, videoStatus: "READY", postCreated: false };
  const tx = {
    publishJob: { update: vi.fn(async (patch: { data: { status: string } }) => { state.jobStatus = patch.data.status; return { id: "j1" }; }) },
    publishedPost: { upsert: vi.fn(async () => { state.postCreated = true; return { externalPostId: "post-1" }; }) },
    videoProject: { update: vi.fn(async () => { state.videoStatus = "PUBLISHED"; return { id: "v1" }; }) },
    pipelineEvent: { create: vi.fn(async (input: { data: unknown }) => { pipelineEvents.push(input.data); return { id: "e1", ...(input.data as object) }; }) },
  };
  return {
    state,
    pipelineEvents,
    tx,
    videoProject: {
      findFirst: vi.fn(async () => ({ id: "v1", title: "Test reel", topic: "topic", seriesId: "s1", series: { userId: "u1", description: "series description" }, status: "READY", revision: 1, finalAssetId: "asset-1", currentStage: "READY", progress: 90 })),
      update: vi.fn(async (patch: { data: { status: string } }) => { state.videoStatus = patch.data.status; return { id: "v1" }; }),
    },
    socialAccount: { findFirst: vi.fn(async () => ({ id: "account-1", userId: "u1", platform: "youtube" })) },
    asset: { findFirst: vi.fn(async () => ({ id: "asset-1", objectKey: "final/v1.mp4", active: true })) },
    publishJob: {
      findUnique: vi.fn(async () => ({ id: "j1", status: "QUEUED" })),
      update: vi.fn(async (patch: { data: { status: string } }) => { state.jobStatus = patch.data.status; return { id: "j1" }; }),
      create: vi.fn(async (input: { data: { id: string; status: string } }) => { state.jobStatus = input.data.status; return { id: input.data.id }; }),
    },
    pipelineEvent: { create: vi.fn(async (input: { data: unknown }) => { pipelineEvents.push(input.data); return { id: "e2", ...(input.data as object) }; }) },
    $transaction: vi.fn(async (callback: (transaction: unknown) => Promise<unknown>) => callback(tx)),
  };
});

vi.mock("@faceless/db", () => ({ db, PrismaUsageLedger: class { async record() {} } }));

import { PublishJobProcessor, PrismaSocialAccountService } from "@faceless/pipeline";

class MemoryStorage {
  async getObject(key: string) { return Buffer.from(`video-bytes:${key}`); }
}

describe("Phase 9 publish job processor", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  function processor(accounts: PrismaSocialAccountService) {
    const registry = new SocialProviderRegistry();
    registry.register(new MockSocialProvider());
    return new PublishJobProcessor(registry, new MemoryStorage() as never, accounts);
  }

  it("publishes through the provider and records the post in a transaction", async () => {
    const accounts = { credentials: async () => ({ accessToken: "mock", expiresAt: new Date(Date.now() + 3_600_000) }), persistRefreshed: async () => undefined } as unknown as PrismaSocialAccountService;
    const result = await processor(accounts).process({ publishJobId: "j1", videoProjectId: "v1", socialAccountId: "account-1", platform: "youtube" });
    expect(result.status).toBe("PUBLISHED");
    expect(result.externalPostId).toMatch(/^mock-test-reel-\d+$/);
    expect(db.state.jobStatus).toBe("READY");
    expect(db.state.videoStatus).toBe("PUBLISHED");
    expect(db.state.postCreated).toBe(true);
    expect(db.tx.publishJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "READY", externalPostId: result.externalPostId }) }));
    expect(db.tx.pipelineEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "publish.completed", stage: "PUBLISH" }) }));
  });

  it("marks reauth failures and keeps the video retryable without dead-lettering", async () => {
    const accounts = { credentials: async () => ({ accessToken: "mock" }) } as unknown as PrismaSocialAccountService;
    const processorInstance = processor(accounts);
    const capture = vi.fn();
    (processorInstance as unknown as { deadLetters: { capture: typeof capture } }).deadLetters = { capture };
    const error = new DomainError("SOCIAL_REAUTH_REQUIRED", "reconnect the account");
    await processorInstance.fail({ publishJobId: "j1", videoProjectId: "v1", socialAccountId: "account-1", platform: "youtube" }, error as never, 3, true);
    expect(db.state.jobStatus).toBe("REAUTH_REQUIRED");
    expect(db.state.videoStatus).toBe("READY");
    expect(capture).not.toHaveBeenCalled();
    expect(db.pipelineEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "publish.reauth-required" }) }));
  });

  it("dead-letters exhausted permanent failures and marks the job FAILED", async () => {
    const accounts = { credentials: async () => ({ accessToken: "mock" }) } as unknown as PrismaSocialAccountService;
    const processorInstance = processor(accounts);
    const capture = vi.fn();
    (processorInstance as unknown as { deadLetters: { capture: typeof capture } }).deadLetters = { capture };
    const error = new DomainError("YOUTUBE_UPLOAD_INIT_FAILED", "permanent upload failure");
    await processorInstance.fail({ publishJobId: "j1", videoProjectId: "v1", socialAccountId: "account-1", platform: "youtube" }, error as never, 3, true);
    expect(db.state.jobStatus).toBe("FAILED");
    expect(db.state.videoStatus).toBe("READY");
    expect(capture).toHaveBeenCalledOnce();
    expect(db.pipelineEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "publish.failed" }) }));
  });
});
