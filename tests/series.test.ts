import { describe, expect, it } from "vitest";
import { SeriesService, SeriesNotFoundError, seriesInputSchema, type DashboardCounts, type SeriesInput, type SeriesRepository, type SeriesSummary } from "@faceless/shared";

const valid: SeriesInput = { name: "Dark Korean History", description: "Cinematic stories about strange historical events.", niche: "Historical mysteries", language: "English", targetDuration: 45, aspectRatio: "9:16", visualStyle: "Dark cinematic illustration", voiceId: "narrator-male-warm", musicMode: "cinematic" };

class MemorySeriesRepository implements SeriesRepository {
  rows: SeriesSummary[] = [];
  async list(userId: string) { return this.rows.filter((row) => row.userId === userId); }
  async find(userId: string, id: string) { return this.rows.find((row) => row.userId === userId && row.id === id) ?? null; }
  async create(userId: string, input: SeriesInput) { const now = new Date(); const row = { ...input, id: `s${this.rows.length + 1}`, userId, status: "ACTIVE", createdAt: now, updatedAt: now, videoCount: 0 }; this.rows.push(row); return row; }
  async update(userId: string, id: string, input: SeriesInput) { const row = await this.find(userId, id); if (!row) return null; Object.assign(row, input, { updatedAt: new Date() }); return row; }
  async remove(userId: string, id: string) { const index = this.rows.findIndex((row) => row.userId === userId && row.id === id); if (index < 0) return false; this.rows.splice(index, 1); return true; }
  async setPaused(userId: string, id: string, paused: boolean) { const row = await this.find(userId, id); if (!row) return null; row.status = paused ? "PAUSED" : "ACTIVE"; return row; }
  async counts(userId: string): Promise<DashboardCounts> { return { series: this.rows.filter((row) => row.userId === userId).length, videos: 0, ready: 0, failed: 0 }; }
}

describe("Series management", () => {
  it("validates Phase 1 duration and configuration rules", () => {
    expect(seriesInputSchema.parse(valid)).toEqual(valid);
    expect(seriesInputSchema.safeParse({ ...valid, targetDuration: 42 }).success).toBe(false);
    expect(seriesInputSchema.safeParse({ ...valid, aspectRatio: "16:9" }).success).toBe(false);
  });

  it("creates and reloads complete Series configuration", async () => {
    const repository = new MemorySeriesRepository(); const service = new SeriesService(repository);
    const created = await service.create("user-a", valid);
    expect(await service.get("user-a", created.id)).toMatchObject(valid);
    expect(await service.dashboardCounts("user-a")).toMatchObject({ series: 1 });
  });

  it("enforces user ownership on every lookup and mutation", async () => {
    const repository = new MemorySeriesRepository(); const service = new SeriesService(repository); const created = await service.create("user-a", valid);
    await expect(service.get("user-b", created.id)).rejects.toBeInstanceOf(SeriesNotFoundError);
    await expect(service.update("user-b", created.id, { ...valid, name: "Stolen" })).rejects.toBeInstanceOf(SeriesNotFoundError);
    await expect(service.remove("user-b", created.id)).rejects.toBeInstanceOf(SeriesNotFoundError);
  });

  it("updates, pauses, and resumes without losing configuration", async () => {
    const repository = new MemorySeriesRepository(); const service = new SeriesService(repository); const created = await service.create("user-a", valid);
    await service.update("user-a", created.id, { ...valid, name: "Hidden Kingdoms" });
    expect((await service.setPaused("user-a", created.id, true)).status).toBe("PAUSED");
    expect((await service.setPaused("user-a", created.id, false))).toMatchObject({ name: "Hidden Kingdoms", status: "ACTIVE", visualStyle: valid.visualStyle });
  });

  it("deletes only the owned Series", async () => {
    const repository = new MemorySeriesRepository(); const service = new SeriesService(repository); const created = await service.create("user-a", valid);
    await service.remove("user-a", created.id);
    expect(await service.list("user-a")).toHaveLength(0);
  });
});

