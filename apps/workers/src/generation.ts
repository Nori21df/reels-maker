import "./env";
import { getConfig } from "@faceless/config";
import { createGenerationRouter, GenerationJobProcessor, type GenerationJobData } from "@faceless/pipeline";
import { BullQueueBroker, createWorker } from "@faceless/queue";
import { logger } from "@faceless/shared";

const config = getConfig();
const processor = new GenerationJobProcessor(createGenerationRouter(), new BullQueueBroker(config.REDIS_URL));
const worker = createWorker("generation", async (job) => {
  logger.info({ domain: "generation", jobId: job.id, jobName: job.name }, "job.start");
  const result = await processor.process(job.name, job.data as GenerationJobData);
  logger.info({ domain: "generation", jobId: job.id, jobName: job.name }, "job.complete");
  return result;
}, config.GENERATION_WORKER_CONCURRENCY, config.REDIS_URL);
worker.on("failed", (job, error) => logger.error({ domain: "generation", jobId: job?.id, error: error.message }, "job.failure"));
logger.info({ domain: "generation", concurrency: config.GENERATION_WORKER_CONCURRENCY }, "worker.startup");
