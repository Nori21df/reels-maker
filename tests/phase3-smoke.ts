import "../apps/workers/src/env";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { db, PrismaUsageLedger } from "@faceless/db";
import { createGenerationRouter, GenerationJobProcessor, VideoGenerationService, VisualGenerationService, VisualJobProcessor } from "@faceless/pipeline";
import { MemoryQueueBroker } from "@faceless/queue";
import { LocalStorageProvider } from "@faceless/storage";

const email = "phase3-smoke@faceless.local";

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), "faceless-phase3-"));
  await db.user.deleteMany({ where: { email } });
  const user = await db.user.create({ data: { email, name: "Phase 3 Smoke" } });
  try {
    const series = await db.series.create({ data: { userId: user.id, name: "Phase 3 Smoke Series", description: "An isolated series used to verify visual assets and revision reuse.", niche: "practical science", language: "English", targetDuration: 30, visualStyle: "cinematic scientific illustration", voiceId: "mock-voice", musicMode: "ambient" } });
    const queue = new MemoryQueueBroker();
    const router = createGenerationRouter();
    const storage = new LocalStorageProvider(root, new PrismaUsageLedger());
    const generation = new VideoGenerationService(queue);
    const visuals = new VisualGenerationService(queue, storage);
    const generationProcessor = new GenerationJobProcessor(router, queue, (data, reuseUnchanged) => visuals.start(data.userId, data.videoProjectId, { reuseUnchanged }).then(() => undefined));
    const visualProcessor = new VisualJobProcessor(router, storage);
    const project = await generation.start(user.id, series.id);
    await generationProcessor.process("generate-topic", { videoProjectId: project.id, revision: 1, userId: user.id });
    await generationProcessor.process("generate-script", { videoProjectId: project.id, revision: 1, userId: user.id });
    await generationProcessor.process("generate-scenes", { videoProjectId: project.id, revision: 1, userId: user.id });
    const scenes = await db.scene.findMany({ where: { videoProjectId: project.id, revision: 1 }, orderBy: { sceneIndex: "asc" } });
    for (const scene of scenes) await visualProcessor.process({ videoProjectId: project.id, revision: 1, userId: user.id, sceneIndex: scene.sceneIndex });
    const usageBeforeReplay = await db.usageRecord.count({ where: { videoProjectId: project.id, category: "IMAGE_GENERATION" } });
    await visualProcessor.process({ videoProjectId: project.id, revision: 1, userId: user.id, sceneIndex: 0 });
    const usageAfterReplay = await db.usageRecord.count({ where: { videoProjectId: project.id, category: "IMAGE_GENERATION" } });

    const firstRevision = await db.videoProject.findUniqueOrThrow({ where: { id: project.id }, include: { assets: { where: { revision: 1, type: "scene-image", active: true } } } });
    if (firstRevision.status !== "VISUALS_READY" || firstRevision.assets.length !== scenes.length || usageAfterReplay !== usageBeforeReplay) throw new Error("Initial visual generation or idempotent replay failed");
    for (const asset of firstRevision.assets) if (!(await storage.objectExists(asset.objectKey))) throw new Error(`Missing object ${asset.objectKey}`);

    const firstSceneObject = firstRevision.assets.find((asset) => asset.lineageKey === "scene:0:image")?.objectKey;
    const secondSceneObject = firstRevision.assets.find((asset) => asset.lineageKey === "scene:1:image")?.objectKey;
    await generation.regenerateScene(user.id, project.id, 0);
    await generationProcessor.process("regenerate-scene", { videoProjectId: project.id, revision: 2, userId: user.id, sceneIndex: 0 });
    await visualProcessor.process({ videoProjectId: project.id, revision: 2, userId: user.id, sceneIndex: 0 });
    const revisionTwo = await db.asset.findMany({ where: { videoProjectId: project.id, revision: 2, type: "scene-image", active: true } });
    if (revisionTwo.length !== scenes.length || revisionTwo.find((asset) => asset.lineageKey === "scene:0:image")?.version !== 2 || revisionTwo.find((asset) => asset.lineageKey === "scene:1:image")?.objectKey !== secondSceneObject) throw new Error("Visual-prompt regeneration did not version one scene and reuse the others");
    const revisionTwoDeps = await db.pipelineDependency.findMany({ where: { videoProjectId: project.id, revision: 2, key: { startsWith: "scene-visual:" } } });
    if (revisionTwoDeps.length !== scenes.length || revisionTwoDeps.some((dependency) => dependency.state !== "READY" || !dependency.assetId)) throw new Error("Reused visual dependencies did not preserve ready asset IDs");

    await visuals.regenerate(user.id, project.id, 0);
    await visualProcessor.process({ videoProjectId: project.id, revision: 3, userId: user.id, sceneIndex: 0 });
    const revisionThree = await db.asset.findMany({ where: { videoProjectId: project.id, revision: 3, type: "scene-image", active: true } });
    if (revisionThree.length !== scenes.length || revisionThree.find((asset) => asset.lineageKey === "scene:0:image")?.version !== 3 || revisionThree.find((asset) => asset.lineageKey === "scene:1:image")?.objectKey !== secondSceneObject) throw new Error("Image regeneration did not version one scene and reuse the others");

    const upload = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#8caf31" } }).png().toBuffer();
    await visuals.upload(user.id, project.id, 1, upload, "image/png");
    const completed = await db.videoProject.findUniqueOrThrow({ where: { id: project.id }, include: { assets: { where: { revision: 4, type: "scene-image", active: true } }, usage: true, events: true } });
    const uploaded = completed.assets.find((asset) => asset.lineageKey === "scene:1:image");
    const metadata = uploaded ? await sharp(await storage.getObject(uploaded.objectKey)).metadata() : null;
    if (completed.status !== "VISUALS_READY" || completed.revision !== 4 || completed.assets.length !== scenes.length || uploaded?.source !== "upload" || metadata?.width !== 1080 || metadata.height !== 1920 || firstSceneObject === undefined) throw new Error("Manual upload lifecycle failed");
    await visuals.remove(user.id, project.id, 1);
    const removed = await db.videoProject.findUniqueOrThrow({ where: { id: project.id }, include: { assets: { where: { revision: 5, type: "scene-image", active: true } } } });
    if (removed.status !== "SCRIPT_READY" || removed.assets.length !== scenes.length - 1) throw new Error("Removing a current visual did not leave one explicit visual gap");
    await visuals.start(user.id, project.id);
    await visualProcessor.process({ videoProjectId: project.id, revision: 5, userId: user.id, sceneIndex: 1 });
    const restored = await db.videoProject.findUniqueOrThrow({ where: { id: project.id }, include: { assets: { where: { revision: 5, type: "scene-image", active: true } }, usage: true, events: true } });
    if (restored.status !== "VISUALS_READY" || restored.assets.length !== scenes.length || restored.assets.find((asset) => asset.lineageKey === "scene:1:image")?.version !== 3) throw new Error("Retrying a removed visual did not restore complete coverage");
    console.log(JSON.stringify({ status: restored.status, revision: restored.revision, scenes: scenes.length, assets: restored.assets.length, uploaded: `${metadata.width}x${metadata.height}`, usageRecords: restored.usage.length, events: restored.events.length }));
  } finally {
    await db.user.delete({ where: { id: user.id } });
    await rm(root, { recursive: true, force: true });
  }
}

main().finally(() => db.$disconnect());
