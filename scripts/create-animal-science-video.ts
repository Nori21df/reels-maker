import { getConfig } from "@faceless/config";
import { db } from "@faceless/db";
import { createConfiguredStorage, VisualGenerationService, VoiceGenerationService } from "@faceless/pipeline";
import { BullQueueBroker } from "@faceless/queue";

const SERIES_NAME = "Animal Superpowers";
const VIDEO_TITLE = "The Octopus's Remarkable Thinking Arms";
const scenes = [
  ["Octopus arms can taste and touch on their own.", "Extreme close-up of a single octopus arm tip exploring a coral reef, suction cups rippling as it tests the water, deep blue ocean gradient, cinematic 9:16 portrait, subject centered within subtitle-safe margins, no text, no logo, no captions, no letters, no watermark", 5000, "zoom-in", "fade"],
  ["Two-thirds of an octopus's nerve cells live in its arms, not its brain.", "Octopus resting on a coral ledge, arms spread wide in soft evening light, shallow depth of field, cinematic 9:16 portrait, octopus framed in lower-center within subtitle-safe margins, no text, no logo, no captions, no letters, no watermark", 5500, "pan-left", "fade"],
  ["Sensory cells along each arm sense chemicals in the water, so an arm can feel, taste, and investigate a surface by itself.", "Macro shot of an octopus arm pressed against a rock, tiny drifting particles carried by currents past the suction cups, cinematic 9:16 portrait, arm centered within subtitle-safe margins, no text, no logo, no captions, no letters, no watermark", 6500, "zoom-in", "dissolve"],
  ["Yet the animal stays in charge.", "An octopus's large intelligent eye watching calmly from its den, bioluminescent particles in the water, cinematic 9:16 portrait, eye in upper safe area, no text, no logo, no captions, no letters, no watermark", 4500, "none", "fade"],
  ["Signals travel through arm nerve cords that coordinate with the central brain.", "Side view of an octopus arm weaving through kelp, subtle luminous traces running along the arm, soft blue light, cinematic 9:16 portrait, arm centered within subtitle-safe margins, no text, no logo, no captions, no letters, no watermark", 6500, "pan-right", "smoothleft"],
  ["Think of it less like eight separate brains, more like one brain with eight highly capable helpers.", "Two octopus arms reaching toward each other in gentle underwater choreography, soft blue light, cinematic 9:16 portrait, centered within subtitle-safe margins, no text, no logo, no captions, no letters, no watermark", 6500, "zoom-out", "fade"],
  ["Each arm shares information with its neighbors, so arms rarely collide.", "Octopus gliding over a rock face, several arms probing different crevices at once, warm and cool light mixing, cinematic 9:16 portrait, subject centered within subtitle-safe margins, no text, no logo, no captions, no letters, no watermark", 6000, "pan-left", "dissolve"],
  ["The result is a wonderfully decentralized nervous system, sensing the ocean in a way we can barely imagine.", "Wide cinematic shot of an octopus moving across the seafloor, arms trailing elegantly, sun rays piercing water from above, cinematic 9:16 portrait, subject in lower-center within subtitle-safe margins, no text, no logo, no captions, no letters, no watermark", 4500, "zoom-out", "fade"],
] as const;

let queues: BullQueueBroker | undefined;

async function main() {
  const account = await db.socialAccount.findFirst({ where: { platform: { equals: "youtube", mode: "insensitive" } }, orderBy: { updatedAt: "desc" } });
  if (!account) throw new Error("YOUTUBE_ACCOUNT_NOT_CONNECTED");
  const userId = account.userId;
  let series = await db.series.findFirst({ where: { userId, name: SERIES_NAME } });
  series ??= await db.series.create({ data: { userId, name: SERIES_NAME, description: "Surprising biology and animal intelligence explained through cinematic short videos.", niche: "animal science / surprising biology", language: "English", targetDuration: 45, aspectRatio: "9:16", visualStyle: "cinematic underwater natural history, scientifically plausible, vivid macro detail", voiceId: "narrator-male-warm", musicMode: "none", automationEnabled: false, generationFrequency: "manual", autoPublish: false } });
  const existing = await db.videoProject.findFirst({ where: { seriesId: series.id, title: VIDEO_TITLE } });
  if (existing) { console.log(JSON.stringify({ ok: true, reused: true, seriesId: series.id, videoProjectId: existing.id, status: existing.status }, null, 2)); return; }

  const script = scenes.map((scene) => scene[0]).join(" ");
  const project = await db.$transaction(async (tx) => {
    const video = await tx.videoProject.create({ data: { seriesId: series.id, title: VIDEO_TITLE, topic: "How octopus arms sense chemicals and coordinate semi-independently", hook: scenes[0][0], script, duration: 45, status: "SCRIPT_READY", currentStage: "SCENES", progress: 30 } });
    await tx.topicHistory.create({ data: { seriesId: series.id, videoProjectId: video.id, revision: video.revision, title: "How Octopus Arms Taste and Coordinate", angle: "Octopus arms feel, taste, and act locally through distributed nerve cords while the animal keeps them coordinated.", summary: "A careful look at distributed sensing and local control in octopus arms." } });
    await tx.scene.createMany({ data: scenes.map((scene, sceneIndex) => ({ videoProjectId: video.id, revision: video.revision, sceneIndex, narration: scene[0], visualPrompt: scene[1], durationMs: scene[2], motion: scene[3], transition: scene[4] })) });
    await tx.pipelineEvent.createMany({ data: [{ videoProjectId: video.id, stage: "TOPIC", eventType: "topic.completed", progress: 10, message: "Animal science topic prepared by DeepSeek Flash" }, { videoProjectId: video.id, stage: "SCRIPT", eventType: "script.completed", progress: 25, message: "45s narration prepared by DeepSeek Flash" }, { videoProjectId: video.id, stage: "SCENES", eventType: "scene-plan.completed", progress: 30, message: `${scenes.length} scenes ready` }] });
    return video;
  });

  queues = new BullQueueBroker(getConfig().REDIS_URL);
  const storage = createConfiguredStorage();
  const voices = new VoiceGenerationService(queues);
  const visuals = new VisualGenerationService(queues, storage, (data) => voices.start(data.userId, data.videoProjectId));
  await visuals.start(userId, project.id);
  console.log(JSON.stringify({ ok: true, model: "opencode/deepseek-v4-flash-free", seriesId: series.id, videoProjectId: project.id, title: project.title, niche: series.niche, status: "GENERATING_VISUALS", autoPublish: false }, null, 2));
}

void main().catch((error) => { console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) })); process.exitCode = 1; }).finally(async () => { await queues?.close(); await db.$disconnect(); });
