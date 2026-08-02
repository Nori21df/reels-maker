import { db } from "@faceless/db";
import { createConfiguredStorage, createVideoRenderService, PrismaFfmpegRenderWorker } from "@faceless/pipeline";
import { MemoryQueueBroker } from "@faceless/queue";

async function main() {
  const project = process.env.PHASE6_VIDEO_ID
    ? await db.videoProject.findUnique({ where: { id: process.env.PHASE6_VIDEO_ID }, include: { series: true } })
    : await db.videoProject.findFirst({ where: { status: "SUBTITLES_READY" }, orderBy: { updatedAt: "desc" }, include: { series: true } });
  if (!project) throw new Error("No SUBTITLES_READY project is available for the Phase 6 smoke test");
  const queues = new MemoryQueueBroker();
  await createVideoRenderService(queues).start(project.series.userId, project.id);
  const manifest = await db.renderManifest.findUniqueOrThrow({ where: { videoProjectId_revision: { videoProjectId: project.id, revision: project.revision } } });
  const result = await new PrismaFfmpegRenderWorker(createConfiguredStorage()).process({ renderManifestId: manifest.id });
  const completed = await db.videoProject.findUniqueOrThrow({ where: { id: project.id }, include: { assets: { where: { type: "final-video", active: true } } } });
  if (completed.status !== "READY" || completed.progress !== 100 || completed.lastRenderedRevision !== completed.revision || completed.assets.length !== 1) throw new Error("Render lifecycle did not reach READY with one active final asset");
  if (result.width !== 1080 || result.height !== 1920 || result.fps !== 30 || result.videoCodec !== "h264" || result.audioCodec !== "aac") throw new Error("Rendered output failed the Phase 6 profile gate");
  console.log(JSON.stringify({ videoProjectId: project.id, finalAssetId: result.assetId, durationMs: result.durationMs, sizeBytes: result.sizeBytes, profile: `${result.width}x${result.height}@${result.fps}`, codecs: `${result.videoCodec}/${result.audioCodec}` }, null, 2));
}

main().finally(() => db.$disconnect());
