import { Prisma, PrismaClient } from "@faceless/prisma-phase3";
import type { PipelineEvent, UsageInput, UsageLedger } from "@faceless/shared";

const globalDb = globalThis as unknown as { prisma?: PrismaClient };
export const db = globalDb.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") globalDb.prisma = db;

export async function checkDatabase(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Database health check timed out")), 3_000); });
  try { await Promise.race([db.$queryRaw`SELECT 1`, timeout]); }
  finally { if (timer) clearTimeout(timer); }
}

export class PrismaUsageLedger implements UsageLedger {
  async record(input: UsageInput) {
    await db.usageRecord.create({
      data: {
        ...input,
        category: input.category as never,
        unit: input.unit as never,
        metadata: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });
  }
}

export interface PipelineEventStore {
  append(event: Omit<PipelineEvent, "id" | "createdAt">): Promise<PipelineEvent>;
  list(videoProjectId: string): Promise<PipelineEvent[]>;
}

export class MemoryPipelineEventStore implements PipelineEventStore {
  readonly events: PipelineEvent[] = [];
  async append(input: Omit<PipelineEvent, "id" | "createdAt">) {
    const event = { ...structuredClone(input), id: `event-${this.events.length + 1}`, createdAt: new Date() };
    this.events.push(event);
    return event;
  }
  async list(videoProjectId: string) { return this.events.filter((event) => event.videoProjectId === videoProjectId); }
}

export class PrismaPipelineEventStore implements PipelineEventStore {
  async append(input: Omit<PipelineEvent, "id" | "createdAt">) {
    const row = await db.pipelineEvent.create({
      data: {
        videoProjectId: input.videoProjectId,
        stage: input.stage,
        eventType: input.type,
        progress: input.progress,
        message: input.message,
        metadata: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });
    return { ...input, id: row.id, createdAt: row.createdAt };
  }
  async list(videoProjectId: string) {
    const rows = await db.pipelineEvent.findMany({ where: { videoProjectId }, orderBy: { createdAt: "asc" } });
    return rows.map((row) => ({
      id: row.id,
      videoProjectId: row.videoProjectId,
      stage: row.stage,
      type: row.eventType,
      progress: row.progress,
      message: row.message ?? undefined,
      metadata: row.metadata as Record<string, unknown> | undefined,
      createdAt: row.createdAt,
    }));
  }
}

export * from "./series";
