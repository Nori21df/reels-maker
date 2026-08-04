import sharp from "sharp";
import { Prisma } from "@faceless/prisma-phase4";
import { AIRouter, IMAGE_PRESETS, buildSceneImagePrompt, buildVisualStylePrefix, type ImageGenerationOutput } from "@faceless/ai";
import { getConfig } from "@faceless/config";
import { db, PrismaUsageLedger } from "@faceless/db";
import type { QueueBroker } from "@faceless/queue";
import { publishVideoEvent } from "@faceless/queue";
import { DomainError, logger, normalizeProviderError, type PipelineEvent } from "@faceless/shared";
import { LocalStorageProvider, S3CompatibleStorageProvider, type StorageProvider } from "@faceless/storage";

export type VisualJobData = { videoProjectId: string; revision: number; userId: string; sceneIndex: number };
type VisualsCompleteHandler = (data: Omit<VisualJobData, "sceneIndex">) => Promise<unknown>;

function visualJobQueueOptions() {
  const config = getConfig();
  return { attempts: config.IMAGE_GENERATION_ATTEMPTS, backoffMs: config.IMAGE_GENERATION_BACKOFF_MS };
}

function mapEvent(row: { id: string; videoProjectId: string; stage: string; eventType: string; progress: number; message: string | null; metadata: Prisma.JsonValue | null; createdAt: Date }): PipelineEvent {
  return { id: row.id, videoProjectId: row.videoProjectId, stage: row.stage, type: row.eventType, progress: row.progress, message: row.message ?? undefined, metadata: row.metadata as Record<string, unknown> | undefined, createdAt: row.createdAt };
}

async function publish(event: PipelineEvent) {
  try { await publishVideoEvent(event.videoProjectId, event); }
  catch (error) { logger.warn({ videoProjectId: event.videoProjectId, error: String(error) }, "visual.event.publish_failed"); }
}

export function createConfiguredStorage(): StorageProvider {
  const config = getConfig();
  if (config.STORAGE_PROVIDER === "local") return new LocalStorageProvider(config.LOCAL_STORAGE_ROOT, new PrismaUsageLedger());
  if (!config.S3_ACCESS_KEY_ID || !config.S3_SECRET_ACCESS_KEY) throw new DomainError("S3_CREDENTIALS_REQUIRED", "S3 storage requires access key credentials");
  return new S3CompatibleStorageProvider(config.S3_BUCKET, { endpoint: config.S3_ENDPOINT, region: config.S3_REGION, accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY, forcePathStyle: config.S3_FORCE_PATH_STYLE }, new PrismaUsageLedger());
}

function dependencyKey(sceneIndex: number) { return `scene-visual:${sceneIndex}`; }
function lineageKey(sceneIndex: number) { return `scene:${sceneIndex}:image`; }
function isReusableVisualAsset(asset: { provider: string; metadata: Prisma.JsonValue | null }, expectedCloudflareModel: string) {
  if (asset.provider === "mock-image") return false;
  if (asset.provider !== "cloudflare-workers-ai") return true;
  const metadata = asset.metadata && typeof asset.metadata === "object" && !Array.isArray(asset.metadata) ? asset.metadata as Record<string, Prisma.JsonValue> : undefined;
  return metadata?.model === expectedCloudflareModel;
}
function sceneIndexFromLineageKey(value: string | null | undefined) {
  const match = /^scene:(\d+):image$/u.exec(value ?? "");
  return match ? Number.parseInt(match[1]!, 10) : undefined;
}
function visualAssetsBySceneIndex<T extends { id: string; lineageKey: string | null }>(assets: T[]) {
  const byIndex = new Map<number, T>();
  for (const asset of assets) {
    const index = sceneIndexFromLineageKey(asset.lineageKey);
    if (index !== undefined && !byIndex.has(index)) byIndex.set(index, asset);
  }
  return byIndex;
}

export class VisualGenerationService {
  constructor(private readonly queues: QueueBroker, private readonly storage: StorageProvider, private readonly onComplete?: VisualsCompleteHandler) {}

