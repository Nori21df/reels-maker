import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AIRouter, AIProviderRegistry, CircuitBreaker, DeterministicTTSProvider, MemoryQuotaTracker } from "@faceless/ai";
import { db, PrismaUsageLedger } from "@faceless/db";
import { SubtitleGenerationService, SubtitleJobProcessor, VisualGenerationService, VisualJobProcessor, VoiceGenerationService, VoiceJobProcessor, type SubtitleAlignmentProvider } from "@faceless/pipeline";
import { MemoryQueueBroker } from "@faceless/queue";
import { LocalStorageProvider } from "@faceless/storage";
import { TestImageProvider } from "./helpers/test-image-provider";

class ProviderTimestampsOnly implements SubtitleAlignmentProvider {
  readonly id = "should-not-run";
  async align(): Promise<never> { throw new Error("Alignment fallback ran despite provider word timestamps"); }
}

async function main() {
  const root = await mkdtemp(path.join(tmpdir(), "faceless-phase5-"));
  const user = await db.user.create({ data: { email: `phase5-${Date.now()}@example.test` } });
  try {
    const series = await db.series.create({ data: { userId: user.id, name: "Phase 5", description: "Subtitle timing acceptance fixture", niche: "testing", visualStyle: "cinematic", voiceId: "narrator-female-clear", musicMode: "none" } });
    const script = "Word timestamps should produce short readable subtitle cues. Every highlighted word follows the narration audio precisely.";
    const project = await db.videoProject.create({ data: { seriesId: series.id, title: "Subtitle lifecycle", topic: "Timing", hook: "Read this", script, duration: 12, status: "VISUALS_READY", currentStage: "VISUALS_READY", progress: 50 } });
    const scene = await db.scene.create({ data: { videoProjectId: project.id, revision: 1, sceneIndex: 0, narration: script, visualPrompt: "Cinematic timing display", durationMs: 12_000 } });
    await db.asset.create({ data: { videoProjectId: project.id, sceneId: scene.id, lineageKey: "scene:0:image", type: "scene-image", lifecycle: "SOURCE", provider: "fixture", objectKey: "fixture/0.webp", mimeType: "image/webp", hash: "fixture-hash", sizeBytes: 1, revision: 1, active: true } });

    const registry = new AIProviderRegistry();
    registry.register({ provider: new DeterministicTTSProvider(), enabled: true, priority: 1, models: ["mock-narrator-v1"] });
    registry.register({ provider: new TestImageProvider(), enabled: true, priority: 1, models: ["test-image-v1"] });
    const router = new AIRouter(registry, new CircuitBreaker(), new MemoryQuotaTracker(), new PrismaUsageLedger());
    const queues = new MemoryQueueBroker();
    const storage = new LocalStorageProvider(root, new PrismaUsageLedger());
    const subtitleService = new SubtitleGenerationService(queues);
    const voiceProcessor = new VoiceJobProcessor(router, storage, (data) => subtitleService.start(data.userId, data.videoProjectId));

    await new VoiceGenerationService(queues).start(user.id, project.id);
    const voiceJob = queues.jobs("generation").find((job) => job.name === "generate-voice");
    if (!voiceJob) throw new Error("Voice job was not queued");
    await voiceProcessor.process(voiceJob.data as { videoProjectId: string; revision: number; userId: string });
    const subtitleJob = queues.jobs("generation").find((job) => job.name === "generate-subtitles");
    if (!subtitleJob) throw new Error("Subtitle job was not chained after voice completion");
    const processor = new SubtitleJobProcessor(new ProviderTimestampsOnly(), storage);
    await processor.process(subtitleJob.data as { videoProjectId: string; revision: number; userId: string });

    const first = await db.videoProject.findUniqueOrThrow({ where: { id: project.id }, include: { subtitleTracks: { include: { asset: true, cues: { orderBy: { cueIndex: "asc" } } } } } });
    if (first.status !== "SUBTITLES_READY" || first.subtitleTracks.length !== 1 || first.subtitleTracks[0].cues.some((cue) => cue.text.split(/\s+/u).length > 4 || cue.text.length > 24)) throw new Error("Initial subtitle lifecycle failed");
    const ass = (await storage.getObject(first.subtitleTracks[0].asset.objectKey)).toString("utf8");
    if (!ass.includes("PlayResY: 1920") || !ass.includes("Style: CleanPop") || !ass.includes("{\\c&H0000FFFF&}")) throw new Error("ASS preset or word highlighting is missing");

    await subtitleService.start(user.id, project.id, { force: true });
    const jobs = queues.jobs("generation").filter((job) => job.name === "generate-subtitles");
    await processor.process(jobs.at(-1)!.data as { videoProjectId: string; revision: number; userId: string });
    const final = await db.subtitleTrack.findFirstOrThrow({ where: { videoProjectId: project.id, revision: 1, active: true }, include: { asset: true, cues: true } });
    const assets = await db.asset.findMany({ where: { videoProjectId: project.id, type: "subtitle-ass" }, orderBy: { version: "asc" } });
    const tracks = await db.subtitleTrack.findMany({ where: { videoProjectId: project.id, revision: 1 }, include: { cues: true }, orderBy: { version: "asc" } });
    if (final.version !== 2 || assets.length !== 2 || tracks.length !== 2 || tracks[0].active || !tracks[1].active || !tracks[0].cues.length || assets[0].active || !assets[1].active) throw new Error("Subtitle regeneration did not preserve immutable timing and asset history");

    const ttsBeforeVisualEdit = await db.usageRecord.count({ where: { videoProjectId: project.id, category: "TTS" } });
    const visuals = new VisualGenerationService(queues, storage);
    await visuals.regenerate(user.id, project.id, 0);
    await new VisualJobProcessor(router, storage).process({ videoProjectId: project.id, revision: 2, userId: user.id, sceneIndex: 0 });
    const afterVisualEdit = await db.videoProject.findUniqueOrThrow({ where: { id: project.id } });
    const reusedSubtitles = await db.subtitleTrack.findFirstOrThrow({ where: { videoProjectId: project.id, revision: 2, active: true }, include: { asset: true, cues: true } });
    const ttsAfterVisualEdit = await db.usageRecord.count({ where: { videoProjectId: project.id, category: "TTS" } });
    if (afterVisualEdit.status !== "SUBTITLES_READY" || reusedSubtitles.asset.objectKey !== final.asset.objectKey || reusedSubtitles.cues.length !== final.cues.length || ttsAfterVisualEdit !== ttsBeforeVisualEdit) throw new Error("Image-only edit did not preserve valid voice and subtitle timing");
    console.log(JSON.stringify({ status: afterVisualEdit.status, subtitleVersion: final.version, cueCount: final.cues.length, immutableAssets: assets.length, reusedAfterVisualEdit: true, provider: final.provider }));
  } finally {
    await db.user.delete({ where: { id: user.id } });
    await rm(root, { recursive: true, force: true });
  }
}

main().finally(() => db.$disconnect());
