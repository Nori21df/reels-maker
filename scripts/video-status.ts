import { db } from "@faceless/db";

const id = process.argv[2];
if (!id) throw new Error("VIDEO_ID_REQUIRED");
async function main() {
  const project = await db.videoProject.findUnique({ where: { id }, include: { assets: { where: { active: true }, select: { type: true, provider: true } }, dependencies: { where: { revision: 1 }, select: { key: true, state: true } }, voiceTracks: { where: { active: true }, select: { provider: true, durationMs: true } }, subtitleTracks: { where: { active: true }, select: { provider: true, _count: { select: { cues: true } } } }, perceptualEvaluations: { orderBy: { createdAt: "desc" }, take: 1 } } });
  console.log(JSON.stringify(project ? { id: project.id, title: project.title, status: project.status, stage: project.currentStage, progress: project.progress, errorCode: project.errorCode, errorMessage: project.errorMessage, finalAssetId: project.finalAssetId, assets: project.assets.reduce<Record<string, number>>((counts, asset) => { const key = `${asset.type}:${asset.provider}`; counts[key] = (counts[key] ?? 0) + 1; return counts; }, {}), dependencies: project.dependencies, voiceTracks: project.voiceTracks, subtitleTracks: project.subtitleTracks, quality: project.perceptualEvaluations[0] && { status: project.perceptualEvaluations[0].status, outcome: project.perceptualEvaluations[0].outcome, score: project.perceptualEvaluations[0].overallScore } } : null, null, 2));
}

void main().finally(() => db.$disconnect());