  async start(userId: string, videoProjectId: string, options: { reuseUnchanged?: boolean } = {}) {
    const project = await db.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } }, include: { series: true } });
    if (!project?.script) throw new DomainError("VIDEO_SCRIPT_REQUIRED", "A complete script is required before visual generation");
    const scenes = await db.scene.findMany({ where: { videoProjectId, revision: project.revision }, orderBy: { sceneIndex: "asc" } });
    if (!scenes.length) throw new DomainError("SCENES_REQUIRED", "A scene plan is required before visual generation");
    const prefix = buildVisualStylePrefix(project.series);
    const expectedCloudflareModel = getConfig().CLOUDFLARE_IMAGE_MODEL;
    const existing = (await db.asset.findMany({ where: { videoProjectId, revision: project.revision, type: "scene-image", active: true } })).filter((asset) => isReusableVisualAsset(asset, expectedCloudflareModel));
    const readyAssetByIndex = visualAssetsBySceneIndex(existing);
    if (["VISUALS_READY", "GENERATING_VOICE", "VOICE_READY", "GENERATING_SUBTITLES", "SUBTITLES_READY"].includes(project.status) && scenes.every((scene) => readyAssetByIndex.has(scene.sceneIndex))) {
      await db.$transaction(async (tx) => {
        for (const scene of scenes) {
          const asset = readyAssetByIndex.get(scene.sceneIndex)!;
          await tx.pipelineDependency.upsert({ where: { videoProjectId_revision_key: { videoProjectId, revision: project.revision, key: dependencyKey(scene.sceneIndex) } }, create: { videoProjectId, revision: project.revision, key: dependencyKey(scene.sceneIndex), state: "READY", assetId: asset.id }, update: { state: "READY", assetId: asset.id } });
        }
      });
      await this.onComplete?.({ videoProjectId, revision: project.revision, userId });
      return project;
    }
    const reusedIndexes = new Set<number>();

    if (options.reuseUnchanged && project.revision > 1) {
      const [priorScenes, priorAssets] = await Promise.all([
        db.scene.findMany({ where: { videoProjectId, revision: project.revision - 1 } }),
        db.asset.findMany({ where: { videoProjectId, revision: project.revision - 1, type: "scene-image", active: true } }),
      ]);
      const reusablePriorAssets = priorAssets.filter((asset) => isReusableVisualAsset(asset, expectedCloudflareModel));
      const priorSceneByIndex = new Map(priorScenes.map((scene) => [scene.sceneIndex, scene]));
      const priorAssetByLineage = new Map(reusablePriorAssets.map((asset) => [asset.lineageKey, asset]));
      await db.$transaction(async (tx) => {
        for (const scene of scenes) {
          const priorScene = priorSceneByIndex.get(scene.sceneIndex);
          const priorAsset = priorAssetByLineage.get(lineageKey(scene.sceneIndex));
          if (!priorScene || !priorAsset || priorScene.visualPrompt !== scene.visualPrompt || readyAssetByIndex.has(scene.sceneIndex)) continue;
          const cloned = await tx.asset.create({ data: { videoProjectId, sceneId: scene.id, parentAssetId: priorAsset.id, lineageKey: priorAsset.lineageKey, source: "reused", type: priorAsset.type, lifecycle: priorAsset.lifecycle, provider: priorAsset.provider, objectKey: priorAsset.objectKey, mimeType: priorAsset.mimeType, hash: priorAsset.hash, sizeBytes: priorAsset.sizeBytes, version: priorAsset.version, revision: project.revision, active: true, metadata: priorAsset.metadata as Prisma.InputJsonValue | undefined } });
          readyAssetByIndex.set(scene.sceneIndex, cloned);
          reusedIndexes.add(scene.sceneIndex);
        }
      });
    }

    const transition = await db.$transaction(async (tx) => {
      for (const scene of scenes) {
        const asset = readyAssetByIndex.get(scene.sceneIndex);
        await tx.pipelineDependency.upsert({ where: { videoProjectId_revision_key: { videoProjectId, revision: project.revision, key: dependencyKey(scene.sceneIndex) } }, create: { videoProjectId, revision: project.revision, key: dependencyKey(scene.sceneIndex), state: asset ? "READY" : "PENDING", assetId: asset?.id }, update: { state: asset ? "READY" : "PENDING", assetId: asset?.id ?? null } });
      }
      const readyCount = scenes.filter((scene) => readyAssetByIndex.has(scene.sceneIndex)).length;
      const complete = readyCount === scenes.length;
      const voice = await tx.pipelineDependency.findUnique({ where: { videoProjectId_revision_key: { videoProjectId, revision: project.revision, key: "voice-track" } } });
      const voiceReady = voice?.state === "READY";
      const subtitles = await tx.pipelineDependency.findUnique({ where: { videoProjectId_revision_key: { videoProjectId, revision: project.revision, key: "subtitles" } } });
      const subtitlesReady = subtitles?.state === "READY";
      const readyStatus = subtitlesReady ? "SUBTITLES_READY" : voiceReady ? "VOICE_READY" : "VISUALS_READY";
      const readyProgress = subtitlesReady ? 75 : voiceReady ? 65 : 50;
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { visualStylePrefix: prefix, status: complete ? readyStatus : "GENERATING_VISUALS", currentStage: complete ? readyStatus : "VISUALS", progress: complete ? readyProgress : 35, errorCode: null, errorMessage: null } });
      const event = await tx.pipelineEvent.create({ data: { videoProjectId, stage: "VISUALS", eventType: complete ? "visuals.completed" : "visuals.started", progress: updated.progress, message: complete ? `${scenes.length} visuals ready` : `${scenes.length - readyCount} visual jobs queued`, metadata: { revision: project.revision, sceneCount: scenes.length, reused: reusedIndexes.size } } });
      return { project: updated, event: mapEvent(event), complete };
    });
    await publish(transition.event);
    if (transition.complete) await this.onComplete?.({ videoProjectId, revision: project.revision, userId });
    for (const scene of scenes) if (!readyAssetByIndex.has(scene.sceneIndex)) await this.queues.enqueue("generation", { id: `visual:${videoProjectId}:${project.revision}:${scene.sceneIndex}`, name: "generate-visual", data: { videoProjectId, revision: project.revision, userId, sceneIndex: scene.sceneIndex }, ...visualJobQueueOptions() });
    return transition.project;
  }

  async regenerate(userId: string, videoProjectId: string, sceneIndex: number) {
    const prepared = await this.prepareReplacementRevision(userId, videoProjectId, sceneIndex, "visual.regeneration-started");
    await publish(prepared.event);
    for (const pendingIndex of prepared.pendingSceneIndexes) await this.queues.enqueue("generation", { id: `visual:${videoProjectId}:${prepared.revision}:${pendingIndex}`, name: "generate-visual", data: { videoProjectId, revision: prepared.revision, userId, sceneIndex: pendingIndex }, ...visualJobQueueOptions() });
    return prepared.project;
  }

  async upload(userId: string, videoProjectId: string, sceneIndex: number, body: Buffer, mimeType: string) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) throw new DomainError("UNSUPPORTED_IMAGE_TYPE", "Upload a JPEG, PNG, or WebP image");
    if (body.byteLength > 10 * 1024 * 1024) throw new DomainError("IMAGE_TOO_LARGE", "Image must be 10 MB or smaller");
    let normalized: Buffer;
    try { normalized = await sharp(body).rotate().resize(1080, 1920, { fit: "cover", position: "attention" }).webp({ quality: 88 }).toBuffer(); }
    catch { throw new DomainError("INVALID_IMAGE", "The uploaded file is not a valid image"); }
    const prepared = await this.prepareReplacementRevision(userId, videoProjectId, sceneIndex, "visual.upload-started");
    await publish(prepared.event);
    const processor = new VisualAssetWriter(this.storage);
    const asset = await processor.persist({ videoProjectId, revision: prepared.revision, userId, sceneIndex, output: { body: normalized, mimeType: "image/webp", width: 1080, height: 1920 }, provider: "manual-upload", source: "upload" });
    for (const pendingIndex of prepared.pendingSceneIndexes) if (pendingIndex !== sceneIndex) await this.queues.enqueue("generation", { id: `visual:${videoProjectId}:${prepared.revision}:${pendingIndex}`, name: "generate-visual", data: { videoProjectId, revision: prepared.revision, userId, sceneIndex: pendingIndex }, ...visualJobQueueOptions() });
    return asset;
  }

  async remove(userId: string, videoProjectId: string, sceneIndex: number) {
    const current = await db.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } }, select: { revision: true } });
    if (!current) throw new DomainError("VIDEO_NOT_FOUND", "Video was not found");
    const exists = await db.asset.count({ where: { videoProjectId, revision: current.revision, lineageKey: lineageKey(sceneIndex), type: "scene-image", active: true } });
    if (!exists) throw new DomainError("VISUAL_NOT_FOUND", "This scene has no current image to remove");
    const prepared = await this.prepareReplacementRevision(userId, videoProjectId, sceneIndex, "visual.removal-started");
    const result = await db.$transaction(async (tx) => {
      const project = await tx.videoProject.update({ where: { id: videoProjectId }, data: { status: "SCRIPT_READY", currentStage: "VISUAL_REQUIRED", progress: 35, errorCode: null, errorMessage: null } });
      const event = mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId, stage: "VISUALS", eventType: "visual.removed", progress: 35, message: `Scene ${sceneIndex + 1} image removed from the current revision`, metadata: { revision: prepared.revision, sceneIndex } } }));
      return { project, event };
    });
    await publish(result.event);
    return result.project;
  }

  private async prepareReplacementRevision(userId: string, videoProjectId: string, targetIndex: number, eventType: string) {
    return db.$transaction(async (tx) => {
      const project = await tx.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } } });
      if (!project) throw new DomainError("VIDEO_NOT_FOUND", "Video was not found");
      const scenes = await tx.scene.findMany({ where: { videoProjectId, revision: project.revision }, orderBy: { sceneIndex: "asc" } });
      if (!scenes.some((scene) => scene.sceneIndex === targetIndex)) throw new DomainError("SCENE_NOT_FOUND", "Scene was not found");
      const assets = await tx.asset.findMany({ where: { videoProjectId, revision: project.revision, type: "scene-image", active: true } });
      const expectedCloudflareModel = getConfig().CLOUDFLARE_IMAGE_MODEL;
      const voiceTrack = await tx.voiceTrack.findUnique({ where: { videoProjectId_revision: { videoProjectId, revision: project.revision } }, include: { asset: true } });
      const subtitleTrack = await tx.subtitleTrack.findFirst({ where: { videoProjectId, revision: project.revision, active: true }, include: { asset: true, cues: { orderBy: { cueIndex: "asc" } } } });
      const revision = project.revision + 1;
      const sceneMap = new Map<number, string>();
      const clonedAssetIds = new Map<number, string>();
      for (const scene of scenes) {
        const created = await tx.scene.create({ data: { videoProjectId, revision, sceneIndex: scene.sceneIndex, narration: scene.narration, narrationOverride: scene.narrationOverride, visualPrompt: scene.visualPrompt, durationMs: scene.durationMs, motion: scene.motion, transition: scene.transition } });
        sceneMap.set(scene.sceneIndex, created.id);
      }
      const topic = await tx.topicHistory.findUnique({ where: { videoProjectId_revision: { videoProjectId, revision: project.revision } } });
      if (topic) await tx.topicHistory.create({ data: { seriesId: project.seriesId, videoProjectId, revision, title: topic.title, angle: topic.angle, summary: topic.summary } });
      for (const asset of assets) {
        const index = sceneIndexFromLineageKey(asset.lineageKey);
        if (index === undefined || index === targetIndex || !isReusableVisualAsset(asset, expectedCloudflareModel)) continue;
        const cloned = await tx.asset.create({ data: { videoProjectId, sceneId: sceneMap.get(index), parentAssetId: asset.id, lineageKey: asset.lineageKey, source: "reused", type: asset.type, lifecycle: asset.lifecycle, provider: asset.provider, objectKey: asset.objectKey, mimeType: asset.mimeType, hash: asset.hash, sizeBytes: asset.sizeBytes, version: asset.version, revision, active: true, metadata: asset.metadata as Prisma.InputJsonValue | undefined } });
        clonedAssetIds.set(index, cloned.id);
      }
      const pendingSceneIndexes: number[] = [];
      for (const scene of scenes) {
        const clonedAssetId = clonedAssetIds.get(scene.sceneIndex);
        const ready = scene.sceneIndex !== targetIndex && Boolean(clonedAssetId);
        if (!ready) pendingSceneIndexes.push(scene.sceneIndex);
        await tx.pipelineDependency.create({ data: { videoProjectId, revision, key: dependencyKey(scene.sceneIndex), state: ready ? "READY" : "PENDING", assetId: ready ? clonedAssetId : undefined } });
      }
      if (voiceTrack) {
        const voiceAsset = await tx.asset.create({ data: { videoProjectId, parentAssetId: voiceTrack.asset.id, lineageKey: voiceTrack.asset.lineageKey, source: "reused", type: voiceTrack.asset.type, lifecycle: voiceTrack.asset.lifecycle, provider: voiceTrack.asset.provider, objectKey: voiceTrack.asset.objectKey, mimeType: voiceTrack.asset.mimeType, hash: voiceTrack.asset.hash, sizeBytes: voiceTrack.asset.sizeBytes, version: voiceTrack.asset.version, revision, active: true, metadata: voiceTrack.asset.metadata as Prisma.InputJsonValue | undefined } });
        await tx.voiceTrack.create({ data: { videoProjectId, assetId: voiceAsset.id, provider: voiceTrack.provider, model: voiceTrack.model, voiceId: voiceTrack.voiceId, durationMs: voiceTrack.durationMs, sampleRate: voiceTrack.sampleRate, channels: voiceTrack.channels, revision, version: voiceTrack.version, active: true, metadata: voiceTrack.metadata as Prisma.InputJsonValue | undefined } });
        await tx.pipelineDependency.create({ data: { videoProjectId, revision, key: "voice-track", state: "READY", assetId: voiceAsset.id } });
      }
      if (subtitleTrack) {
        const subtitleAsset = await tx.asset.create({ data: { videoProjectId, parentAssetId: subtitleTrack.asset.id, lineageKey: subtitleTrack.asset.lineageKey, source: "reused", type: subtitleTrack.asset.type, lifecycle: subtitleTrack.asset.lifecycle, provider: subtitleTrack.asset.provider, objectKey: subtitleTrack.asset.objectKey, mimeType: subtitleTrack.asset.mimeType, hash: subtitleTrack.asset.hash, sizeBytes: subtitleTrack.asset.sizeBytes, version: subtitleTrack.asset.version, revision, active: true, metadata: subtitleTrack.asset.metadata as Prisma.InputJsonValue | undefined } });
        await tx.subtitleTrack.create({ data: { videoProjectId, assetId: subtitleAsset.id, provider: subtitleTrack.provider, model: subtitleTrack.model, format: subtitleTrack.format, preset: subtitleTrack.preset, durationMs: subtitleTrack.durationMs, revision, version: subtitleTrack.version, active: true, metadata: subtitleTrack.metadata as Prisma.InputJsonValue | undefined, cues: { create: subtitleTrack.cues.map((cue) => ({ videoProjectId, revision, cueIndex: cue.cueIndex, startMs: cue.startMs, endMs: cue.endMs, text: cue.text, wordData: cue.wordData as Prisma.InputJsonValue | undefined })) } } });
        await tx.pipelineDependency.create({ data: { videoProjectId, revision, key: "subtitles", state: "READY", assetId: subtitleAsset.id } });
      }
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { revision, status: "GENERATING_VISUALS", currentStage: `VISUAL_${targetIndex + 1}`, progress: 35, errorCode: null, errorMessage: null } });
      const event = mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId, stage: "VISUALS", eventType, progress: 35, metadata: { revision, sceneIndex: targetIndex } } }));
      return { project: updated, revision, event, pendingSceneIndexes };
    });
  }
}

