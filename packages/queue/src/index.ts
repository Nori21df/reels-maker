import { Queue, Worker, type JobsOptions, type Processor } from "bullmq";
import IORedis from "ioredis";
import type { RedisOptions } from "ioredis";
import { DomainError, logger } from "@faceless/shared";

export const queueNames = {
  generation: "generation-queue-v2", render: "render-queue", publish: "publish-queue", analytics: "analytics-queue",
  generationDlq: "generation-dlq", renderDlq: "render-dlq", publishDlq: "publish-dlq", analyticsDlq: "analytics-dlq",
} as const;
export type QueueDomain = "generation" | "render" | "publish" | "analytics";
export type QueueJob<T = unknown> = { id: string; name: string; data: T; attempts?: number; backoffMs?: number; delayMs?: number };

export function toBullJobId(id: string) {
  return `faceless_${Buffer.from(id).toString("base64url")}`;
}

export interface QueueBroker {
  enqueue<T>(domain: QueueDomain, job: QueueJob<T>): Promise<boolean>;
  jobs(domain: QueueDomain): QueueJob[];
}

export class MemoryQueueBroker implements QueueBroker {
  private readonly queues = new Map<QueueDomain, Map<string, QueueJob>>();
  async enqueue<T>(domain: QueueDomain, job: QueueJob<T>) {
    const queue = this.queues.get(domain) ?? new Map<string, QueueJob>(); this.queues.set(domain, queue);
    if (queue.has(job.id)) return false;
    queue.set(job.id, structuredClone(job)); return true;
  }
  jobs(domain: QueueDomain) { return [...(this.queues.get(domain)?.values() ?? [])]; }
}

export function redisConnection(url = process.env.REDIS_URL ?? "redis://localhost:6379") {
  // BullMQ relies on blocking Redis commands while workers wait for jobs. A
  // client-level command timeout aborts those legitimate long polls.
  const connection = new IORedis(url, { maxRetriesPerRequest: null, connectTimeout: 2_000 });
  connection.on("error", (error) => logger.warn({ redisUrl: url, error: error.message }, "queue.redis.error"));
  return connection;
}

export function redisCommandConnection(url = process.env.REDIS_URL ?? "redis://localhost:6379") {
  const options: RedisOptions = { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 2_000, retryStrategy: () => null };
  const connection = new IORedis(url, options);
  connection.on("error", (error) => logger.warn({ redisUrl: url, error: error.message }, "queue.redis.error"));
  return connection;
}

export function redisSubscriberConnection(url = process.env.REDIS_URL ?? "redis://localhost:6379") {
  const connection = new IORedis(url, { maxRetriesPerRequest: null, enableReadyCheck: false, autoResubscribe: true });
  connection.on("error", () => undefined);
  return connection;
}

export class BullQueueBroker implements QueueBroker {
  private readonly connection: IORedis;
  private readonly queues: Record<QueueDomain, Queue>;
  constructor(url?: string) {
    this.connection = redisCommandConnection(url);
    this.queues = {
      generation: new Queue(queueNames.generation, { connection: this.connection }),
      render: new Queue(queueNames.render, { connection: this.connection }),
      publish: new Queue(queueNames.publish, { connection: this.connection }),
      analytics: new Queue(queueNames.analytics, { connection: this.connection }),
    };
  }
  async enqueue<T>(domain: QueueDomain, job: QueueJob<T>) {
    const jobId = toBullJobId(job.id);
    try {
      await this.queues[domain].waitUntilReady();
      const existing = await this.queues[domain].getJob(jobId);
      if (existing) {
        if (await existing.getState() !== "failed") { logger.info({ domain, queue: queueNames[domain], jobId }, "queue.enqueue.duplicate"); return false; }
        await existing.remove();
      }
      const options: JobsOptions = { jobId, attempts: job.attempts ?? 3, backoff: { type: "exponential", delay: job.backoffMs ?? 1_000 }, ...(job.delayMs !== undefined ? { delay: job.delayMs } : {}), removeOnComplete: 1000 };
      await this.queues[domain].add(job.name, job.data, options);
      logger.info({ domain, queue: queueNames[domain], jobId, jobName: job.name }, "queue.enqueue.accepted");
      return true;
    } catch (error) {
      logger.error({ domain, queue: queueNames[domain], jobId, jobName: job.name, error: error instanceof Error ? error.message : String(error) }, "queue.enqueue.failed");
      throw new DomainError("QUEUE_UNAVAILABLE", "The job queue is unavailable. Confirm Redis is running and try again.");
    }
  }
  jobs(): QueueJob[] { throw new DomainError("UNSUPPORTED_OPERATION", "Bull broker inspection is async"); }
}

export function createWorker(domain: QueueDomain, processor: Processor, concurrency: number, url?: string) {
  const connection = redisConnection(url);
  return new Worker(queueNames[domain], processor, { connection, concurrency });
}

export async function checkRedis(url = process.env.REDIS_URL ?? "redis://localhost:6379") {
  const connection = new IORedis(url, { lazyConnect: true, enableOfflineQueue: false, connectTimeout: 2_000, retryStrategy: () => null });
  connection.on("error", () => undefined);
  try {
    await connection.connect();
    if ((await connection.ping()) !== "PONG") throw new Error("Unexpected Redis response");
  } finally { connection.disconnect(); }
}

export async function publishVideoEvent(videoProjectId: string, event: unknown, url?: string) {
  const connection = redisCommandConnection(url);
  try { await connection.connect(); await connection.publish(`video:${videoProjectId}:events`, JSON.stringify(event)); }
  finally { connection.disconnect(); }
}
