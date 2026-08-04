import type { Prisma } from "@faceless/prisma-phase4";
import { SeriesService, type DashboardCounts, type SeriesInput, type SeriesRepository, type SeriesSummary } from "@faceless/shared";
import { db } from "./index";

const includeCount = { _count: { select: { videos: true } } } satisfies Prisma.SeriesInclude;
type SeriesWithCount = Prisma.SeriesGetPayload<{ include: typeof includeCount }>;

function mapSeries(row: SeriesWithCount): SeriesSummary {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    description: row.description,
    niche: row.niche,
    language: row.language,
    targetDuration: row.targetDuration as 30 | 45 | 60,
    aspectRatio: "9:16",
    visualStyle: row.visualStyle,
    voiceId: row.voiceId,
    musicMode: row.musicMode as SeriesInput["musicMode"],
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    videoCount: row._count.videos,
    automationEnabled: row.automationEnabled,
    generationFrequency: row.generationFrequency,
    nextGenerationAt: row.nextGenerationAt,
  };
}

export class PrismaSeriesRepository implements SeriesRepository {
  async list(userId: string) {
    const rows = await db.series.findMany({ where: { userId }, include: includeCount, orderBy: { updatedAt: "desc" } });
    return rows.map(mapSeries);
  }

  async find(userId: string, id: string) {
    const row = await db.series.findFirst({ where: { id, userId }, include: includeCount });
    return row ? mapSeries(row) : null;
  }

  async create(userId: string, input: SeriesInput) {
    const row = await db.series.create({ data: { userId, ...input }, include: includeCount });
    return mapSeries(row);
  }

  async update(userId: string, id: string, input: SeriesInput) {
    const result = await db.series.updateMany({ where: { id, userId }, data: input });
    return result.count ? this.find(userId, id) : null;
  }

  async remove(userId: string, id: string) {
    return (await db.series.deleteMany({ where: { id, userId } })).count === 1;
  }

  async setPaused(userId: string, id: string, paused: boolean) {
    const result = await db.series.updateMany({ where: { id, userId }, data: { status: paused ? "PAUSED" : "ACTIVE" } });
    return result.count ? this.find(userId, id) : null;
  }

  async counts(userId: string): Promise<DashboardCounts> {
    const [series, videos, ready, failed] = await db.$transaction([
      db.series.count({ where: { userId } }),
      db.videoProject.count({ where: { series: { userId } } }),
      db.videoProject.count({ where: { series: { userId }, status: "READY" } }),
      db.videoProject.count({ where: { series: { userId }, status: "FAILED" } }),
    ]);
    return { series, videos, ready, failed };
  }
}

export const seriesService = new SeriesService(new PrismaSeriesRepository());