export class VisualAssetWriter {
  constructor(private readonly storage: StorageProvider) {}

  async persist(input: { videoProjectId: string; revision: number; userId: string; sceneIndex: number; output: ImageGenerationOutput; provider: string; source: string; model?: string }) {
    const project = await db.videoProject.findUniqueOrThrow({ where: { id: input.videoProjectId }, include: { series: true } });
    if (project.revision !== input.revision || project.series.userId !== input.userId) throw new DomainError("STALE_REVISION", "Visual result belongs to a stale revision");
    const scene = await db.scene.findUniqueOrThrow({ where: { videoProjectId_revision_sceneIndex: { videoProjectId: input.videoProjectId, revision: input.revision, sceneIndex: input.sceneIndex } } });
    const lineage = lineageKey(input.sceneIndex);
    const aggregate = await db.asset.aggregate({ where: { videoProjectId: input.videoProjectId, lineageKey: lineage }, _max: { version: true } });
    const version = (aggregate._max.version ?? 0) + 1;
    const objectKey = `users/${input.userId}/series/${project.seriesId}/videos/${input.videoProjectId}/scenes/${String(input.sceneIndex + 1).padStart(3, "0")}/image/v${version}.webp`;
    const stored = await this.storage.putObject({ key: objectKey, body: input.output.body, contentType: input.output.mimeType, userId: input.userId, videoProjectId: input.videoProjectId });
    const result = await db.$transaction(async (tx) => {
      const fresh = await tx.videoProject.findUniqueOrThrow({ where: { id: input.videoProjectId } });
      if (fresh.revision !== input.revision) throw new DomainError("STALE_REVISION", "Visual result belongs to a stale revision");
      const parent = await tx.asset.findFirst({ where: { videoProjectId: input.videoProjectId, lineageKey: lineage, active: true }, orderBy: { version: "desc" } });
      await tx.asset.updateMany({ where: { videoProjectId: input.videoProjectId, lineageKey: lineage, active: true }, data: { active: false } });
      const asset = await tx.asset.create({ data: { videoProjectId: input.videoProjectId, sceneId: scene.id, parentAssetId: parent?.id, lineageKey: lineage, source: input.source, type: "scene-image", lifecycle: "SOURCE", provider: input.provider, objectKey: stored.key, mimeType: stored.contentType, hash: stored.hash, sizeBytes: stored.size, version, revision: input.revision, active: true, metadata: { width: input.output.width, height: input.output.height, sceneIndex: input.sceneIndex, prompt: input.output.revisedPrompt ?? scene.visualPrompt, model: input.model } } });
      await tx.pipelineDependency.upsert({ where: { videoProjectId_revision_key: { videoProjectId: input.videoProjectId, revision: input.revision, key: dependencyKey(input.sceneIndex) } }, create: { videoProjectId: input.videoProjectId, revision: input.revision, key: dependencyKey(input.sceneIndex), state: "READY", assetId: asset.id }, update: { state: "READY", assetId: asset.id } });
      const dependencies = await tx.pipelineDependency.findMany({ where: { videoProjectId: input.videoProjectId, revision: input.revision, key: { startsWith: "scene-visual:" } } });
      const ready = dependencies.filter((item) => item.state === "READY").length;
      const complete = dependencies.length > 0 && ready === dependencies.length;
      const voice = await tx.pipelineDependency.findUnique({ where: { videoProjectId_revision_key: { videoProjectId: input.videoProjectId, revision: input.revision, key: "voice-track" } } });
      const voiceReady = voice?.state === "READY";
      const subtitles = await tx.pipelineDependency.findUnique({ where: { videoProjectId_revision_key: { videoProjectId: input.videoProjectId, revision: input.revision, key: "subtitles" } } });
      const subtitlesReady = subtitles?.state === "READY";
      const readyStatus = subtitlesReady ? "SUBTITLES_READY" : voiceReady ? "VOICE_READY" : "VISUALS_READY";
      const progress = complete ? (subtitlesReady ? 75 : voiceReady ? 65 : 50) : 35 + Math.round(15 * ready / Math.max(1, dependencies.length));
      await tx.videoProject.update({ where: { id: input.videoProjectId }, data: { status: complete ? readyStatus : "GENERATING_VISUALS", currentStage: complete ? readyStatus : "VISUALS", progress } });
      const event = mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId: input.videoProjectId, stage: "VISUALS", eventType: complete ? "visuals.completed" : "visual.completed", progress, message: complete ? `${ready} visuals ready` : `Scene ${input.sceneIndex + 1} visual ready`, metadata: { revision: input.revision, sceneIndex: input.sceneIndex, assetId: asset.id, version } } }));
      return { asset, event };
    });
    await publish(result.event);
    return result.asset;
  }
}

