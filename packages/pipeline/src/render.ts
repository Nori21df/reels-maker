import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Prisma } from "@faceless/prisma-phase4";
import { getConfig } from "@faceless/config";
import { db, PrismaUsageLedger } from "@faceless/db";
import type { QueueBroker } from "@faceless/queue";
import { publishVideoEvent, queueNames } from "@faceless/queue";
import { composeVerticalVideo, createManifest, PHASE6_RENDERER_VERSION, renderSceneIntermediate, sceneRenderHash, validateRenderedVideo, type RenderManifestData } from "@faceless/renderer";
import { ALLOWED_MOTIONS, ALLOWED_TRANSITIONS, DomainError, logger, type PipelineEvent } from "@faceless/shared";
import type { StorageProvider } from "@faceless/storage";
import { PrismaDeadLetterService, PrismaRenderCoordinator } from "./prisma";

export type RenderJobData = { renderManifestId: string };

function mappedEvent(row: { id: string; videoProjectId: string; stage: string; eventType: string; progress: number; message: string | null; metadata: Prisma.JsonValue | null; createdAt: Date }): PipelineEvent {
  return { id: row.id, videoProjectId: row.videoProjectId, stage: row.stage, type: row.eventType, progress: row.progress, message: row.message ?? undefined, metadata: row.metadata as Record<string, unknown> | undefined, createdAt: row.createdAt };
}

async function publish(event: PipelineEvent) {
  try { await publishVideoEvent(event.videoProjectId, event); }
  catch (error) { logger.warn({ videoProjectId: event.videoProjectId, error: String(error) }, "render.event.publish_failed"); }
}

function distributeDurations(durationMs: number, original: number[]) {
  const total = original.reduce((sum, value) => sum + value, 0);
  if (total <= 0 || durationMs <= 0) throw new DomainError("INVALID_TIMELINE", "Voice and scene durations must be positive");
  let assigned = 0;
  return original.map((value, index) => {
    if (index === original.length - 1) return durationMs - assigned;
    const scaled = Math.max(250, Math.round(durationMs * value / total));
    assigned += scaled;
    return scaled;
  });
}

export class VideoRenderService {
  constructor(private readonly coordinator: PrismaRenderCoordinator) {}

  async start(userId: string, videoProjectId: string, force = false) {
    const project = await db.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } }, include: { series: true } });
    if (!project) throw new DomainError("VIDEO_NOT_FOUND", "Video project was not found");
    if (project.status === "RENDER_QUEUED" || project.status === "RENDERING") return project;
    if (!force && project.status === "READY" && project.lastRenderedRevision === project.revision && project.finalAssetId) return project;
    const [scenes, images, voice, subtitles, music] = await Promise.all([
      db.scene.findMany({ where: { videoProjectId, revision: project.revision }, orderBy: { sceneIndex: "asc" } }),
      db.asset.findMany({ where: { videoProjectId, revision: project.revision, type: "scene-image", active: true }, orderBy: { version: "desc" } }),
      db.voiceTrack.findUnique({ where: { videoProjectId_revision: { videoProjectId, revision: project.revision } }, include: { asset: true } }),
      db.subtitleTrack.findFirst({ where: { videoProjectId, revision: project.revision, active: true }, include: { asset: true }, orderBy: { version: "desc" } }),
      db.asset.findFirst({ where: { videoProjectId, revision: project.revision, type: "background-music", active: true }, orderBy: { version: "desc" } }),
    ]);
    if (!scenes.length || !voice?.asset.active || !subtitles?.asset.active) throw new DomainError("RENDER_DEPENDENCIES_NOT_READY", "Scenes, narration, and subtitles must be ready before render");
    const imageByScene = new Map<string | null, typeof images[number]>();
    for (const image of images) if (!imageByScene.has(image.sceneId)) imageByScene.set(image.sceneId, image);
    if (scenes.some((scene) => !imageByScene.has(scene.id))) throw new DomainError("RENDER_DEPENDENCIES_NOT_READY", "Every scene needs an active visual");
    const durations = distributeDurations(voice.durationMs, scenes.map((scene) => scene.durationMs));
    const motions = ALLOWED_MOTIONS;
    const transitions = ALLOWED_TRANSITIONS;
    const manifest: RenderManifestData = {
      videoProjectId,
      revision: project.revision,
      voiceAssetId: voice.assetId,
      subtitleAssetId: subtitles.assetId,
      musicAssetId: music?.id,
      scenes: scenes.map((scene, index) => ({ sceneId: scene.id, imageAssetId: imageByScene.get(scene.id)!.id, durationMs: durations[index], crop: "center-cover", motion: scene.motion ?? motions[index % motions.length], transition: scene.transition ?? transitions[index % transitions.length] })),
      renderSettings: { width: 1080, height: 1920, fps: 30, crf: 22, preset: "fast" },
    };
    const enqueued = await this.coordinator.enqueueIfReady(manifest, force);
    if (!enqueued && (force || project.status !== "READY")) throw new DomainError("RENDER_BARRIER_NOT_READY", "Required dependency records are not ready");
    return db.videoProject.findUniqueOrThrow({ where: { id: videoProjectId } });
  }
}

