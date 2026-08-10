import { describe, expect, it, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => {
  const state: { revision: number; finalAssetId: string | null } = { revision: 1, finalAssetId: "asset-1" };
  const tx = {
    videoProject: {
        findFirst: vi.fn(async () => ({ id: "v1", seriesId: "s1", script: "script", revision: state.revision, status: "SUBTITLES_READY", progress: 75 })),
        update: vi.fn(async (patch: { data: { revision?: number; finalAssetId?: string | null } }) => { if (patch.data.revision !== undefined) state.revision = patch.data.revision; if ("finalAssetId" in patch.data) state.finalAssetId = patch.data.finalAssetId ?? null; return { id: "v1", revision: state.revision }; }),
      },
    voiceTrack: { findUnique: vi.fn(async () => ({ id: "vt1", asset: { id: "va1" } })), create: vi.fn(async (input: { data: { revision: number } }) => ({ id: "vt-clone", revision: input.data.revision })) },
    subtitleTrack: { findFirst: vi.fn(async () => ({ id: "st1" })) },
    scene: { findMany: vi.fn(async () => [{ id: "sc1", sceneIndex: 0, narration: "n", visualPrompt: "p", durationMs: 3000 }]), create: vi.fn(async (input: { data: { sceneIndex: number } }) => ({ id: `scene-${input.data.sceneIndex}` })) },
    asset: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null), create: vi.fn(async () => ({ id: "asset-clone" })) },
    topicHistory: { findUnique: vi.fn(async () => null) },
    pipelineDependency: {
      create: vi.fn(async (input: { data: { key: string; state: string } }) => input.data),
      upsert: vi.fn(async () => undefined),
    },
    pipelineEvent: { create: vi.fn(async (input: { data: { eventType: string } }) => ({ id: "e1", ...input.data })) },
  };
  return {
    state,
    tx,
    videoProject: {
      findFirst: vi.fn(async () => ({ id: "v1", seriesId: "s1", script: "script", revision: state.revision, status: "SUBTITLES_READY", progress: 75 })),
    },
    voiceTrack: { findUnique: vi.fn(async () => ({ id: "vt1" })) },
    subtitleTrack: { findFirst: vi.fn(async () => ({ id: "st1" })) },
    $transaction: vi.fn(async (callback: (transaction: unknown) => Promise<unknown>) => callback(tx)),
  };
});

vi.mock("@faceless/db", () => ({ db, PrismaUsageLedger: class { async record() {} } }));
vi.mock("@faceless/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@faceless/queue")>();
  return { ...actual, publishVideoEvent: vi.fn(async () => undefined) };
});

import { SubtitleGenerationService } from "@faceless/pipeline";
import { MemoryQueueBroker } from "@faceless/queue";

describe("subtitle regeneration revision integrity", () => {
  beforeEach(() => { vi.clearAllMocks(); db.state.revision = 1; db.state.finalAssetId = "asset-1"; db.subtitleTrack.findFirst.mockResolvedValue({ id: "st1" }); });

  it("clones to a new revision instead of regenerating in-place when realigning", async () => {
    const queues = new MemoryQueueBroker();
    const service = new SubtitleGenerationService(queues);
    const project = await service.start("u1", "v1", { force: true });
    expect(project.revision).toBe(2);
    const job = queues.jobs("generation")[0];
    expect(job).toMatchObject({ name: "generate-subtitles", data: { videoProjectId: "v1", revision: 2, userId: "u1" } });
    expect(db.tx.videoProject.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ revision: 2, finalAssetId: null, status: "GENERATING_SUBTITLES" }) }));
    expect(db.tx.pipelineEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "subtitles.regeneration-started", metadata: { revision: 2 } }) }));
  });

  it("keeps first-time generation in place at the current revision", async () => {
    db.subtitleTrack.findFirst.mockResolvedValue(null as never);
    const queues = new MemoryQueueBroker();
    const service = new SubtitleGenerationService(queues);
    const project = await service.start("u1", "v1", { force: true });
    expect(project.revision).toBe(1);
    const job = queues.jobs("generation")[0];
    expect(job).toMatchObject({ name: "generate-subtitles", data: { videoProjectId: "v1", revision: 1, userId: "u1" } });
    expect(db.tx.pipelineEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ eventType: "subtitles.started" }) }));
  });

  it("does not enqueue a duplicate job when subtitles already exist without force", async () => {
    const queues = new MemoryQueueBroker();
    const service = new SubtitleGenerationService(queues);
    const project = await service.start("u1", "v1");
    expect(project.revision).toBe(1);
    expect(queues.jobs("generation")).toHaveLength(0);
  });
});
