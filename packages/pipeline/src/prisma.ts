import { Prisma, type AssetLifecycle } from "@faceless/prisma-phase4";
import { randomUUID } from "node:crypto";
import { db, PrismaUsageLedger } from "@faceless/db";
import type { QueueBroker } from "@faceless/queue";
import { createManifest, PHASE6_RENDERER_VERSION, type RenderManifestData } from "@faceless/renderer";
import type { SocialAccountCredentials, SocialProviderRegistry } from "@faceless/social";
import type { StorageProvider } from "@faceless/storage";
import { DomainError, type PipelineEvent } from "@faceless/shared";

type LivePublisher = (event: PipelineEvent) => Promise<void>;

export function renderQueueJobId(videoProjectId: string, revision: number, force = false, nonce: string = randomUUID()) {
  const base = `render:${videoProjectId}:${revision}`;
  return force ? `${base}:rerender:${nonce}` : base;
}

export class PrismaGenerationAssetWorker {
  constructor(private readonly storage: StorageProvider, private readonly publishLive: LivePublisher) {}

  async execute(input: { userId?: string; videoProjectId: string; revision: number; dependencyKey: string; objectKey: string; body: Buffer; mimeType: string; type: string; lifecycle?: AssetLifecycle; provider?: string }) {
    const stored = await this.storage.putObject({ key: input.objectKey, body: input.body, contentType: input.mimeType, userId: input.userId, videoProjectId: input.videoProjectId });
    const result = await db.$transaction(async (tx) => {
      const project = await tx.videoProject.findUniqueOrThrow({ where: { id: input.videoProjectId }, select: { revision: true, progress: true } });
      if (project.revision !== input.revision) throw new DomainError("STALE_REVISION", "Generation result belongs to a stale revision");
      const previous = await tx.asset.aggregate({ where: { videoProjectId: input.videoProjectId, revision: input.revision, type: input.type }, _max: { version: true } });
      const asset = await tx.asset.create({ data: {
        videoProjectId: input.videoProjectId, type: input.type, lifecycle: input.lifecycle ?? "INTERMEDIATE", provider: input.provider ?? "mock",
        objectKey: stored.key, mimeType: input.mimeType, hash: stored.hash, sizeBytes: BigInt(stored.size), version: (previous._max.version ?? 0) + 1, revision: input.revision,
      } });
      await tx.pipelineDependency.update({ where: { videoProjectId_revision_key: { videoProjectId: input.videoProjectId, revision: input.revision, key: input.dependencyKey } }, data: { state: "READY", assetId: asset.id } });
      const eventRow = await tx.pipelineEvent.create({ data: { videoProjectId: input.videoProjectId, stage: input.dependencyKey, eventType: "dependency.ready", progress: project.progress, metadata: { assetId: asset.id } } });
      return { asset, event: { id: eventRow.id, videoProjectId: eventRow.videoProjectId, stage: eventRow.stage, type: eventRow.eventType, progress: eventRow.progress, metadata: eventRow.metadata as Record<string, unknown>, createdAt: eventRow.createdAt } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await this.publishLive(result.event);
    return result.asset;
  }
}

export class PrismaRenderCoordinator {
  constructor(private readonly queues: QueueBroker) {}

  async enqueueIfReady(data: RenderManifestData, force = false) {
    const rendererVersion = PHASE6_RENDERER_VERSION;
    const immutable = createManifest(data, rendererVersion);
    const renderJobId = `render:${data.videoProjectId}:${data.revision}`;
    const queueJobId = renderQueueJobId(data.videoProjectId, data.revision, force);
    const row = await db.$transaction(async (tx) => {
      const project = await tx.videoProject.findUniqueOrThrow({ where: { id: data.videoProjectId }, select: { revision: true, status: true } });
      if (project.revision !== data.revision) throw new DomainError("STALE_REVISION", "Render request belongs to a stale revision");
      if (project.status === "READY" && !force) return null;
      const requiredAssetIds = new Set([data.voiceAssetId, data.subtitleAssetId, ...data.scenes.map((scene) => scene.imageAssetId)]);
      const dependencies = await tx.pipelineDependency.findMany({ where: { videoProjectId: data.videoProjectId, revision: data.revision, assetId: { in: [...requiredAssetIds] } } });
      const readyAssetIds = new Set(dependencies.filter((item) => item.state === "READY").map((item) => item.assetId));
      if ([...requiredAssetIds].some((assetId) => !readyAssetIds.has(assetId))) return null;
      const manifest = await tx.renderManifest.upsert({
        where: { videoProjectId_revision: { videoProjectId: data.videoProjectId, revision: data.revision } },
        create: { videoProjectId: data.videoProjectId, revision: data.revision, manifest: data as unknown as Prisma.InputJsonValue, manifestHash: immutable.manifestHash, rendererVersion },
        update: {},
      });
      if (manifest.manifestHash !== immutable.manifestHash) throw new DomainError("IMMUTABLE_MANIFEST_CONFLICT", "The current revision already has a different render manifest");
      await tx.renderJob.upsert({ where: { id: renderJobId }, create: { id: renderJobId, videoProjectId: data.videoProjectId, renderManifestId: manifest.id, status: "QUEUED" }, update: { status: "QUEUED", progress: 0, errorCode: null, errorMessage: null, startedAt: null, finishedAt: null } });
      await tx.videoProject.update({ where: { id: data.videoProjectId }, data: { status: "RENDER_QUEUED", currentStage: "RENDER_QUEUED", progress: 76, errorCode: null, errorMessage: null } });
      await tx.pipelineEvent.create({ data: { videoProjectId: data.videoProjectId, stage: "RENDER", eventType: "render.queued", progress: 76, message: "Immutable render manifest queued", metadata: { renderManifestId: manifest.id, manifestHash: immutable.manifestHash, rendererVersion } } });
      return manifest;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (!row) return false;
    return this.queues.enqueue("render", { id: queueJobId, name: "render-video", data: { renderManifestId: row.id }, attempts: 3 });
  }
}

export class PrismaRenderAssetWorker {
  private readonly usage = new PrismaUsageLedger();
  constructor(private readonly storage: StorageProvider, private readonly publishLive: LivePublisher) {}

  async execute(renderManifestId: string) {
    const started = performance.now();
    const manifestRow = await db.renderManifest.findUniqueOrThrow({ where: { id: renderManifestId } });
    const manifest = manifestRow.manifest as unknown as RenderManifestData;
    const project = await db.videoProject.findUniqueOrThrow({ where: { id: manifest.videoProjectId }, select: { revision: true } });
    if (project.revision !== manifest.revision) throw new DomainError("STALE_REVISION", "Render manifest is stale");
    const assetIds = [manifest.voiceAssetId, ...manifest.scenes.flatMap((scene) => [scene.imageAssetId, scene.audioAssetId].filter((id): id is string => Boolean(id))), manifest.subtitleAssetId, manifest.musicAssetId].filter((id): id is string => Boolean(id));
    const assets = await db.asset.findMany({ where: { id: { in: assetIds }, revision: manifest.revision, active: true } });
    if (assets.length !== new Set(assetIds).size) throw new DomainError("MISSING_ASSET", "A mandatory manifest asset is missing");
    await Promise.all(assets.map((asset) => this.storage.getObject(asset.objectKey)));
    await this.usage.record({ videoProjectId: manifest.videoProjectId, category: "RENDER_CPU", operation: "phase0-asset-resolution", quantity: (performance.now() - started) / 1000, unit: "CPU_SECOND", metadata: { renderManifestId } });
    const eventRow = await db.pipelineEvent.create({ data: { videoProjectId: manifest.videoProjectId, stage: "RENDERING", eventType: "render.assets-resolved", progress: 70 } });
    const event = { id: eventRow.id, videoProjectId: eventRow.videoProjectId, stage: eventRow.stage, type: eventRow.eventType, progress: eventRow.progress, createdAt: eventRow.createdAt };
    await this.publishLive(event);
    return assets.length;
  }
}

export class PrismaDeadLetterService {
  capture(input: { domain: string; queueName: string; originalJobId: string; jobName: string; videoProjectId?: string; sceneId?: string; socialAccountId?: string; providerId?: string; error: DomainError; attemptCount: number; payload: unknown }) {
    return db.deadLetterJob.create({ data: {
      domain: input.domain, queueName: input.queueName, originalJobId: input.originalJobId, jobName: input.jobName,
      videoProjectId: input.videoProjectId, sceneId: input.sceneId, socialAccountId: input.socialAccountId, providerId: input.providerId,
      errorClass: input.error.kind, errorCode: input.error.code, errorMessage: input.error.message, attemptCount: input.attemptCount,
      payloadSnapshot: input.payload as Prisma.InputJsonValue,
    } });
  }
}

export class PrismaAnalyticsWorker {
  constructor(private readonly providers: SocialProviderRegistry, private readonly scheduler: { nextPoll(publishedAt: Date, now?: Date): Date }) {}
  async execute(input: { providerId: string; publishedPostId: string; credentials: SocialAccountCredentials }) {
    const post = await db.publishedPost.findUniqueOrThrow({ where: { id: input.publishedPostId } });
    const provider = this.providers.get(input.providerId);
    await provider.ensureValidCredentials(input.credentials);
    const result = await provider.getAnalytics(post.externalPostId, input.credentials);
    const nextAnalyticsAt = this.scheduler.nextPoll(post.publishedAt);
    await db.$transaction([
      db.videoAnalytics.create({ data: { publishedPostId: post.id, views: result.views, likes: result.likes, comments: result.comments, shares: result.shares } }),
      db.publishedPost.update({ where: { id: post.id }, data: { lastAnalyticsAt: new Date(), nextAnalyticsAt } }),
    ]);
    return result;
  }
}
