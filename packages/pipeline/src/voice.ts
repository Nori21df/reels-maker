import { Prisma } from "@faceless/prisma-phase4";
import { AIRouter, type TTSOutput } from "@faceless/ai";
import { getConfig } from "@faceless/config";
import { db } from "@faceless/db";
import type { QueueBroker } from "@faceless/queue";
import { publishVideoEvent } from "@faceless/queue";
import { normalizeNarrationAudio, type NormalizedAudio } from "@faceless/renderer";
import { DomainError, joinSceneNarration, logger, type PipelineEvent } from "@faceless/shared";
import type { StorageProvider } from "@faceless/storage";

export type VoiceJobData = { videoProjectId: string; revision: number; userId: string };
const voiceDependencyKey = "voice-track";
const voiceLineageKey = "narration:voice";

function mapEvent(row: { id: string; videoProjectId: string; stage: string; eventType: string; progress: number; message: string | null; metadata: Prisma.JsonValue | null; createdAt: Date }): PipelineEvent {
  return { id: row.id, videoProjectId: row.videoProjectId, stage: row.stage, type: row.eventType, progress: row.progress, message: row.message ?? undefined, metadata: row.metadata as Record<string, unknown> | undefined, createdAt: row.createdAt };
}

async function publish(event: PipelineEvent) {
  try { await publishVideoEvent(event.videoProjectId, event); }
  catch (error) { logger.warn({ videoProjectId: event.videoProjectId, error: String(error) }, "voice.event.publish_failed"); }
}

export class VoiceGenerationService {
  constructor(private readonly queues: QueueBroker) {}

  async start(userId: string, videoProjectId: string) {
    const project = await db.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } }, include: { series: true } });
    if (!project?.script) throw new DomainError("VIDEO_SCRIPT_REQUIRED", "A complete script is required before narration generation");
    const [scenes, visualCount, existing, dependency] = await Promise.all([
      db.scene.findMany({ where: { videoProjectId, revision: project.revision } }),
      db.asset.count({ where: { videoProjectId, revision: project.revision, type: "scene-image", active: true } }),
      db.voiceTrack.findUnique({ where: { videoProjectId_revision: { videoProjectId, revision: project.revision } } }),
      db.pipelineDependency.findUnique({ where: { videoProjectId_revision_key: { videoProjectId, revision: project.revision, key: voiceDependencyKey } } }),
    ]);
    if (!scenes.length || visualCount !== scenes.length) throw new DomainError("VISUALS_REQUIRED", "Complete every scene visual before generating narration");
    if (existing || dependency && ["PENDING", "RUNNING", "READY"].includes(dependency.state)) return project;
    const transition = await db.$transaction(async (tx) => {
      await tx.pipelineDependency.upsert({ where: { videoProjectId_revision_key: { videoProjectId, revision: project.revision, key: voiceDependencyKey } }, create: { videoProjectId, revision: project.revision, key: voiceDependencyKey, state: "PENDING" }, update: { state: "PENDING", assetId: null } });
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { status: "GENERATING_VOICE", currentStage: "VOICE", progress: 50, errorCode: null, errorMessage: null } });
      const event = mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId, stage: "VOICE", eventType: "voice.started", progress: 50, message: `Narration queued with ${project.series.voiceId}`, metadata: { revision: project.revision, voiceId: project.series.voiceId } } }));
      return { project: updated, event };
    });
    await publish(transition.event);
    await this.queues.enqueue("generation", { id: `voice:${videoProjectId}:${project.revision}`, name: "generate-voice", data: { videoProjectId, revision: project.revision, userId }, attempts: 3 });
    return transition.project;
  }

  async regenerate(userId: string, videoProjectId: string) {
    const prepared = await db.$transaction(async (tx) => {
      const project = await tx.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } }, include: { series: true } });
      if (!project?.script) throw new DomainError("VIDEO_SCRIPT_REQUIRED", "A complete script is required before narration generation");
      const [scenes, visuals] = await Promise.all([
        tx.scene.findMany({ where: { videoProjectId, revision: project.revision }, orderBy: { sceneIndex: "asc" } }),
        tx.asset.findMany({ where: { videoProjectId, revision: project.revision, type: "scene-image", active: true } }),
      ]);
      if (!scenes.length || visuals.length !== scenes.length) throw new DomainError("VISUALS_REQUIRED", "Complete every scene visual before regenerating narration");
      const revision = project.revision + 1;
      const sceneMap = new Map<number, string>();
      for (const scene of scenes) {
        const clone = await tx.scene.create({ data: { videoProjectId, revision, sceneIndex: scene.sceneIndex, narration: scene.narration, narrationOverride: scene.narrationOverride, visualPrompt: scene.visualPrompt, durationMs: scene.durationMs, motion: scene.motion, transition: scene.transition } });
        sceneMap.set(scene.sceneIndex, clone.id);
      }
      const topic = await tx.topicHistory.findUnique({ where: { videoProjectId_revision: { videoProjectId, revision: project.revision } } });
      if (topic) await tx.topicHistory.create({ data: { seriesId: project.seriesId, videoProjectId, revision, title: topic.title, angle: topic.angle, summary: topic.summary } });
      for (const visual of visuals) {
        const sceneIndex = Number(visual.lineageKey?.split(":")[1]);
        const clone = await tx.asset.create({ data: { videoProjectId, sceneId: sceneMap.get(sceneIndex), parentAssetId: visual.id, lineageKey: visual.lineageKey, source: "reused", type: visual.type, lifecycle: visual.lifecycle, provider: visual.provider, objectKey: visual.objectKey, mimeType: visual.mimeType, hash: visual.hash, sizeBytes: visual.sizeBytes, version: visual.version, revision, active: true, metadata: visual.metadata as Prisma.InputJsonValue | undefined } });
        await tx.pipelineDependency.create({ data: { videoProjectId, revision, key: `scene-visual:${sceneIndex}`, state: "READY", assetId: clone.id } });
      }
      await tx.pipelineDependency.create({ data: { videoProjectId, revision, key: voiceDependencyKey, state: "PENDING" } });
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { revision, status: "GENERATING_VOICE", currentStage: "VOICE", progress: 50, errorCode: null, errorMessage: null } });
      const event = mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId, stage: "VOICE", eventType: "voice.regeneration-started", progress: 50, message: `New narration queued with ${project.series.voiceId}`, metadata: { revision, voiceId: project.series.voiceId } } }));
      return { project: updated, revision, event };
    });
    await publish(prepared.event);
    await this.queues.enqueue("generation", { id: `voice:${videoProjectId}:${prepared.revision}`, name: "generate-voice", data: { videoProjectId, revision: prepared.revision, userId }, attempts: 3 });
    return prepared.project;
  }
}

