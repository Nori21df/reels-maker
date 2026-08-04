import "./env";
import { UnrecoverableError } from "bullmq";
import { getConfig } from "@faceless/config";
import { createConfiguredStorage, createConfiguredSubtitleAlignmentProvider, createGenerationRouter, createVideoRenderService, GenerationJobProcessor, subtitlePresetVersion, SubtitleGenerationService, SubtitleJobProcessor, VisualGenerationService, VisualJobProcessor, VoiceGenerationService, VoiceJobProcessor, type GenerationJobData, type SubtitleJobData, type VisualJobData, type VoiceJobData } from "@faceless/pipeline";
import { BullQueueBroker, createWorker } from "@faceless/queue";
import { DomainError, logger, normalizeProviderError } from "@faceless/shared";

const config = getConfig();
const queues = new BullQueueBroker(config.REDIS_URL);
const storage = createConfiguredStorage();
const router = createGenerationRouter();
const voices = new VoiceGenerationService(queues);
const startVoice = (data: { videoProjectId: string; userId: string }) => voices.start(data.userId, data.videoProjectId);
const visuals = new VisualGenerationService(queues, storage, startVoice);
const subtitles = new SubtitleGenerationService(queues);
const renders = createVideoRenderService(queues);
const processor = new GenerationJobProcessor(router, queues, (data, reuseUnchanged) => visuals.start(data.userId, data.videoProjectId, { reuseUnchanged }).then(() => undefined));
const visualProcessor = new VisualJobProcessor(router, storage, startVoice);
const voiceProcessor = new VoiceJobProcessor(router, storage, (data) => subtitles.start(data.userId, data.videoProjectId));
const subtitleProcessor = new SubtitleJobProcessor(createConfiguredSubtitleAlignmentProvider(), storage);
const worker = createWorker("generation", async (job) => {
  try {
    logger.info({ domain: "generation", jobId: job.id, jobName: job.name }, "job.start");
    const result = job.name === "generate-visual"
      ? await visualProcessor.process(job.data as VisualJobData)
      : job.name === "generate-voice"
        ? await voiceProcessor.process(job.data as VoiceJobData)
        : job.name === "generate-subtitles"
          ? await subtitleProcessor.process(job.data as SubtitleJobData).then(async (result) => { const data = job.data as SubtitleJobData; await renders.start(data.userId, data.videoProjectId); return result; })
        : await processor.process(job.name, job.data as GenerationJobData);
    logger.info({ domain: "generation", jobId: job.id, jobName: job.name }, "job.complete");
    void result;
    return undefined;
  } catch (error) {
    const normalized = normalizeProviderError(error);
    const details = error instanceof DomainError ? error.details ?? {} : {};
    const provider = typeof details.provider === "string" ? details.provider : normalized.provider;
    logger.warn({
      domain: "generation",
      jobId: job.id,
      jobName: job.name,
      ...(provider ? { provider } : {}),
      attempt: job.attemptsMade + 1,
      ...(normalized.status !== undefined ? { status: normalized.status } : {}),
      code: normalized.code,
      message: normalized.message,
      retryable: normalized.retryable,
    }, "job.failed");
    if (error instanceof DomainError && error.kind === "permanent") throw new UnrecoverableError(normalized.message);
    throw error instanceof Error ? error : new Error(normalized.message);
  }
}, config.GENERATION_WORKER_CONCURRENCY, config.REDIS_URL);
worker.on("failed", (job, error) => {
  const normalized = normalizeProviderError(error);
  const details = error instanceof DomainError ? error.details ?? {} : {};
  const provider = typeof details.provider === "string" ? details.provider : normalized.provider;
  logger.error({
    domain: "generation",
    jobId: job?.id,
    jobName: job?.name,
    ...(provider ? { provider } : {}),
    ...(normalized.status !== undefined ? { status: normalized.status } : {}),
    code: normalized.code,
    error: normalized.message,
    retryable: normalized.retryable,
  }, "job.failure");
});
logger.info({ domain: "generation", queue: "generation-queue-v2", redisUrl: config.REDIS_URL, concurrency: config.GENERATION_WORKER_CONCURRENCY, subtitlePreset: subtitlePresetVersion }, "worker.startup");