export class PrismaFfmpegRenderWorker {
  private readonly usage = new PrismaUsageLedger();
  private readonly config = getConfig();
  constructor(private readonly storage: StorageProvider) {}

  private async progress(videoProjectId: string, jobId: string, value: number, type: string, message: string, metadata?: Record<string, unknown>) {
    const event = await db.$transaction(async (tx) => {
      await tx.renderJob.update({ where: { id: jobId }, data: { progress: value } });
      await tx.videoProject.update({ where: { id: videoProjectId }, data: { status: "RENDERING", currentStage: "RENDERING", progress: value } });
      return mappedEvent(await tx.pipelineEvent.create({ data: { videoProjectId, stage: "RENDER", eventType: type, progress: value, message, metadata: metadata as Prisma.InputJsonValue | undefined } }));
    });
    await publish(event);
  }

  async process(data: RenderJobData) {
    const wallStarted = performance.now();
    const cpuStarted = process.cpuUsage();
    const manifestRow = await db.renderManifest.findUniqueOrThrow({ where: { id: data.renderManifestId }, include: { videoProject: { include: { series: true } } } });
    const manifest = manifestRow.manifest as unknown as RenderManifestData;
    const immutable = createManifest(manifest, manifestRow.rendererVersion);
    if (manifestRow.rendererVersion !== PHASE6_RENDERER_VERSION || immutable.manifestHash !== manifestRow.manifestHash || manifest.revision !== manifestRow.videoProject.revision) throw new DomainError("INVALID_RENDER_MANIFEST", "Render manifest identity or revision is invalid");
    const job = await db.renderJob.findFirstOrThrow({ where: { renderManifestId: manifestRow.id } });
    await db.renderJob.update({ where: { id: job.id }, data: { status: "RUNNING", attempts: { increment: 1 }, startedAt: new Date(), errorCode: null, errorMessage: null } });
    await this.progress(manifest.videoProjectId, job.id, 78, "render.started", "FFmpeg render started", { rendererVersion: PHASE6_RENDERER_VERSION });

    const assetIds = [...new Set([manifest.voiceAssetId, manifest.subtitleAssetId, ...manifest.scenes.map((scene) => scene.imageAssetId), ...(manifest.musicAssetId ? [manifest.musicAssetId] : [])])];
    const assets = await db.asset.findMany({ where: { id: { in: assetIds }, videoProjectId: manifest.videoProjectId, active: true } });
    if (assets.length !== assetIds.length) throw new DomainError("MISSING_ASSET", "A required manifest asset is missing");
    const assetById = new Map(assets.map((asset) => [asset.id, asset]));
    const root = await mkdtemp(path.join(os.tmpdir(), "faceless-render-"));
    const scenePaths: string[] = [];
    let cacheHits = 0;
    try {
      const voicePath = path.join(root, "voice.wav");
      const subtitlePath = path.join(root, "subtitles.ass");
      await Promise.all([writeFile(voicePath, await this.storage.getObject(assetById.get(manifest.voiceAssetId)!.objectKey)), writeFile(subtitlePath, await this.storage.getObject(assetById.get(manifest.subtitleAssetId)!.objectKey))]);
      let musicPath: string | undefined;
      if (manifest.musicAssetId) { musicPath = path.join(root, "music.bin"); await writeFile(musicPath, await this.storage.getObject(assetById.get(manifest.musicAssetId)!.objectKey)); }

      for (let index = 0; index < manifest.scenes.length; index += 1) {
        const scene = manifest.scenes[index];
        const image = assetById.get(scene.imageAssetId)!;
        const hash = sceneRenderHash({ ...scene, imageAssetHash: image.hash }, manifest.renderSettings, PHASE6_RENDERER_VERSION);
        const cacheLineage = `scene-render:${hash}`;
        const scenePath = path.join(root, `scene-${String(index).padStart(3, "0")}.mp4`);
        const cached = await db.asset.findFirst({ where: { videoProjectId: manifest.videoProjectId, type: "scene-render-cache", lifecycle: "CACHE", lineageKey: cacheLineage, active: true }, orderBy: { createdAt: "desc" } });
        if (cached && await this.storage.objectExists(cached.objectKey)) {
          await writeFile(scenePath, await this.storage.getObject(cached.objectKey));
          cacheHits += 1;
        } else {
          const imagePath = path.join(root, `image-${String(index).padStart(3, "0")}${image.mimeType === "image/png" ? ".png" : image.mimeType === "image/jpeg" ? ".jpg" : ".webp"}`);
          await writeFile(imagePath, await this.storage.getObject(image.objectKey));
          await renderSceneIntermediate({ imagePath, outputPath: scenePath, durationMs: scene.durationMs, width: manifest.renderSettings.width, height: manifest.renderSettings.height, fps: manifest.renderSettings.fps, motion: scene.motion, crf: manifest.renderSettings.crf, preset: manifest.renderSettings.preset }, { ffmpegPath: this.config.FFMPEG_PATH, timeoutMs: 15 * 60_000 });
          const body = await readFile(scenePath);
          const objectKey = `users/${manifestRow.videoProject.series.userId}/series/${manifestRow.videoProject.seriesId}/videos/${manifest.videoProjectId}/render-cache/${hash}.mp4`;
          const stored = await this.storage.putObject({ key: objectKey, body, contentType: "video/mp4", userId: manifestRow.videoProject.series.userId, videoProjectId: manifest.videoProjectId });
          await db.asset.create({ data: { videoProjectId: manifest.videoProjectId, sceneId: scene.sceneId, parentAssetId: image.id, lineageKey: cacheLineage, source: "render-cache", type: "scene-render-cache", lifecycle: "CACHE", provider: "ffmpeg", objectKey: stored.key, mimeType: "video/mp4", hash: stored.hash, sizeBytes: BigInt(stored.size), revision: manifest.revision, metadata: { rendererVersion: PHASE6_RENDERER_VERSION, durationMs: scene.durationMs, motion: scene.motion, transition: scene.transition } } });
        }
        scenePaths.push(scenePath);
        await this.progress(manifest.videoProjectId, job.id, Math.min(88, 79 + Math.round((index + 1) / manifest.scenes.length * 9)), cached ? "render.scene-cache-hit" : "render.scene-completed", cached ? `Scene ${index + 1} reused from cache` : `Scene ${index + 1} rendered`, { sceneId: scene.sceneId, cacheHash: hash });
      }

      const outputPath = path.join(root, "final.mp4");
      await this.progress(manifest.videoProjectId, job.id, 90, "render.composing", "Mixing narration, subtitles, transitions, and music");
      await composeVerticalVideo({ scenePaths, sceneDurationsMs: manifest.scenes.map((scene) => scene.durationMs), transitions: manifest.scenes.map((scene) => scene.transition), voicePath, subtitlePath, musicPath, outputPath, ...manifest.renderSettings }, { ffmpegPath: this.config.FFMPEG_PATH, timeoutMs: 15 * 60_000 });
      const durationMs = manifest.scenes.reduce((sum, scene) => sum + scene.durationMs, 0);
      const validation = await validateRenderedVideo(outputPath, { width: manifest.renderSettings.width, height: manifest.renderSettings.height, fps: manifest.renderSettings.fps, durationMs }, { ffprobePath: this.config.FFPROBE_PATH });
      await this.progress(manifest.videoProjectId, job.id, 96, "render.validated", "FFprobe validated H.264/AAC output", validation);
      const body = await readFile(outputPath);
      const previous = await db.asset.aggregate({ where: { videoProjectId: manifest.videoProjectId, type: "final-video" }, _max: { version: true } });
      const version = (previous._max.version ?? 0) + 1;
      const objectKey = `users/${manifestRow.videoProject.series.userId}/series/${manifestRow.videoProject.seriesId}/videos/${manifest.videoProjectId}/renders/v${version}.mp4`;
      const stored = await this.storage.putObject({ key: objectKey, body, contentType: "video/mp4", userId: manifestRow.videoProject.series.userId, videoProjectId: manifest.videoProjectId });
      const cpu = process.cpuUsage(cpuStarted);
      const wallSeconds = (performance.now() - wallStarted) / 1_000;
      const result = await db.$transaction(async (tx) => {
        await tx.asset.updateMany({ where: { videoProjectId: manifest.videoProjectId, type: "final-video", active: true }, data: { active: false } });
        const finalAsset = await tx.asset.create({ data: { videoProjectId: manifest.videoProjectId, lineageKey: "final:video", source: "rendered", type: "final-video", lifecycle: "FINAL", provider: "ffmpeg", objectKey: stored.key, mimeType: "video/mp4", hash: stored.hash, sizeBytes: BigInt(stored.size), version, revision: manifest.revision, metadata: { ...validation, manifestHash: manifestRow.manifestHash, rendererVersion: PHASE6_RENDERER_VERSION, cacheHits, sceneCount: manifest.scenes.length } } });
        await tx.renderJob.update({ where: { id: job.id }, data: { status: "READY", progress: 100, finishedAt: new Date(), errorCode: null, errorMessage: null } });
        await tx.videoProject.update({ where: { id: manifest.videoProjectId }, data: { status: "READY", currentStage: "READY", progress: 100, finalAssetId: finalAsset.id, lastRenderedRevision: manifest.revision, errorCode: null, errorMessage: null } });
        return { finalAsset, event: mappedEvent(await tx.pipelineEvent.create({ data: { videoProjectId: manifest.videoProjectId, stage: "RENDER", eventType: "render.completed", progress: 100, message: `${Math.round(validation.durationMs / 1_000)}s video ready`, metadata: { assetId: finalAsset.id, sizeBytes: stored.size, wallSeconds, cacheHits, rendererVersion: PHASE6_RENDERER_VERSION } } })) };
      });
      await this.usage.record({ userId: manifestRow.videoProject.series.userId, seriesId: manifestRow.videoProject.seriesId, videoProjectId: manifest.videoProjectId, category: "RENDER_CPU", provider: "ffmpeg", operation: "render-video", quantity: wallSeconds, unit: "CPU_SECOND", metadata: { wallSeconds, nodeCpuSeconds: (cpu.user + cpu.system) / 1_000_000, cacheHits, rendererVersion: PHASE6_RENDERER_VERSION, outputBytes: stored.size } });
      await publish(result.event);
      return { assetId: result.finalAsset.id, ...validation, sizeBytes: stored.size };
    } finally { await rm(root, { recursive: true, force: true }); }
  }

