import { describe, expect, it } from "vitest";
import { AIProviderRegistry } from "@faceless/ai";
import { AnalyticsScheduler, AnalyticsWorker, PublishService } from "@faceless/pipeline";
import { MemoryQueueBroker, queueNames, toBullJobId } from "@faceless/queue";
import { MockSocialProvider, SocialProviderRegistry } from "@faceless/social";

describe("social, publish, and analytics isolation", () => {
  it("encodes logical deterministic IDs into BullMQ-safe custom IDs", () => {
    expect(toBullJobId("visual:video-1:2:0")).not.toContain(":");
    expect(toBullJobId("visual:video-1:2:0")).toBe(toBullJobId("visual:video-1:2:0"));
    expect(toBullJobId("visual:video-1:2:0")).not.toBe(toBullJobId("visual:video-1:2:1"));
  });
  it("keeps AI and social provider registries separate", () => {
    const ai = new AIProviderRegistry(); const social = new SocialProviderRegistry(); social.register(new MockSocialProvider());
    expect(ai).not.toBeInstanceOf(SocialProviderRegistry);
    expect(social.get("mock-social").platform).toBe("youtube");
  });

  it("refreshes expired credentials and maps permanent refresh failures", async () => {
    const provider = new MockSocialProvider();
    const refreshed = await provider.ensureValidCredentials({ accessToken: "old", refreshToken: "refresh", expiresAt: new Date(0) });
    expect(refreshed.accessToken).toBe("mock-refreshed-access-token");
    await expect(provider.ensureValidCredentials({ accessToken: "", expiresAt: new Date(0) })).rejects.toMatchObject({ code: "SOCIAL_REAUTH_REQUIRED" });
  });

  it("allows manual and scheduled publish producers", async () => {
    const queue = new MemoryQueueBroker(); const publish = new PublishService(queue);
    await publish.publishNow("v1", "account1", "youtube");
    await publish.enqueueScheduled("v2", "account1", "youtube", new Date("2030-01-01"));
    expect(queue.jobs("publish")).toHaveLength(2);
  });

  it("schedules and persists mock analytics with adaptive polling", async () => {
    const queue = new MemoryQueueBroker(); const scheduler = new AnalyticsScheduler(queue);
    await scheduler.enqueue("youtube", "post1", "2026-08-02T10");
    expect(queue.jobs("analytics")[0]?.id).toBe("analytics:youtube:post1:2026-08-02T10");
    const social = new SocialProviderRegistry(); social.register(new MockSocialProvider()); const worker = new AnalyticsWorker(social);
    const result = await worker.execute("mock-social", "post1", { accessToken: "valid" });
    expect(result.views).toBe(1200); expect(worker.snapshots).toHaveLength(1);
    expect(scheduler.nextPoll(new Date(Date.now() - 2 * 3_600_000)).getTime()).toBeGreaterThan(Date.now());
  });

  it("defines all workload and DLQ names", () => {
    expect(Object.values(queueNames)).toEqual(expect.arrayContaining(["generation-queue-v2", "render-queue", "publish-queue", "analytics-queue", "generation-dlq", "render-dlq", "publish-dlq", "analytics-dlq"]));
  });
});
