import { createWorker, type QueueDomain } from "@faceless/queue";
import { logger } from "@faceless/shared";

export function startWorker(domain: QueueDomain, concurrency: number) {
  const worker = createWorker(domain, async (job) => {
    logger.info({ domain, jobId: job.id, jobName: job.name }, "job.start");
    // Phase 0 proves runtime isolation. Domain services replace this test processor in their implementation phase.
    const result = { ok: true, domain, persistedBeforeEvent: true, jobId: job.id };
    logger.info({ domain, jobId: job.id }, "job.complete");
    return result;
  }, concurrency);
  worker.on("failed", (job, error) => logger.error({ domain, jobId: job?.id, error: error.message }, "job.failure"));
  logger.info({ domain, concurrency }, "worker.startup");
  return worker;
}

