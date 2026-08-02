import { describe, expect, it } from "vitest";
import { DependencyService, DeadLetterService, RealtimeService, RevisionService, VideoPipelineService } from "@faceless/pipeline";
import { MemoryQueueBroker } from "@faceless/queue";
import { MemoryPipelineEventStore } from "@faceless/db";
import { DomainError } from "@faceless/shared";

const renderData = { videoProjectId: "v1", revision: 1, voiceAssetId: "voice-1", subtitleAssetId: "subs-1", scenes: [{ sceneId: "s1", imageAssetId: "a1", durationMs: 3000 }], renderSettings: { width: 1080, height: 1920, fps: 30 } };

describe("pipeline lifecycle", () => {
  it("fan-in prevents early rendering and concurrent completions enqueue exactly once", async () => {
    const dependencies = new DependencyService(); const queues = new MemoryQueueBroker(); const pipeline = new VideoPipelineService(dependencies, queues);
    for (const key of ["scene-plan", "visual:1", "voice", "subtitles"]) dependencies.define({ videoProjectId: "v1", revision: 1, key, state: "PENDING" });
    dependencies.mark("v1", 1, "scene-plan", "READY"); dependencies.mark("v1", 1, "visual:1", "READY"); dependencies.mark("v1", 1, "voice", "READY");
    expect(await pipeline.requestRender(renderData)).toBe(false);
    dependencies.mark("v1", 1, "subtitles", "READY");
    await Promise.all(Array.from({ length: 20 }, () => pipeline.requestRender(renderData)));
    expect(queues.jobs("render")).toHaveLength(1);
    expect(queues.jobs("render")[0]).toMatchObject({ id: "render:v1:1", data: { renderManifestId: expect.any(String) } });
  });

  it("persists realtime state before publication and reconstructs on reconnect", async () => {
    const store = new MemoryPipelineEventStore(); const realtime = new RealtimeService(store);
    await realtime.persistThenPublish({ videoProjectId: "v1", stage: "GENERATING", type: "stage.completed", progress: 40 });
    expect(store.events[0]?.id).toBe(realtime.published[0]?.id);
    expect(await realtime.reconnectSnapshot("v1")).toEqual(realtime.published);
  });

  it("computes minimal dependency invalidation and rejects stale jobs", () => {
    const revisions = new RevisionService();
    expect(revisions.invalidations("narration")).toEqual(["scene-tts", "subtitles", "scene-render", "final-render"]);
    expect(revisions.invalidations("replace-image")).not.toContain("scene-tts");
    expect(revisions.invalidations("subtitle-style")).not.toContain("scene-image");
    expect(revisions.acceptsJob(15, 10)).toBe(false);
  });

  it("persists inspectable DLQ entries and protects retry from stale revisions", () => {
    const dlq = new DeadLetterService();
    const entry = dlq.capture("generation", { id: "g1", name: "generate-image", data: { revision: 10, sceneId: "s1", providerId: "mock" } }, new DomainError("INVALID_INPUT", "Prompt missing"), 1);
    expect(entry).toMatchObject({ domain: "generation", attemptCount: 1, errorCode: "INVALID_INPUT", status: "OPEN" });
    expect(() => dlq.retry(entry.id, 15)).toThrowError(/stale revision/i);
    dlq.discard(entry.id); expect(dlq.inspect(entry.id)?.status).toBe("DISCARDED");
  });

  it("routes permanent failures into independent domain DLQ records", () => {
    const dlq = new DeadLetterService();
    dlq.capture("render", { id: "r1", name: "render-video", data: {} }, new DomainError("INVALID_MANIFEST", "bad"), 1);
    dlq.capture("generation", { id: "g1", name: "generate-image", data: {} }, new DomainError("INVALID_PROMPT", "bad"), 1);
    dlq.capture("analytics", { id: "a1", name: "collect", data: {} }, new DomainError("POST_NOT_FOUND", "bad"), 1);
    expect(dlq.entries.map((item) => item.domain)).toEqual(["render", "generation", "analytics"]);
  });
});
