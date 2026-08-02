import { Prisma } from "@faceless/prisma-phase4";
import {
  AIRouter,
  AIProviderRegistry,
  CircuitBreaker,
  CloudflareFluxImageProvider,
  DeterministicGenerationProvider,
  DeterministicImageProvider,
  DeterministicTTSProvider,
  MemoryQuotaTracker,
  OpenAIResponsesProvider,
  OpenRouterGenerationProvider,
  OpenAITTSProvider,
  OmniVoiceLocalTTSProvider,
  buildScenePrompt,
  buildScriptPrompt,
  buildTopicPrompt,
  sceneOutputSchema,
  scenePlanOutputSchema,
  scriptOutputSchema,
  topicOutputSchema,
  type SceneOutput,
  type ScriptOutput,
  type TopicOutput,
} from "@faceless/ai";
import { getConfig } from "@faceless/config";
import { db, PrismaUsageLedger } from "@faceless/db";
import type { QueueBroker } from "@faceless/queue";
import { publishVideoEvent } from "@faceless/queue";
import { DomainError, logger, type PipelineEvent } from "@faceless/shared";

export type GenerationJobData = { videoProjectId: string; revision: number; userId: string; sceneIndex?: number };

function contextFromSeries(series: { name: string; description: string; niche: string; language: string; targetDuration: number; visualStyle: string }) {
  return { name: series.name, description: series.description, niche: series.niche, language: series.language, targetDuration: series.targetDuration, visualStyle: series.visualStyle };
}

function mapEvent(row: { id: string; videoProjectId: string; stage: string; eventType: string; progress: number; message: string | null; metadata: Prisma.JsonValue | null; createdAt: Date }): PipelineEvent {
  return { id: row.id, videoProjectId: row.videoProjectId, stage: row.stage, type: row.eventType, progress: row.progress, message: row.message ?? undefined, metadata: row.metadata as Record<string, unknown> | undefined, createdAt: row.createdAt };
}

async function publish(event: PipelineEvent) {
  try { await publishVideoEvent(event.videoProjectId, event); }
  catch (error) { logger.warn({ videoProjectId: event.videoProjectId, error: String(error) }, "generation.event.publish_failed"); }
}

export function createGenerationRouter() {
  const config = getConfig();
  const registry = new AIProviderRegistry();
  if (config.AI_LLM_PROVIDER === "openai") {
    if (!config.OPENAI_API_KEY) throw new DomainError("OPENAI_API_KEY_REQUIRED", "AI_LLM_PROVIDER=openai requires OPENAI_API_KEY");
    registry.register({
      provider: new OpenAIResponsesProvider(config.OPENAI_API_KEY, config.OPENAI_MODEL, config.OPENAI_INPUT_COST_PER_MILLION, config.OPENAI_OUTPUT_COST_PER_MILLION),
      enabled: true,
      priority: 1,
      models: [config.OPENAI_MODEL],
    });
  } else if (config.AI_LLM_PROVIDER === "openrouter") {
    if (!config.OPENROUTER_API_KEY) throw new DomainError("OPENROUTER_API_KEY_REQUIRED", "AI_LLM_PROVIDER=openrouter requires OPENROUTER_API_KEY");
    registry.register({ provider: new OpenRouterGenerationProvider(config.OPENROUTER_API_KEY, config.OPENROUTER_MODEL), enabled: true, priority: 1, models: [config.OPENROUTER_MODEL] });
    registry.register({ provider: new DeterministicGenerationProvider(), enabled: true, priority: 2, models: ["mock-structured-v2"] });
  } else {
    registry.register({ provider: new DeterministicGenerationProvider(), enabled: true, priority: 1, models: ["mock-structured-v2"] });
  }
  if (config.AI_IMAGE_PROVIDER === "cloudflare") {
    if (!config.CLOUDFLARE_ACCOUNT_ID || !config.CLOUDFLARE_API_KEY) throw new DomainError("CLOUDFLARE_IMAGE_CONFIG_REQUIRED", "AI_IMAGE_PROVIDER=cloudflare requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_KEY");
    registry.register({
      provider: new CloudflareFluxImageProvider(config.CLOUDFLARE_ACCOUNT_ID, config.CLOUDFLARE_API_KEY, config.CLOUDFLARE_IMAGE_MODEL, config.CLOUDFLARE_IMAGE_STEPS),
      enabled: true,
      priority: 1,
      models: [config.CLOUDFLARE_IMAGE_MODEL],
    });
  } else {
    registry.register({ provider: new DeterministicImageProvider(), enabled: true, priority: 1, models: ["mock-portrait-v1"] });
  }
  if (config.AI_TTS_PROVIDER === "openai") {
    if (!config.OPENAI_API_KEY) throw new DomainError("OPENAI_API_KEY_REQUIRED", "AI_TTS_PROVIDER=openai requires OPENAI_API_KEY");
    registry.register({ provider: new OpenAITTSProvider(config.OPENAI_API_KEY, config.OPENAI_TTS_MODEL), enabled: true, priority: 1, models: [config.OPENAI_TTS_MODEL] });
  } else if (config.AI_TTS_PROVIDER === "omnivoice-local") {
    registry.register({ provider: new OmniVoiceLocalTTSProvider(config.OMNIVOICE_TTS_URL, config.OMNIVOICE_TTS_MODEL), enabled: true, priority: 1, models: [config.OMNIVOICE_TTS_MODEL] });
  } else {
    registry.register({ provider: new DeterministicTTSProvider(), enabled: true, priority: 1, models: ["mock-narrator-v1"] });
  }
  return new AIRouter(registry, new CircuitBreaker(), new MemoryQuotaTracker(), new PrismaUsageLedger());
}

