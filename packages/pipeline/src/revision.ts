import { Prisma, type PrismaClient } from "@faceless/prisma-phase4";

type Tx = Prisma.TransactionClient;
type Project = Awaited<ReturnType<PrismaClient["videoProject"]["findFirst"]>>;

function assetData(asset: { id: string; sceneId: string | null; parentAssetId: string | null; lineageKey: string | null; source: string; type: string; lifecycle: "SOURCE" | "INTERMEDIATE" | "FINAL" | "CACHE" | "TEMPORARY"; provider: string; objectKey: string; mimeType: string; hash: string; sizeBytes: bigint; version: number; metadata: Prisma.JsonValue | null }, videoProjectId: string, revision: number, sceneId?: string) {
  return { videoProjectId, sceneId, parentAssetId: asset.id, lineageKey: asset.lineageKey, source: "reused", type: asset.type, lifecycle: asset.lifecycle, provider: asset.provider, objectKey: asset.objectKey, mimeType: asset.mimeType, hash: asset.hash, sizeBytes: asset.sizeBytes, version: asset.version, revision, active: true, metadata: asset.metadata as Prisma.InputJsonValue | undefined };
}

export async function cloneCurrentRevision(tx: Tx, project: NonNullable<Project>, options: { cloneVoiceAndSubtitles: boolean; cloneMusic: boolean }) {
  const revision = project.revision + 1;
  const [scenes, images, voiceTrack, subtitleTrack, musicAsset, topic] = await Promise.all([
    tx.scene.findMany({ where: { videoProjectId: project.id, revision: project.revision }, orderBy: { sceneIndex: "asc" } }),
    tx.asset.findMany({ where: { videoProjectId: project.id, revision: project.revision, type: "scene-image", active: true } }),
    options.cloneVoiceAndSubtitles ? tx.voiceTrack.findUnique({ where: { videoProjectId_revision: { videoProjectId: project.id, revision: project.revision } }, include: { asset: true } }) : null,
    options.cloneVoiceAndSubtitles ? tx.subtitleTrack.findFirst({ where: { videoProjectId: project.id, revision: project.revision, active: true }, include: { asset: true, cues: { orderBy: { cueIndex: "asc" } } } }) : null,
    options.cloneMusic ? tx.asset.findFirst({ where: { videoProjectId: project.id, revision: project.revision, type: "background-music", active: true } }) : null,
    tx.topicHistory.findUnique({ where: { videoProjectId_revision: { videoProjectId: project.id, revision: project.revision } } }),
  ]);
  const sceneMap = new Map<number, string>();
  for (const scene of scenes) {
    const clone = await tx.scene.create({ data: { videoProjectId: project.id, revision, sceneIndex: scene.sceneIndex, narration: scene.narration, narrationOverride: scene.narrationOverride, visualPrompt: scene.visualPrompt, durationMs: scene.durationMs, motion: scene.motion, transition: scene.transition } });
    sceneMap.set(scene.sceneIndex, clone.id);
  }
  if (topic) await tx.topicHistory.create({ data: { seriesId: project.seriesId, videoProjectId: project.id, revision, title: topic.title, angle: topic.angle, summary: topic.summary } });
  const imageAssetIds = new Map<number, string>();
  for (const asset of images) {
    const index = Number(asset.lineageKey?.split(":")[1]);
    if (!Number.isInteger(index) || !sceneMap.has(index)) continue;
    const clone = await tx.asset.create({ data: assetData(asset, project.id, revision, sceneMap.get(index)) });
    imageAssetIds.set(index, clone.id);
  }
  for (const scene of scenes) await tx.pipelineDependency.create({ data: { videoProjectId: project.id, revision, key: `scene-visual:${scene.sceneIndex}`, state: imageAssetIds.has(scene.sceneIndex) ? "READY" : "PENDING", assetId: imageAssetIds.get(scene.sceneIndex) } });
  if (voiceTrack) {
    const voiceAsset = await tx.asset.create({ data: assetData(voiceTrack.asset, project.id, revision) });
    await tx.voiceTrack.create({ data: { videoProjectId: project.id, assetId: voiceAsset.id, provider: voiceTrack.provider, model: voiceTrack.model, voiceId: voiceTrack.voiceId, durationMs: voiceTrack.durationMs, sampleRate: voiceTrack.sampleRate, channels: voiceTrack.channels, revision, version: voiceTrack.version, active: true, metadata: voiceTrack.metadata as Prisma.InputJsonValue | undefined } });
    await tx.pipelineDependency.create({ data: { videoProjectId: project.id, revision, key: "voice-track", state: "READY", assetId: voiceAsset.id } });
  }
  if (subtitleTrack) {
    const subtitleAsset = await tx.asset.create({ data: assetData(subtitleTrack.asset, project.id, revision) });
    await tx.subtitleTrack.create({ data: { videoProjectId: project.id, assetId: subtitleAsset.id, provider: subtitleTrack.provider, model: subtitleTrack.model, format: subtitleTrack.format, preset: subtitleTrack.preset, durationMs: subtitleTrack.durationMs, revision, version: subtitleTrack.version, active: true, metadata: subtitleTrack.metadata as Prisma.InputJsonValue | undefined, cues: { create: subtitleTrack.cues.map((cue) => ({ videoProjectId: project.id, revision, cueIndex: cue.cueIndex, startMs: cue.startMs, endMs: cue.endMs, text: cue.text, wordData: cue.wordData as Prisma.InputJsonValue | undefined })) } } });
    await tx.pipelineDependency.create({ data: { videoProjectId: project.id, revision, key: "subtitles", state: "READY", assetId: subtitleAsset.id } });
  }
  if (musicAsset) {
    const clone = await tx.asset.create({ data: assetData(musicAsset, project.id, revision) });
    await tx.pipelineDependency.create({ data: { videoProjectId: project.id, revision, key: "background-music", state: "READY", assetId: clone.id } });
  }
  return { revision, scenes, sceneMap, imageAssetIds, hasVoice: Boolean(voiceTrack), hasSubtitles: Boolean(subtitleTrack) };
}