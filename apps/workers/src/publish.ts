import "./env";
import { UnrecoverableError } from "bullmq";
import { getConfig } from "@faceless/config";
import { createConfiguredSocialProviderRegistry, PublishJobProcessor, PrismaSocialAccountService, type PublishJobData } from "@faceless/pipeline";
import { createWorker } from "@faceless/queue";
import { DomainError, logger, normalizeProviderError } from "@faceless/shared";
import { createConfiguredStorage } from "@faceless/pipeline";

const config = getConfig();
const processor = new PublishJobProcessor(
  createConfiguredSocialProviderRegistry(),
  createConfiguredStorage(),
  new PrismaSocialAccountService(),
  config.YOUTUBE_PRIVACY_STATUS,
);
const worker = createWorker("publish", async (job) => {
  try {
    logger.info({ domain: "publish", jobId: job.id, jobName: job.name }, "job.start");
    const data = job.data as PublishJobData;
    if (data.scheduledAt && new Date(data.scheduledAt).getTime() > Date.now()) {
      logger.info({ domain: "publish", jobId: job.id, scheduledAt: data.scheduledAt }, "job.not_due");
      return undefined;
    }
    const result = await processor.process(data);
    logger.info({ domain: "publish", jobId: job.id, jobName: job.name, externalPostId: result.externalPostId }, "job.complete");
    return result;
  } catch (error) {
    const normalized = normalizeProviderError(error);
    logger.warn({ domain: "publish", jobId: job.id, jobName: job.name, code: normalized.code, message: normalized.message, retryable: normalized.retryable }, "job.failed");
    if (error instanceof DomainError && error.kind === "permanent") throw new UnrecoverableError(normalized.message);
    throw error instanceof Error ? error : new Error(normalized.message);
  }
}, config.PUBLISH_WORKER_CONCURRENCY, config.REDIS_URL);

worker.on("failed", (job, error) => {
  const attemptCount = job?.attemptsMade ?? 1;
  const exhausted = attemptCount >= Number(job?.opts.attempts ?? 3);
  const normalized = normalizeProviderError(error);
  logger.error({ domain: "publish", jobId: job?.id, jobName: job?.name, attemptCount, exhausted, code: normalized.code, error: normalized.message, retryable: normalized.retryable }, "job.failure");
  if (job) void processor.fail(job.data as PublishJobData, error, attemptCount, exhausted).catch((failure) => logger.error({ error: String(failure), jobId: job.id }, "publish.failure_persistence_failed"));
});

logger.info({ domain: "publish", queue: "publish-queue", redisUrl: config.REDIS_URL, concurrency: config.PUBLISH_WORKER_CONCURRENCY, provider: config.SOCIAL_PROVIDER }, "worker.startup");
