import { z } from "zod";

export const seriesInputSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  description: z.string().trim().min(10, "Description must be at least 10 characters").max(500),
  niche: z.string().trim().min(2, "Niche must be at least 2 characters").max(80),
  language: z.string().trim().min(2).max(40),
  targetDuration: z.coerce.number().pipe(z.union([z.literal(30), z.literal(45), z.literal(60)])),
  aspectRatio: z.literal("9:16").default("9:16"),
  visualStyle: z.string().trim().min(2, "Choose a visual style").max(120),
  voiceId: z.string().trim().min(1, "Choose a voice").max(80),
  musicMode: z.enum(["none", "ambient", "cinematic", "upbeat"]),
});

export const seriesStatusSchema = z.object({ paused: z.boolean() });

export type SeriesInput = z.infer<typeof seriesInputSchema>;
export type SeriesSummary = SeriesInput & {
  id: string;
  userId: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  videoCount: number;
  automationEnabled?: boolean;
  generationFrequency?: string;
  nextGenerationAt?: Date | null;
};

export type DashboardCounts = { series: number; videos: number; ready: number; failed: number };

export interface SeriesRepository {
  list(userId: string): Promise<SeriesSummary[]>;
  find(userId: string, id: string): Promise<SeriesSummary | null>;
  create(userId: string, input: SeriesInput): Promise<SeriesSummary>;
  update(userId: string, id: string, input: SeriesInput): Promise<SeriesSummary | null>;
  remove(userId: string, id: string): Promise<boolean>;
  setPaused(userId: string, id: string, paused: boolean): Promise<SeriesSummary | null>;
  counts(userId: string): Promise<DashboardCounts>;
}

export class SeriesNotFoundError extends Error {
  readonly code = "SERIES_NOT_FOUND";
  constructor() { super("Series was not found"); }
}

export class SeriesService {
  constructor(private readonly repository: SeriesRepository) {}
  list(userId: string) { return this.repository.list(userId); }
  dashboardCounts(userId: string) { return this.repository.counts(userId); }
  async get(userId: string, id: string) { const item = await this.repository.find(userId, id); if (!item) throw new SeriesNotFoundError(); return item; }
  create(userId: string, input: SeriesInput) { return this.repository.create(userId, input); }
  async update(userId: string, id: string, input: SeriesInput) { const item = await this.repository.update(userId, id, input); if (!item) throw new SeriesNotFoundError(); return item; }
  async remove(userId: string, id: string) { if (!(await this.repository.remove(userId, id))) throw new SeriesNotFoundError(); }
  async setPaused(userId: string, id: string, paused: boolean) { const item = await this.repository.setPaused(userId, id, paused); if (!item) throw new SeriesNotFoundError(); return item; }
}
