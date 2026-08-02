import "./env";
import { getConfig } from "@faceless/config";
import { createConfiguredStorage, createGenerationRouter, GenerationJobProcessor, VisualGenerationService, VisualJobProcessor, VoiceJobProcessor, type GenerationJobData, type VisualJobData, type VoiceJobData } from "@faceless/pipeline";
import { BullQueueBroker, createWorker } from "@faceless/queue";
import { logger } from "@faceless/shared";

const config = getConfig();
const queues = new BullQueueBroker(config.REDIS_URL);
const storage = createConfiguredStorage();
const router = createGenerationRouter();
const visuals = new VisualGenerationService(queues, storage);
const processor = new GenerationJobProcessor(router, queues, (data, reuseUnchanged) => visuals.start(data.userId, data.videoProjectId, { reuseUnchanged }).then(() => undefined));
const visualProcessor = new VisualJobProcessor(router, storage);
const voiceProcessor = new VoiceJobProcessor(router, storage);
const worker = createWorker("generation", async (job) => {
  logger.info({ domain: "generation", jobId: job.id, jobName: job.name }, "job.start");
  const result = job.name === "generate-visual"
    ? await visualProcessor.process(job.data as VisualJobData)
    : job.name === "generate-voice"
      ? await voiceProcessor.process(job.data as VoiceJobData)
      : await processor.process(job.name, job.data as GenerationJobData);
  logger.info({ domain: "generation", jobId: job.id, jobName: job.name }, "job.complete");
  return result;
}, config.GENERATION_WORKER_CONCURRENCY, config.REDIS_URL);
worker.on("failed", (job, error) => logger.error({ domain: "generation", jobId: job?.id, error: error.message }, "job.failure"));
logger.info({ domain: "generation", concurrency: config.GENERATION_WORKER_CONCURRENCY }, "worker.startup");
