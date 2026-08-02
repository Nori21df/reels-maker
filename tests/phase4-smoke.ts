import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AIRouter, AIProviderRegistry, CircuitBreaker, DeterministicTTSProvider, MemoryQuotaTracker } from "@faceless/ai";
import { db, PrismaUsageLedger } from "@faceless/db";
import { VisualGenerationService, VisualJobProcessor, VoiceGenerationService, VoiceJobProcessor } from "@faceless/pipeline";
import { MemoryQueueBroker } from "@faceless/queue";
import { LocalStorageProvider } from "@faceless/storage";
import { TestImageProvider } from "./helpers/test-image-provider";

async function main() {
  const root = await mkdtemp(path.join(tmpdir(), "faceless-phase4-"));
  const user = await db.user.create({ data: { email: `phase4-${Date.now()}@example.test` } });
  try {
    const series = await db.series.create({ data: { userId: user.id, name: "Phase 4", description: "Voice lifecycle acceptance fixture", niche: "testing", visualStyle: "cinematic", voiceId: "narrator-male-warm", musicMode: "none" } });
    const project = await db.videoProject.create({ data: { seriesId: series.id, title: "Narration lifecycle", topic: "Voice", hook: "Listen closely", script: "This complete narration proves that generated speech is stored, normalized, versioned, replayable, and safely reused when only a visual changes.", duration: 20, status: "VISUALS_READY", currentStage: "VISUALS_READY", progress: 50 } });
    await db.topicHistory.create({ data: { seriesId: series.id, videoProjectId: project.id, revision: 1, title: project.title, angle: "Voice", summary: "A durable voice test" } });
    const scenes = await Promise.all([0, 1].map((sceneIndex) => db.scene.create({ data: { videoProjectId: project.id, revision: 1, sceneIndex, narration: sceneIndex ? "Safely reused when only a visual changes." : "This complete narration proves durable generated speech.", visualPrompt: `Cinematic visual ${sceneIndex}`, durationMs: 10_000 } })));
    for (const scene of scenes) await db.asset.create({ data: { videoProjectId: project.id, sceneId: scene.id, lineageKey: `scene:${scene.sceneIndex}:image`, type: "scene-image", lifecycle: "SOURCE", provider: "fixture", objectKey: `fixture/${scene.sceneIndex}.webp`, mimeType: "image/webp", hash: `hash-${scene.sceneIndex}`, sizeBytes: 1, revision: 1, active: true } });

    const registry = new AIProviderRegistry();
    registry.register({ provider: new DeterministicTTSProvider(), enabled: true, priority: 1, models: ["mock-narrator-v1"] });
    registry.register({ provider: new TestImageProvider(), enabled: true, priority: 1, models: ["test-image-v1"] });
    const router = new AIRouter(registry, new CircuitBreaker(), new MemoryQuotaTracker(), new PrismaUsageLedger());
    const queues = new MemoryQueueBroker();
    const storage = new LocalStorageProvider(root, new PrismaUsageLedger());
    const voices = new VoiceGenerationService(queues);
    const voiceProcessor = new VoiceJobProcessor(router, storage);

    await voices.start(user.id, project.id);
    const queued = queues.jobs("generation").find((job) => job.name === "generate-voice");
    if (!queued) throw new Error("Voice job was not queued");
    await voiceProcessor.process(queued.data as { videoProjectId: string; revision: number; userId: string });
    await voiceProcessor.process(queued.data as { videoProjectId: string; revision: number; userId: string });
    const first = await db.videoProject.findUniqueOrThrow({ where: { id: project.id }, include: { voiceTracks: { where: { revision: 1 }, include: { asset: true } }, usage: true } });
    if (first.status !== "VOICE_READY" || first.voiceTracks.length !== 1 || first.voiceTracks[0].sampleRate !== 48_000 || first.voiceTracks[0].channels !== 1 || first.usage.filter((item) => item.category === "TTS").length !== 1) throw new Error("Initial voice lifecycle or idempotency failed");

    await voices.regenerate(user.id, project.id);
    await voiceProcessor.process({ videoProjectId: project.id, revision: 2, userId: user.id });
    const second = await db.voiceTrack.findUniqueOrThrow({ where: { videoProjectId_revision: { videoProjectId: project.id, revision: 2 } }, include: { asset: true } });
    if (second.version !== 2 || second.asset.objectKey === first.voiceTracks[0].asset.objectKey) throw new Error("Voice regeneration did not create a new immutable version");

    const ttsBeforeImageEdit = await db.usageRecord.count({ where: { videoProjectId: project.id, category: "TTS" } });
    const visuals = new VisualGenerationService(queues, storage);
    await visuals.regenerate(user.id, project.id, 0);
    await new VisualJobProcessor(router, storage).process({ videoProjectId: project.id, revision: 3, userId: user.id, sceneIndex: 0 });
    const final = await db.videoProject.findUniqueOrThrow({ where: { id: project.id }, include: { voiceTracks: { where: { revision: 3 }, include: { asset: true } }, assets: { where: { revision: 3, type: "scene-image", active: true } } } });
    const ttsAfterImageEdit = await db.usageRecord.count({ where: { videoProjectId: project.id, category: "TTS" } });
    if (final.status !== "VOICE_READY" || final.voiceTracks[0]?.version !== 2 || final.voiceTracks[0]?.asset.objectKey !== second.asset.objectKey || final.assets.length !== scenes.length || ttsAfterImageEdit !== ttsBeforeImageEdit) throw new Error("Visual edit did not preserve the valid voice track");
    console.log(JSON.stringify({ status: final.status, revision: final.revision, voiceVersion: final.voiceTracks[0].version, sampleRate: final.voiceTracks[0].sampleRate, visuals: final.assets.length, ttsUsage: ttsAfterImageEdit }));
  } finally {
    await db.user.delete({ where: { id: user.id } });
    await rm(root, { recursive: true, force: true });
  }
}

main().finally(() => db.$disconnect());
