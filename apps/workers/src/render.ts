import "./env";
import { getConfig } from "@faceless/config";
import { createConfiguredStorage, PrismaFfmpegRenderWorker, type RenderJobData } from "@faceless/pipeline";
import { createWorker } from "@faceless/queue";
import { logger } from "@faceless/shared";

const config = getConfig();
const processor = new PrismaFfmpegRenderWorker(createConfiguredStorage());
const worker = createWorker("render", async (job) => {
  logger.info({ domain: "render", jobId: job.id, jobName: job.name }, "job.start");
  const result = await processor.process(job.data as RenderJobData);
  logger.info({ domain: "render", jobId: job.id, jobName: job.name }, "job.complete");
  return result;
}, config.RENDER_WORKER_CONCURRENCY, config.REDIS_URL);

worker.on("failed", (job, error) => {
  const attemptCount = job?.attemptsMade ?? 1;
  const exhausted = attemptCount >= Number(job?.opts.attempts ?? 3);
  logger.error({ domain: "render", jobId: job?.id, attemptCount, exhausted, error: error.message }, "job.failure");
  if (job) void processor.fail(job.data as RenderJobData, error, attemptCount, exhausted).catch((failure) => logger.error({ error: String(failure), jobId: job.id }, "render.failure_persistence_failed"));
});
logger.info({ domain: "render", queue: "render-queue", redisUrl: config.REDIS_URL, concurrency: config.RENDER_WORKER_CONCURRENCY }, "worker.startup");