export class VisualJobProcessor {
  private readonly writer: VisualAssetWriter;
  constructor(private readonly router: AIRouter, storage: StorageProvider, private readonly onComplete?: VisualsCompleteHandler) { this.writer = new VisualAssetWriter(storage); }

  private async chainIfComplete(data: VisualJobData) {
    if (!this.onComplete) return;
    const dependencies = await db.pipelineDependency.findMany({ where: { videoProjectId: data.videoProjectId, revision: data.revision, key: { startsWith: "scene-visual:" } }, select: { state: true } });
    if (dependencies.length > 0 && dependencies.every((item) => item.state === "READY")) await this.onComplete({ videoProjectId: data.videoProjectId, revision: data.revision, userId: data.userId });
  }

  async process(data: VisualJobData) {
    const project = await db.videoProject.findUnique({ where: { id: data.videoProjectId }, include: { series: true } });
    if (!project || project.series.userId !== data.userId) throw new DomainError("VIDEO_NOT_FOUND", "Video was not found");
    if (project.revision !== data.revision) throw new DomainError("STALE_REVISION", "Visual job belongs to a stale revision");
    const scene = await db.scene.findUniqueOrThrow({ where: { videoProjectId_revision_sceneIndex: { videoProjectId: data.videoProjectId, revision: data.revision, sceneIndex: data.sceneIndex } } });
    const existing = await db.asset.findFirst({ where: { videoProjectId: data.videoProjectId, revision: data.revision, sceneId: scene.id, lineageKey: lineageKey(data.sceneIndex), active: true } });
    if (existing && isReusableVisualAsset(existing, getConfig().CLOUDFLARE_IMAGE_MODEL)) {
      await db.pipelineDependency.upsert({ where: { videoProjectId_revision_key: { videoProjectId: data.videoProjectId, revision: data.revision, key: dependencyKey(data.sceneIndex) } }, create: { videoProjectId: data.videoProjectId, revision: data.revision, key: dependencyKey(data.sceneIndex), state: "READY", assetId: existing.id }, update: { state: "READY", assetId: existing.id } });
      await this.chainIfComplete(data);
      return existing;
    }
    await db.pipelineDependency.updateMany({ where: { videoProjectId: data.videoProjectId, revision: data.revision, key: dependencyKey(data.sceneIndex) }, data: { state: "RUNNING" } });
    const prefix = project.visualStylePrefix ?? buildVisualStylePrefix(project.series);
    const prompt = buildSceneImagePrompt(prefix, scene.visualPrompt, data.sceneIndex);
    try {
      const imageSize = getConfig().AI_IMAGE_PROVIDER === "nvidia-nim" ? IMAGE_PRESETS.reel : { width: 1080, height: 1920 };
      const result = await this.router.execute<ImageGenerationOutput>({ task: "image-generation", input: { prompt, ...imageSize, sceneIndex: data.sceneIndex }, userId: data.userId, seriesId: project.seriesId, videoProjectId: project.id });
      const asset = await this.writer.persist({ videoProjectId: project.id, revision: data.revision, userId: data.userId, sceneIndex: data.sceneIndex, output: result.output, provider: result.provider ?? "unknown-image-provider", source: "generated", model: result.model });
      await this.chainIfComplete(data);
      return asset;
    } catch (error) {
      const normalized = normalizeProviderError(error);
      const details = error instanceof DomainError ? error.details ?? {} : {};
      const provider = typeof details.provider === "string" ? details.provider : normalized.provider;
      const attempt = typeof details.attempt === "number" ? details.attempt : undefined;
      const status = typeof details.status === "number" ? details.status : normalized.status;
      logger.warn({
        ...(provider ? { provider } : {}),
        sceneId: data.sceneIndex,
        ...(attempt !== undefined ? { attempt } : {}),
        ...(status !== undefined ? { status } : {}),
        code: typeof details.code === "string" ? details.code : normalized.code,
        message: normalized.message,
        retryable: normalized.retryable,
        ...(typeof details.providersSkipped !== "undefined" ? { providersSkipped: details.providersSkipped } : {}),
      }, "image.provider.failed");
      if (!(error instanceof DomainError && error.code === "STALE_REVISION")) await db.$transaction([db.pipelineDependency.updateMany({ where: { videoProjectId: data.videoProjectId, revision: data.revision, key: dependencyKey(data.sceneIndex) }, data: { state: "FAILED" } }), db.videoProject.updateMany({ where: { id: data.videoProjectId, revision: data.revision }, data: { status: "FAILED", errorCode: error instanceof DomainError ? error.code : "IMAGE_GENERATION_FAILED", errorMessage: normalized.message } })]);
      throw error;
    }
  }
}
