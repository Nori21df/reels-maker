import { db } from "@faceless/db";
import type { QueueBroker } from "@faceless/queue";
import { DomainError } from "@faceless/shared";

export const GENERATION_FREQUENCIES = ["manual", "daily", "weekly"] as const;
export type GenerationFrequency = (typeof GENERATION_FREQUENCIES)[number];

export function nextGenerationAt(frequency: GenerationFrequency, from = new Date()) {
  if (frequency === "manual") return null;
  const next = new Date(from); next.setUTCSeconds(0, 0); next.setUTCMinutes(0);
  next.setUTCDate(next.getUTCDate() + (frequency === "daily" ? 1 : 7));
  return next;
}

export class SeriesSchedulingService {
  constructor(private readonly queues: QueueBroker) {}
  async configure(userId: string, seriesId: string, input: { automationEnabled: boolean; generationFrequency: GenerationFrequency }) {
    if (!GENERATION_FREQUENCIES.includes(input.generationFrequency)) throw new DomainError("INVALID_GENERATION_FREQUENCY", "Choose manual, daily, or weekly");
    const series = await db.series.findFirst({ where: { id: seriesId, userId } });
    if (!series) throw new DomainError("SERIES_NOT_FOUND", "Series was not found");
    const enabled = input.automationEnabled && input.generationFrequency !== "manual";
    return db.series.update({ where: { id: seriesId }, data: { automationEnabled: enabled, generationFrequency: input.generationFrequency, nextGenerationAt: enabled && series.status === "ACTIVE" ? nextGenerationAt(input.generationFrequency) : null } });
  }
  async runDue(now = new Date()) {
    const due = await db.series.findMany({ where: { status: "ACTIVE", automationEnabled: true, generationFrequency: { in: ["daily", "weekly"] }, nextGenerationAt: { lte: now } }, select: { id: true, userId: true, generationFrequency: true, nextGenerationAt: true } });
    let claimed = 0;
    for (const series of due) {
      const frequency = series.generationFrequency as GenerationFrequency;
      const next = nextGenerationAt(frequency, now);
      const result = await db.series.updateMany({ where: { id: series.id, status: "ACTIVE", automationEnabled: true, nextGenerationAt: series.nextGenerationAt }, data: { nextGenerationAt: next } });
      if (!result.count) continue;
      const project = await db.$transaction(async (tx) => {
        const video = await tx.videoProject.create({ data: { seriesId: series.id, status: "GENERATING_TOPIC", currentStage: "TOPIC", progress: 5 } });
        await tx.pipelineEvent.create({ data: { videoProjectId: video.id, stage: "SCHEDULE", eventType: "schedule.generation-started", progress: 5, message: `${frequency} generation queued`, metadata: { seriesId: series.id, revision: video.revision } } });
        return video;
      });
      await this.queues.enqueue("generation", { id: `topic:${project.id}:${project.revision}`, name: "generate-topic", data: { videoProjectId: project.id, revision: project.revision, userId: series.userId }, attempts: 3 });
      claimed += 1;
    }
    return { claimed };
  }
}