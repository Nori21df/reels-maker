import { describe, expect, it } from "vitest";
import { nextGenerationAt } from "@faceless/pipeline";

describe("series scheduling", () => {
  it("returns no date for manual schedules", () => expect(nextGenerationAt("manual", new Date("2026-08-01T10:30:00Z"))).toBeNull());
  it("advances daily and weekly schedules from a UTC-hour boundary", () => {
    expect(nextGenerationAt("daily", new Date("2026-08-01T10:30:00Z"))?.toISOString()).toBe("2026-08-02T10:00:00.000Z");
    expect(nextGenerationAt("weekly", new Date("2026-08-01T10:30:00Z"))?.toISOString()).toBe("2026-08-08T10:00:00.000Z");
  });
});