export class VoiceAssetWriter {
  constructor(private readonly storage: StorageProvider) {}

  async persist(input: { videoProjectId: string; revision: number; userId: string; voiceId: string; provider: string; model?: string; audio: NormalizedAudio; wordTimestamps?: TTSOutput["wordTimestamps"] }) {
    const project = await db.videoProject.findUniqueOrThrow({ where: { id: input.videoProjectId }, include: { series: true } });
    if (project.revision !== input.revision || project.series.userId !== input.userId) throw new DomainError("STALE_REVISION", "Voice result belongs to a stale revision");
    const latest = await db.voiceTrack.aggregate({ where: { videoProjectId: input.videoProjectId }, _max: { version: true } });
    const version = (latest._max.version ?? 0) + 1;
    const objectKey = `users/${input.userId}/series/${project.seriesId}/videos/${project.id}/audio/narration/v${version}.wav`;
    const stored = await this.storage.putObject({ key: objectKey, body: input.audio.body, contentType: input.audio.mimeType, userId: input.userId, videoProjectId: project.id });
    const saved = await db.$transaction(async (tx) => {
      const fresh = await tx.videoProject.findUniqueOrThrow({ where: { id: project.id } });
      if (fresh.revision !== input.revision) throw new DomainError("STALE_REVISION", "Voice result belongs to a stale revision");
      const parent = await tx.asset.findFirst({ where: { videoProjectId: project.id, lineageKey: voiceLineageKey, active: true }, orderBy: { version: "desc" } });
      await tx.asset.updateMany({ where: { videoProjectId: project.id, lineageKey: voiceLineageKey, active: true }, data: { active: false } });
      await tx.voiceTrack.updateMany({ where: { videoProjectId: project.id, active: true }, data: { active: false } });
      const asset = await tx.asset.create({ data: { videoProjectId: project.id, parentAssetId: parent?.id, lineageKey: voiceLineageKey, source: "generated", type: "voice-track", lifecycle: "INTERMEDIATE", provider: input.provider, objectKey: stored.key, mimeType: stored.contentType, hash: stored.hash, sizeBytes: stored.size, version, revision: input.revision, active: true, metadata: { durationMs: input.audio.durationMs, sampleRate: input.audio.sampleRate, channels: input.audio.channels, voiceId: input.voiceId, model: input.model } } });
      const track = await tx.voiceTrack.create({ data: { videoProjectId: project.id, assetId: asset.id, provider: input.provider, model: input.model, voiceId: input.voiceId, durationMs: input.audio.durationMs, sampleRate: input.audio.sampleRate, channels: input.audio.channels, revision: input.revision, version, active: true, metadata: { syntheticVoice: true, ...(input.wordTimestamps?.length ? { wordTimestamps: input.wordTimestamps } : {}) } } });
      await tx.pipelineDependency.upsert({ where: { videoProjectId_revision_key: { videoProjectId: project.id, revision: input.revision, key: voiceDependencyKey } }, create: { videoProjectId: project.id, revision: input.revision, key: voiceDependencyKey, state: "READY", assetId: asset.id }, update: { state: "READY", assetId: asset.id } });
      await tx.videoProject.update({ where: { id: project.id }, data: { status: "VOICE_READY", currentStage: "VOICE_READY", progress: 65, errorCode: null, errorMessage: null } });
      const event = mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId: project.id, stage: "VOICE", eventType: "voice.completed", progress: 65, message: `${Math.round(input.audio.durationMs / 1_000)}s narration ready`, metadata: { revision: input.revision, assetId: asset.id, voiceTrackId: track.id, provider: input.provider, version } } }));
      return { track, event };
    });
    await publish(saved.event);
    return saved.track;
  }
}

