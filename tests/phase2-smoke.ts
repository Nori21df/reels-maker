import "../apps/workers/src/env";
import { db } from "@faceless/db";
import { createGenerationRouter, GenerationJobProcessor, VideoGenerationService } from "@faceless/pipeline";
import { MemoryQueueBroker } from "@faceless/queue";

const email = "phase2-smoke@faceless.local";

async function main() {
  await db.user.deleteMany({ where: { email } });
  const user = await db.user.create({ data: { email, name: "Phase 2 Smoke" } });
  try {
    const series = await db.series.create({ data: {
      userId: user.id,
      name: "Phase 2 Smoke Series",
      description: "An isolated series used to verify the complete script generation lifecycle.",
      niche: "practical science",
      language: "English",
      targetDuration: 45,
      visualStyle: "cinematic scientific illustration",
      voiceId: "mock-voice",
      musicMode: "ambient",
    } });
    const queue = new MemoryQueueBroker();
    const service = new VideoGenerationService(queue);
    const processor = new GenerationJobProcessor(createGenerationRouter(), queue);
    const project = await service.start(user.id, series.id);
    await processor.process("generate-topic", { videoProjectId: project.id, revision: 1, userId: user.id });
    await processor.process("generate-script", { videoProjectId: project.id, revision: 1, userId: user.id });
    await processor.process("generate-scenes", { videoProjectId: project.id, revision: 1, userId: user.id });

    await service.regenerateScene(user.id, project.id, 0);
    await processor.process("regenerate-scene", { videoProjectId: project.id, revision: 2, userId: user.id, sceneIndex: 0 });
    await service.regenerateScript(user.id, project.id);
    await processor.process("generate-script", { videoProjectId: project.id, revision: 3, userId: user.id });
    await processor.process("generate-scenes", { videoProjectId: project.id, revision: 3, userId: user.id });
    await service.regenerateTopic(user.id, project.id);
    await processor.process("generate-topic", { videoProjectId: project.id, revision: 4, userId: user.id });
    await processor.process("generate-script", { videoProjectId: project.id, revision: 4, userId: user.id });
    await processor.process("generate-scenes", { videoProjectId: project.id, revision: 4, userId: user.id });

    const eventCountBeforeReplay = await db.pipelineEvent.count({ where: { videoProjectId: project.id } });
    await processor.process("generate-topic", { videoProjectId: project.id, revision: 4, userId: user.id });
    await processor.process("generate-script", { videoProjectId: project.id, revision: 4, userId: user.id });
    await processor.process("generate-scenes", { videoProjectId: project.id, revision: 4, userId: user.id });
    const eventCountAfterReplay = await db.pipelineEvent.count({ where: { videoProjectId: project.id } });

    const completed = await db.videoProject.findUniqueOrThrow({ where: { id: project.id }, include: { scenes: { where: { revision: 4 } }, topicHistory: true, events: true, usage: true } });
    if (completed.status !== "SCRIPT_READY" || completed.revision !== 4 || !completed.script || completed.scenes.length < 2 || completed.topicHistory.length !== 4 || eventCountAfterReplay !== eventCountBeforeReplay) throw new Error("Phase 2 lifecycle, regeneration, or idempotent replay failed");
    console.log(JSON.stringify({ status: completed.status, revision: completed.revision, scenes: completed.scenes.length, topicRevisions: completed.topicHistory.length, events: completed.events.length, usageRecords: completed.usage.length }));
  } finally {
    await db.user.delete({ where: { id: user.id } });
  }
}

main().finally(() => db.$disconnect());