export class VideoGenerationService {
  constructor(private readonly queues: QueueBroker) {}

  async start(userId: string, seriesId: string) {
    const series = await db.series.findFirst({ where: { id: seriesId, userId } });
    if (!series) throw new DomainError("SERIES_NOT_FOUND", "Series was not found");
    if (series.status === "PAUSED") throw new DomainError("SERIES_PAUSED", "Resume this series before generating a video");
    const result = await db.$transaction(async (tx) => {
      const project = await tx.videoProject.create({ data: { seriesId, status: "GENERATING_TOPIC", currentStage: "TOPIC", progress: 5 } });
      const event = await tx.pipelineEvent.create({ data: { videoProjectId: project.id, stage: "TOPIC", eventType: "generation.started", progress: 5, message: "Topic generation queued", metadata: { revision: project.revision } } });
      return { project, event: mapEvent(event) };
    });
    await publish(result.event);
    await this.queues.enqueue("generation", { id: `topic:${result.project.id}:${result.project.revision}`, name: "generate-topic", data: { videoProjectId: result.project.id, revision: result.project.revision, userId }, attempts: 3 });
    return result.project;
  }

  async regenerateTopic(userId: string, videoProjectId: string) {
    const result = await db.$transaction(async (tx) => {
      const project = await tx.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } } });
      if (!project) throw new DomainError("VIDEO_NOT_FOUND", "Video was not found");
      const revision = project.revision + 1;
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { revision, title: "Untitled video", topic: null, hook: null, script: null, duration: null, status: "GENERATING_TOPIC", currentStage: "TOPIC", progress: 5, errorCode: null, errorMessage: null } });
      const event = await tx.pipelineEvent.create({ data: { videoProjectId, stage: "TOPIC", eventType: "topic.regeneration-started", progress: 5, metadata: { revision } } });
      return { project: updated, event: mapEvent(event) };
    });
    await publish(result.event);
    await this.queues.enqueue("generation", { id: `topic:${videoProjectId}:${result.project.revision}`, name: "generate-topic", data: { videoProjectId, revision: result.project.revision, userId }, attempts: 3 });
    return result.project;
  }

  async regenerateScript(userId: string, videoProjectId: string) {
    const result = await db.$transaction(async (tx) => {
      const project = await tx.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } }, include: { topicHistory: { orderBy: { revision: "desc" }, take: 1 } } });
      if (!project || !project.topicHistory[0]) throw new DomainError("VIDEO_TOPIC_REQUIRED", "Generate a topic before regenerating the script");
      const revision = project.revision + 1;
      await tx.topicHistory.create({ data: { seriesId: project.seriesId, videoProjectId, revision, title: project.topicHistory[0].title, angle: project.topicHistory[0].angle, summary: project.topicHistory[0].summary } });
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { revision, hook: null, script: null, duration: null, status: "GENERATING_SCRIPT", currentStage: "SCRIPT", progress: 15, errorCode: null, errorMessage: null } });
      const event = await tx.pipelineEvent.create({ data: { videoProjectId, stage: "SCRIPT", eventType: "script.regeneration-started", progress: 15, metadata: { revision } } });
      return { project: updated, event: mapEvent(event) };
    });
    await publish(result.event);
    await this.queues.enqueue("generation", { id: `script:${videoProjectId}:${result.project.revision}`, name: "generate-script", data: { videoProjectId, revision: result.project.revision, userId }, attempts: 3 });
    return result.project;
  }

  async regenerateScene(userId: string, videoProjectId: string, sceneIndex: number) {
    const result = await db.$transaction(async (tx) => {
      const project = await tx.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } } });
      if (!project?.script) throw new DomainError("VIDEO_SCRIPT_REQUIRED", "Generate a script before regenerating a scene");
      const priorScenes = await tx.scene.findMany({ where: { videoProjectId, revision: project.revision }, orderBy: { sceneIndex: "asc" } });
      if (!priorScenes.some((scene) => scene.sceneIndex === sceneIndex)) throw new DomainError("SCENE_NOT_FOUND", "Scene was not found");
      const revision = project.revision + 1;
      const topic = await tx.topicHistory.findUnique({ where: { videoProjectId_revision: { videoProjectId, revision: project.revision } } });
      if (topic) await tx.topicHistory.create({ data: { seriesId: project.seriesId, videoProjectId, revision, title: topic.title, angle: topic.angle, summary: topic.summary } });
      await tx.scene.createMany({ data: priorScenes.filter((scene) => scene.sceneIndex !== sceneIndex).map((scene) => ({ videoProjectId, revision, sceneIndex: scene.sceneIndex, narration: scene.narration, visualPrompt: scene.visualPrompt, durationMs: scene.durationMs })) });
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { revision, status: "GENERATING_SCENES", currentStage: `SCENE_${sceneIndex + 1}`, progress: 25, errorCode: null, errorMessage: null } });
      const event = await tx.pipelineEvent.create({ data: { videoProjectId, stage: "SCENES", eventType: "scene.regeneration-started", progress: 25, metadata: { revision, sceneIndex } } });
      return { project: updated, event: mapEvent(event) };
    });
    await publish(result.event);
    await this.queues.enqueue("generation", { id: `scene:${videoProjectId}:${result.project.revision}:${sceneIndex}`, name: "regenerate-scene", data: { videoProjectId, revision: result.project.revision, userId, sceneIndex }, attempts: 3 });
    return result.project;
  }
}