export class VoiceJobProcessor {
  private readonly writer: VoiceAssetWriter;
  constructor(private readonly router: AIRouter, storage: StorageProvider, private readonly onComplete?: (data: VoiceJobData) => Promise<unknown>) { this.writer = new VoiceAssetWriter(storage); }

  async process(data: VoiceJobData) {
    const project = await db.videoProject.findUnique({ where: { id: data.videoProjectId }, include: { series: true } });
    if (!project || project.series.userId !== data.userId) throw new DomainError("VIDEO_NOT_FOUND", "Video was not found");
    if (project.revision !== data.revision) throw new DomainError("STALE_REVISION", "Voice job belongs to a stale revision");
    const existing = await db.voiceTrack.findUnique({ where: { videoProjectId_revision: { videoProjectId: project.id, revision: data.revision } } });
    if (existing) { await this.onComplete?.(data); return existing; }
    await db.pipelineDependency.updateMany({ where: { videoProjectId: project.id, revision: data.revision, key: voiceDependencyKey }, data: { state: "RUNNING" } });
    let saved;
    try {
      const scenes = await db.scene.findMany({ where: { videoProjectId: project.id, revision: data.revision }, orderBy: { sceneIndex: "asc" } });
      const narration = joinSceneNarration(scenes);
      if (!narration.trim()) throw new DomainError("NARRATION_EMPTY", "Narration cannot be empty");
      const result = await this.router.execute<TTSOutput>({ task: "tts", input: { narration, voiceId: project.series.voiceId, language: project.series.language }, userId: data.userId, seriesId: project.seriesId, videoProjectId: project.id });
      const config = getConfig();
      const audio = await normalizeNarrationAudio(result.output.body, { ffmpegPath: config.FFMPEG_PATH, ffprobePath: config.FFPROBE_PATH });
      saved = await this.writer.persist({ videoProjectId: project.id, revision: data.revision, userId: data.userId, voiceId: project.series.voiceId, provider: result.provider ?? "unknown-tts-provider", model: result.model, audio, wordTimestamps: result.output.wordTimestamps });
    } catch (error) {
      if (!(error instanceof DomainError && error.code === "STALE_REVISION")) await db.$transaction([db.pipelineDependency.updateMany({ where: { videoProjectId: project.id, revision: data.revision, key: voiceDependencyKey }, data: { state: "FAILED" } }), db.videoProject.updateMany({ where: { id: project.id, revision: data.revision }, data: { status: "FAILED", currentStage: "VOICE_FAILED", errorCode: error instanceof DomainError ? error.code : "VOICE_GENERATION_FAILED", errorMessage: error instanceof Error ? error.message : String(error) } })]);
      throw error;
    }
    await this.onComplete?.(data);
    return saved;
  }
}
