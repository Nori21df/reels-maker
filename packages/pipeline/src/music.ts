import { createHash } from "node:crypto";
import { Prisma } from "@faceless/prisma-phase4";
import { db } from "@faceless/db";
import type { QueueBroker } from "@faceless/queue";
import { publishVideoEvent } from "@faceless/queue";
import { DomainError, logger, type PipelineEvent } from "@faceless/shared";
import type { StorageProvider } from "@faceless/storage";
import { cloneCurrentRevision } from "./revision";
import { withSerializableRetry } from "./transaction";
import { PrismaRenderCoordinator } from "./prisma";
import { VideoRenderService } from "./render";

type Seed = { slug: string; title: string; artist: string; genre: string; mood: string; frequency: number };
const seeds: Seed[] = [
  { slug: "amber-pulse", title: "Amber Pulse", artist: "FACeless Studio", genre: "Electronic", mood: "Focused", frequency: 220 },
  { slug: "quiet-steps", title: "Quiet Steps", artist: "FACeless Studio", genre: "Ambient", mood: "Calm", frequency: 174 },
  { slug: "bright-day", title: "Bright Day", artist: "FACeless Studio", genre: "Pop", mood: "Upbeat", frequency: 262 },
  { slug: "night-drive", title: "Night Drive", artist: "FACeless Studio", genre: "Synthwave", mood: "Cinematic", frequency: 196 },
  { slug: "paper-sky", title: "Paper Sky", artist: "FACeless Studio", genre: "Lo-fi", mood: "Warm", frequency: 147 },
  { slug: "signal-rise", title: "Signal Rise", artist: "FACeless Studio", genre: "Electronic", mood: "Energetic", frequency: 294 },
];

function wav(seed: Seed) {
  const sampleRate = 8_000; const durationMs = 8_000; const samples = sampleRate * durationMs / 1_000; const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) { const envelope = Math.min(1, i / 500, (samples - i) / 500); data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * seed.frequency * i / sampleRate) * envelope * 3_500), i * 2); }
  const out = Buffer.alloc(44 + data.length); out.write("RIFF", 0); out.writeUInt32LE(36 + data.length, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(sampleRate, 24); out.writeUInt32LE(sampleRate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(data.length, 40); data.copy(out, 44); return { body: out, durationMs };
}

export async function ensureDefaultMusicLibrary(userId: string, storage: StorageProvider) {
  return Promise.all(seeds.map(async (seed) => {
    const generated = wav(seed); const contentHash = createHash("sha256").update(generated.body).digest("hex"); const objectKey = `music/seed/${contentHash}.wav`;
    if (!await storage.objectExists(objectKey)) await storage.putObject({ key: objectKey, body: generated.body, contentType: "audio/wav" });
    return db.musicTrack.upsert({ where: { userId_contentHash: { userId, contentHash } }, create: { userId, title: seed.title, artist: seed.artist, genre: seed.genre, mood: seed.mood, durationMs: generated.durationMs, provider: "deterministic-seed", model: seed.slug, objectKey, mimeType: "audio/wav", hash: contentHash, contentHash, sizeBytes: BigInt(generated.body.byteLength), isLibraryDefault: true }, update: {} });
  }));
}

function event(row: { id: string; videoProjectId: string; stage: string; eventType: string; progress: number; message: string | null; metadata: Prisma.JsonValue | null; createdAt: Date }): PipelineEvent { return { id: row.id, videoProjectId: row.videoProjectId, stage: row.stage, type: row.eventType, progress: row.progress, message: row.message ?? undefined, metadata: row.metadata as Record<string, unknown> | undefined, createdAt: row.createdAt }; }
async function publish(value: PipelineEvent) { try { await publishVideoEvent(value.videoProjectId, value); } catch (error) { logger.warn({ error: String(error) }, "music.event.publish_failed"); } }

export class MusicService {
  private readonly render: VideoRenderService;
  constructor(private readonly queues: QueueBroker) { this.render = new VideoRenderService(new PrismaRenderCoordinator(queues)); }
  async assign(userId: string, videoProjectId: string, trackId: string) { return this.mutate(userId, videoProjectId, trackId); }
  async clear(userId: string, videoProjectId: string) { return this.mutate(userId, videoProjectId, null); }
  private async mutate(userId: string, videoProjectId: string, trackId: string | null) {
    const result = await withSerializableRetry(() => db.$transaction(async (tx) => {
      const project = await tx.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } }, include: { series: true } });
      if (!project) throw new DomainError("VIDEO_NOT_FOUND", "Video was not found");
      const track = trackId ? await tx.musicTrack.findUnique({ where: { id: trackId } }) : null;
      if (trackId && (!track || track.userId !== project.series.userId || !track.active)) throw new DomainError("MUSIC_TRACK_NOT_FOUND", "Music track was not found");
      if (project.musicTrackId === trackId) return { changed: false as const };
      const cloned = await cloneCurrentRevision(tx, project, { cloneVoice: true, cloneSubtitles: true, cloneMusic: false });
      let musicAssetId: string | undefined;
      if (track) {
        const id = `music:${videoProjectId}:${cloned.revision}`;
        const snapshot = await tx.asset.upsert({ where: { id }, create: { id, videoProjectId, lineageKey: "background:music", source: "library", type: "background-music", lifecycle: "SOURCE", provider: track.provider, objectKey: track.objectKey, mimeType: track.mimeType, hash: track.hash, sizeBytes: track.sizeBytes, version: track.version, revision: cloned.revision, active: true, metadata: { musicTrackId: track.id, title: track.title } }, update: {} });
        musicAssetId = snapshot.id;
        await tx.pipelineDependency.upsert({ where: { videoProjectId_revision_key: { videoProjectId, revision: cloned.revision, key: "background-music" } }, create: { videoProjectId, revision: cloned.revision, key: "background-music", state: "READY", assetId: snapshot.id }, update: { state: "READY", assetId: snapshot.id } });
      }
      const status = cloned.hasSubtitles ? "SUBTITLES_READY" : cloned.hasVoice ? "VOICE_READY" : "VISUALS_READY";
      const progress = cloned.hasSubtitles ? 75 : cloned.hasVoice ? 65 : 50;
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { musicTrackId: trackId, revision: cloned.revision, status, currentStage: status, progress, finalAssetId: null, errorCode: null, errorMessage: null } });
      const row = await tx.pipelineEvent.create({ data: { videoProjectId, stage: "MUSIC", eventType: track ? "music.assigned" : "music.cleared", progress, message: track ? `${track.title} selected` : "Background music cleared", metadata: { revision: cloned.revision, musicAssetId } } });
      return { changed: true as const, project: updated, event: event(row) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    if (result.changed) { await publish(result.event); if (result.project.status === "SUBTITLES_READY") await this.render.start(userId, videoProjectId); }
    return { changed: result.changed };
  }
}