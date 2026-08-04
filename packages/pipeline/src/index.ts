import { DomainError, type PipelineEvent } from "@faceless/shared";
import type { PipelineEventStore } from "@faceless/db";
import type { QueueBroker, QueueDomain, QueueJob } from "@faceless/queue";
import { createManifest, type RenderManifestData } from "@faceless/renderer";
import type { StorageProvider } from "@faceless/storage";
import type { UsageLedger } from "@faceless/shared";
import type { SocialProviderRegistry, SocialAccountCredentials, AnalyticsResult } from "@faceless/social";

export type DependencyState = "PENDING" | "RUNNING" | "READY" | "DIRTY" | "INVALID" | "FAILED";
export type Dependency = { videoProjectId: string; revision: number; key: string; state: DependencyState; assetId?: string };

export class DependencyService {
  private readonly dependencies = new Map<string, Dependency>();
  private readonly locks = new Map<string, Promise<boolean>>();
  define(dependency: Dependency) { this.dependencies.set(this.key(dependency.videoProjectId, dependency.revision, dependency.key), structuredClone(dependency)); }
  mark(videoProjectId: string, revision: number, key: string, state: DependencyState, assetId?: string) {
    const id = this.key(videoProjectId, revision, key); const item = this.dependencies.get(id);
    if (!item) throw new DomainError("DEPENDENCY_NOT_FOUND", key);
    Object.assign(item, { state, assetId });
  }
  isRenderReady(videoProjectId: string, revision: number) {
    const items = [...this.dependencies.values()].filter((item) => item.videoProjectId === videoProjectId && item.revision === revision);
    return items.length > 0 && items.every((item) => item.state === "READY");
  }
  async atomicRenderTransition(videoProjectId: string, revision: number, transition: () => Promise<boolean>) {
    const key = `${videoProjectId}:${revision}`; const prior = this.locks.get(key);
    if (prior) return prior;
    const operation = (async () => { if (!this.isRenderReady(videoProjectId, revision)) return false; return transition(); })();
    this.locks.set(key, operation);
    try { return await operation; } finally { this.locks.delete(key); }
  }
  private key(videoProjectId: string, revision: number, key: string) { return `${videoProjectId}:${revision}:${key}`; }
}

export type EditType = "replace-image" | "visual-prompt" | "narration" | "reorder-scenes" | "subtitle-style";
const invalidationMap: Record<EditType, string[]> = {
  "replace-image": ["scene-render", "final-render"],
  "visual-prompt": ["scene-image", "scene-render", "final-render"],
  narration: ["scene-tts", "subtitles", "scene-render", "final-render"],
  "reorder-scenes": ["final-render", "transition-intermediates"],
  "subtitle-style": ["subtitle-layer", "final-render"],
};
export class RevisionService {
  invalidations(edit: EditType) { return [...invalidationMap[edit]]; }
  acceptsJob(projectRevision: number, jobRevision: number) { return projectRevision === jobRevision; }
}

export class RealtimeService {
  readonly published: PipelineEvent[] = [];
  constructor(private readonly store: PipelineEventStore, private readonly livePublisher?: (event: PipelineEvent) => Promise<void>) {}
  async persistThenPublish(input: Omit<PipelineEvent, "id" | "createdAt">) {
    const event = await this.store.append(input);
    await this.livePublisher?.(event);
    this.published.push(event);
    return event;
  }
  async reconnectSnapshot(videoProjectId: string) { return this.store.list(videoProjectId); }
}

export class VideoPipelineService {
  constructor(private readonly dependencies: DependencyService, private readonly queues: QueueBroker) {}
  async requestRender(data: RenderManifestData) {
    const id = `render:${data.videoProjectId}:${data.revision}`;
    return this.dependencies.atomicRenderTransition(data.videoProjectId, data.revision, async () => {
      const manifest = createManifest(data, "phase0");
      return this.queues.enqueue("render", { id, name: "render-video", data: { renderManifestId: manifest.manifestHash }, attempts: 3 });
    });
  }
}

export type DeadLetter = { id: string; domain: QueueDomain; originalJob: QueueJob; errorCode: string; errorMessage: string; attemptCount: number; status: "OPEN" | "RETRIED" | "RESOLVED" | "DISCARDED"; failedAt: Date };
export class DeadLetterService {
  readonly entries: DeadLetter[] = [];
  capture(domain: QueueDomain, originalJob: QueueJob, error: DomainError, attemptCount: number) {
    const entry = { id: `dlq-${this.entries.length + 1}`, domain, originalJob: structuredClone(originalJob), errorCode: error.code, errorMessage: error.message, attemptCount, status: "OPEN" as const, failedAt: new Date() };
    this.entries.push(entry); return entry;
  }
  inspect(id: string) { return this.entries.find((entry) => entry.id === id); }
  retry(id: string, currentRevision: number) { const item = this.inspect(id); if (!item) throw new DomainError("DLQ_NOT_FOUND", id); const revision = (item.originalJob.data as { revision?: number }).revision; if (revision !== undefined && revision !== currentRevision) throw new DomainError("STALE_REVISION", "DLQ job belongs to a stale revision"); item.status = "RETRIED"; return item.originalJob; }
  discard(id: string) { const item = this.inspect(id); if (!item) throw new DomainError("DLQ_NOT_FOUND", id); item.status = "DISCARDED"; }
  resolve(id: string) { const item = this.inspect(id); if (!item) throw new DomainError("DLQ_NOT_FOUND", id); item.status = "RESOLVED"; }
}