export class GenerationJobProcessor {
  constructor(private readonly router: AIRouter, private readonly queues: QueueBroker, private readonly onScenePlanReady?: (data: GenerationJobData, reuseUnchangedVisuals: boolean) => Promise<void>) {}

  async process(name: string, data: GenerationJobData) {
    try {
      if (name === "generate-topic") return await this.topic(data);
      if (name === "generate-script") return await this.script(data);
      if (name === "generate-scenes") return await this.scenes(data);
      if (name === "regenerate-scene") return await this.singleScene(data);
      throw new DomainError("UNKNOWN_GENERATION_JOB", name);
    } catch (error) {
      await this.fail(data, error);
      throw error;
    }
  }

  private async project(data: GenerationJobData) {
    const project = await db.videoProject.findUnique({ where: { id: data.videoProjectId }, include: { series: true } });
    if (!project) throw new DomainError("VIDEO_NOT_FOUND", "Video was not found");
    if (project.revision !== data.revision) throw new DomainError("STALE_REVISION", "Generation result belongs to a stale revision");
    return project;
  }

  private async topic(data: GenerationJobData) {
    const project = await this.project(data);
    const existingTopic = await db.topicHistory.findUnique({ where: { videoProjectId_revision: { videoProjectId: project.id, revision: data.revision } } });
    if (existingTopic && project.currentStage !== "TOPIC") {
      await this.queues.enqueue("generation", { id: `script:${project.id}:${data.revision}`, name: "generate-script", data, attempts: 3 });
      return topicOutputSchema.parse(existingTopic);
    }
    const history = await db.topicHistory.findMany({ where: { seriesId: project.seriesId, NOT: { videoProjectId: project.id, revision: data.revision } }, select: { title: true, angle: true, summary: true }, orderBy: { createdAt: "desc" }, take: 20 });
    const series = contextFromSeries(project.series);
    const result = await this.router.execute<TopicOutput>({ task: "topic-generation", userId: data.userId, seriesId: project.seriesId, videoProjectId: project.id, input: { series, previousTopics: history, prompt: buildTopicPrompt(series, history) } });
    const topic = topicOutputSchema.parse(result.output);
    const saved = await db.$transaction(async (tx) => {
      const fresh = await tx.videoProject.findUniqueOrThrow({ where: { id: project.id } });
      if (fresh.revision !== data.revision) throw new DomainError("STALE_REVISION", "Topic result is stale");
      await tx.topicHistory.upsert({ where: { videoProjectId_revision: { videoProjectId: project.id, revision: data.revision } }, create: { seriesId: project.seriesId, videoProjectId: project.id, revision: data.revision, ...topic }, update: topic });
      await tx.videoProject.update({ where: { id: project.id }, data: { title: topic.title, topic: topic.summary, status: "GENERATING_SCRIPT", currentStage: "SCRIPT", progress: 15 } });
      return mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId: project.id, stage: "TOPIC", eventType: "topic.completed", progress: 15, message: topic.title, metadata: { revision: data.revision, angle: topic.angle } } }));
    });
    await publish(saved);
    await this.queues.enqueue("generation", { id: `script:${project.id}:${data.revision}`, name: "generate-script", data, attempts: 3 });
    return topic;
  }

  private async script(data: GenerationJobData) {
    const project = await this.project(data);
    if (project.script && project.hook && project.duration && project.currentStage !== "SCRIPT") {
      await this.queues.enqueue("generation", { id: `scenes:${project.id}:${data.revision}`, name: "generate-scenes", data, attempts: 3 });
      return scriptOutputSchema.parse({ title: project.title, hook: project.hook, narration: project.script, estimatedDuration: project.duration });
    }
    const topic = await db.topicHistory.findUnique({ where: { videoProjectId_revision: { videoProjectId: project.id, revision: data.revision } } });
    if (!topic) throw new DomainError("TOPIC_NOT_FOUND", "Topic is missing for this revision");
    const series = contextFromSeries(project.series);
    const topicInput = topicOutputSchema.parse(topic);
    const result = await this.router.execute<ScriptOutput>({ task: "script-generation", userId: data.userId, seriesId: project.seriesId, videoProjectId: project.id, input: { series, topic: topicInput, prompt: buildScriptPrompt(series, topicInput) } });
    const script = scriptOutputSchema.parse(result.output);
    const saved = await db.$transaction(async (tx) => {
      const fresh = await tx.videoProject.findUniqueOrThrow({ where: { id: project.id } });
      if (fresh.revision !== data.revision) throw new DomainError("STALE_REVISION", "Script result is stale");
      await tx.videoProject.update({ where: { id: project.id }, data: { title: script.title, hook: script.hook, script: script.narration, duration: script.estimatedDuration, status: "GENERATING_SCENES", currentStage: "SCENES", progress: 25 } });
      return mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId: project.id, stage: "SCRIPT", eventType: "script.completed", progress: 25, metadata: { revision: data.revision, estimatedDuration: script.estimatedDuration } } }));
    });
    await publish(saved);
    await this.queues.enqueue("generation", { id: `scenes:${project.id}:${data.revision}`, name: "generate-scenes", data, attempts: 3 });
    return script;
  }

  private async scenes(data: GenerationJobData) {
    const project = await this.project(data);
    const existingPlan = await db.scene.findMany({ where: { videoProjectId: project.id, revision: data.revision }, orderBy: { sceneIndex: "asc" } });
    if (existingPlan.length && ["SCRIPT_READY", "GENERATING_VISUALS", "VISUALS_READY", "GENERATING_VOICE", "VOICE_READY", "GENERATING_SUBTITLES", "SUBTITLES_READY"].includes(project.status)) {
      await this.onScenePlanReady?.(data, false);
      return scenePlanOutputSchema.parse({ scenes: existingPlan.map((scene) => ({ narration: scene.narration, visualPrompt: scene.visualPrompt, duration: Math.round(scene.durationMs / 1000) })) });
    }
    const script = scriptOutputSchema.parse({ title: project.title, hook: project.hook, narration: project.script, estimatedDuration: project.duration });
    const series = contextFromSeries(project.series);
    const result = await this.router.execute({ task: "scene-generation", userId: data.userId, seriesId: project.seriesId, videoProjectId: project.id, input: { series, script, mode: "plan", prompt: buildScenePrompt(series, script) } });
    const plan = scenePlanOutputSchema.parse(result.output);
    const saved = await db.$transaction(async (tx) => {
      const fresh = await tx.videoProject.findUniqueOrThrow({ where: { id: project.id } });
      if (fresh.revision !== data.revision) throw new DomainError("STALE_REVISION", "Scene plan is stale");
      await tx.scene.deleteMany({ where: { videoProjectId: project.id, revision: data.revision } });
      await tx.scene.createMany({ data: plan.scenes.map((scene, sceneIndex) => ({ videoProjectId: project.id, revision: data.revision, sceneIndex, narration: scene.narration, visualPrompt: scene.visualPrompt, durationMs: scene.duration * 1000 })) });
      await tx.videoProject.update({ where: { id: project.id }, data: { status: "SCRIPT_READY", currentStage: "SCRIPT_READY", progress: 35, errorCode: null, errorMessage: null } });
      return mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId: project.id, stage: "SCENES", eventType: "scene-plan.completed", progress: 35, message: `${plan.scenes.length} scenes ready`, metadata: { revision: data.revision, sceneCount: plan.scenes.length } } }));
    });
    await publish(saved);
    await this.onScenePlanReady?.(data, false);
    return plan;
  }

  private async singleScene(data: GenerationJobData) {
    if (data.sceneIndex === undefined) throw new DomainError("SCENE_INDEX_REQUIRED", "Scene index is required");
    const project = await this.project(data);
    const existing = await db.scene.findMany({ where: { videoProjectId: project.id, revision: data.revision }, orderBy: { sceneIndex: "asc" } });
    const completed = existing.find((scene) => scene.sceneIndex === data.sceneIndex);
    if (completed && ["SCRIPT_READY", "GENERATING_VISUALS", "VISUALS_READY", "GENERATING_VOICE", "VOICE_READY", "GENERATING_SUBTITLES", "SUBTITLES_READY"].includes(project.status)) {
      await this.onScenePlanReady?.(data, true);
      return sceneOutputSchema.parse({ narration: completed.narration, visualPrompt: completed.visualPrompt, duration: Math.round(completed.durationMs / 1000) });
    }
    const script = scriptOutputSchema.parse({ title: project.title, hook: project.hook, narration: project.script, estimatedDuration: project.duration });
    const series = contextFromSeries(project.series);
    const existingOutput = existing.map((scene) => ({ narration: scene.narration, visualPrompt: scene.visualPrompt, duration: Math.round(scene.durationMs / 1000) }));
    const result = await this.router.execute<SceneOutput>({ task: "scene-generation", userId: data.userId, seriesId: project.seriesId, videoProjectId: project.id, input: { series, script, mode: "single", sceneIndex: data.sceneIndex, existingScenes: existingOutput, prompt: buildScenePrompt(series, script, data.sceneIndex, existingOutput) } });
    const scene = sceneOutputSchema.parse(result.output);
    const saved = await db.$transaction(async (tx) => {
      const fresh = await tx.videoProject.findUniqueOrThrow({ where: { id: project.id } });
      if (fresh.revision !== data.revision) throw new DomainError("STALE_REVISION", "Scene result is stale");
      await tx.scene.upsert({ where: { videoProjectId_revision_sceneIndex: { videoProjectId: project.id, revision: data.revision, sceneIndex: data.sceneIndex! } }, create: { videoProjectId: project.id, revision: data.revision, sceneIndex: data.sceneIndex!, narration: scene.narration, visualPrompt: scene.visualPrompt, durationMs: scene.duration * 1000 }, update: { narration: scene.narration, visualPrompt: scene.visualPrompt, durationMs: scene.duration * 1000 } });
      const completePlan = await tx.scene.findMany({ where: { videoProjectId: project.id, revision: data.revision }, orderBy: { sceneIndex: "asc" } });
      await tx.videoProject.update({ where: { id: project.id }, data: { script: completePlan.map((item) => item.narration).join(" "), duration: Math.round(completePlan.reduce((sum, item) => sum + item.durationMs, 0) / 1_000), status: "SCRIPT_READY", currentStage: "SCRIPT_READY", progress: 35 } });
      return mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId: project.id, stage: "SCENES", eventType: "scene.regenerated", progress: 35, metadata: { revision: data.revision, sceneIndex: data.sceneIndex } } }));
    });
    await publish(saved);
    await this.onScenePlanReady?.(data, true);
    return scene;
  }

  private async fail(data: GenerationJobData, error: unknown) {
    if (error instanceof DomainError && error.code === "STALE_REVISION") return;
    const message = error instanceof Error ? error.message : String(error);
    const code = error instanceof DomainError ? error.code : "GENERATION_FAILED";
    const event = await db.$transaction(async (tx) => {
      const updated = await tx.videoProject.updateMany({ where: { id: data.videoProjectId, revision: data.revision }, data: { status: "FAILED", currentStage: "FAILED", errorCode: code, errorMessage: message } });
      if (!updated.count) return null;
      return mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId: data.videoProjectId, stage: "GENERATION", eventType: "generation.failed", progress: 0, message, metadata: { revision: data.revision, code } } }));
    });
    if (event) await publish(event);
  }
}