  async fail(data: RenderJobData, error: Error, attemptCount: number, exhausted: boolean) {
    const manifest = await db.renderManifest.findUnique({ where: { id: data.renderManifestId } });
    if (!manifest) return;
    const domainError = error instanceof DomainError ? error : new DomainError("RENDER_FAILED", error.message, "retryable");
    const job = await db.renderJob.findFirst({ where: { renderManifestId: manifest.id } });
    if (job) await db.renderJob.update({ where: { id: job.id }, data: { status: exhausted ? "FAILED" : "QUEUED", errorCode: domainError.code, errorMessage: domainError.message, finishedAt: exhausted ? new Date() : null } });
    await db.videoProject.update({ where: { id: manifest.videoProjectId }, data: exhausted ? { status: "FAILED", currentStage: "RENDER_FAILED", errorCode: domainError.code, errorMessage: domainError.message } : { status: "RENDER_QUEUED", currentStage: "RENDER_RETRY", errorCode: domainError.code, errorMessage: domainError.message } });
    const event = mappedEvent(await db.pipelineEvent.create({ data: { videoProjectId: manifest.videoProjectId, stage: "RENDER", eventType: exhausted ? "render.failed" : "render.retrying", progress: job?.progress ?? 76, message: domainError.message, metadata: { errorCode: domainError.code, attemptCount } } }));
    await publish(event);
    if (exhausted && job) await new PrismaDeadLetterService().capture({ domain: "render", queueName: queueNames.render, originalJobId: job.id, jobName: "render-video", videoProjectId: manifest.videoProjectId, error: domainError, attemptCount, payload: data });
  }
}

export function createVideoRenderService(queues: QueueBroker) { return new VideoRenderService(new PrismaRenderCoordinator(queues)); }