export class PublishService {
  constructor(private readonly queues: QueueBroker) {}
  publishNow(videoProjectId: string, socialAccountId: string, platform: string) {
    const id = `publish:${videoProjectId}:${socialAccountId}:${platform}`;
    return this.queues.enqueue("publish", { id, name: `${platform}-publish`, data: { publishJobId: id, videoProjectId, socialAccountId, platform } });
  }
  enqueueScheduled(videoProjectId: string, socialAccountId: string, platform: string, scheduledAt: Date) {
    const id = `publish:${videoProjectId}:${socialAccountId}:${platform}:${scheduledAt.getTime()}`;
    return this.queues.enqueue("publish", { id, name: `${platform}-publish`, data: { publishJobId: id, videoProjectId, socialAccountId, platform, scheduledAt: scheduledAt.toISOString() }, delayMs: Math.max(0, scheduledAt.getTime() - Date.now()) });
  }
}

export class AnalyticsScheduler {
  constructor(private readonly queues: QueueBroker) {}
  enqueue(platform: string, externalPostId: string, window: string) { return this.queues.enqueue("analytics", { id: `analytics:${platform}:${externalPostId}:${window}`, name: "collect-analytics", data: { platform, externalPostId, window } }); }
  nextPoll(publishedAt: Date, now = new Date()) { const ageHours = (now.getTime() - publishedAt.getTime()) / 3_600_000; const hours = ageHours < 24 ? 1 : ageHours < 24 * 7 ? 6 : ageHours < 24 * 30 ? 24 : 24 * 7; return new Date(now.getTime() + hours * 3_600_000); }
}

export type AssetRecord = { id: string; videoProjectId: string; revision: number; objectKey: string; hash: string; size: number; mimeType: string; active: boolean };
export class MemoryAssetRepository {
  readonly assets: AssetRecord[] = [];
  save(asset: AssetRecord, currentRevision: number) {
    if (asset.revision !== currentRevision) throw new DomainError("STALE_REVISION", "A stale job cannot persist an active asset");
    this.assets.push(structuredClone(asset)); return asset;
  }
  get(id: string) { const asset = this.assets.find((item) => item.id === id); if (!asset) throw new DomainError("ASSET_NOT_FOUND", id); return asset; }
}

export class GenerationAssetWorker {
  constructor(private readonly storage: StorageProvider, private readonly assets: MemoryAssetRepository, private readonly dependencies: DependencyService) {}
  async execute(input: { videoProjectId: string; revision: number; currentRevision: number; dependencyKey: string; objectKey: string; body: Buffer; mimeType: string }) {
    const stored = await this.storage.putObject({ key: input.objectKey, body: input.body, contentType: input.mimeType, videoProjectId: input.videoProjectId });
    const asset = this.assets.save({ id: `asset-${stored.hash.slice(0, 12)}`, videoProjectId: input.videoProjectId, revision: input.revision, objectKey: stored.key, hash: stored.hash, size: stored.size, mimeType: input.mimeType, active: true }, input.currentRevision);
    this.dependencies.mark(input.videoProjectId, input.revision, input.dependencyKey, "READY", asset.id);
    return asset;
  }
}

export class RenderAssetWorker {
  constructor(private readonly storage: StorageProvider, private readonly assets: MemoryAssetRepository, private readonly usage: UsageLedger) {}
  async execute(input: { renderManifestId: string; assetIds: string[]; videoProjectId: string }) {
    const started = performance.now();
    const sources = await Promise.all(input.assetIds.map(async (id) => this.storage.getObject(this.assets.get(id).objectKey)));
    await this.usage.record({ videoProjectId: input.videoProjectId, category: "RENDER_CPU", operation: "phase0-render-probe", quantity: (performance.now() - started) / 1000, unit: "CPU_SECOND", metadata: { renderManifestId: input.renderManifestId } });
    return Buffer.concat(sources);
  }
}

export class AnalyticsWorker {
  readonly snapshots: Array<{ externalPostId: string; analytics: AnalyticsResult; capturedAt: Date }> = [];
  constructor(private readonly providers: SocialProviderRegistry) {}
  async execute(providerId: string, externalPostId: string, account: SocialAccountCredentials) {
    const provider = this.providers.get(providerId);
    await provider.ensureValidCredentials(account);
    const analytics = await provider.getAnalytics(externalPostId, account);
    this.snapshots.push({ externalPostId, analytics, capturedAt: new Date() });
    return analytics;
  }
}

export * from "./prisma";
export * from "./generation";
export * from "./visual";
export * from "./voice";
export * from "./subtitles";
export * from "./render";
export * from "./transaction";
export * from "./music";
export * from "./scheduling";
export * from "./publish";
