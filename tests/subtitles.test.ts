import { describe, expect, it } from "vitest";
import { buildSubtitleCues, generateAssSubtitles, reconcileTranscriptTimings, validateWordTimings, type WordTiming } from "@faceless/pipeline";

describe("Phase 5 subtitle timing", () => {
  const recognized: WordTiming[] = [
    { text: "What", startMs: 120, endMs: 380 },
    { text: "really", startMs: 420, endMs: 760 },
    { text: "matters", startMs: 800, endMs: 1_250 },
    { text: "most?", startMs: 1_300, endMs: 1_650 },
  ];

  it("reconciles provider/ASR timestamps back to the source transcript", () => {
    const words = reconcileTranscriptTimings("What really matters most?", recognized, 1_800);
    expect(words.map((word) => word.text)).toEqual(["What", "really", "matters", "most?"]);
    expect(words[0].startMs).toBe(120);
    expect(words.at(-1)?.endMs).toBe(1_650);
  });

  it("uses ASR anchors to fill a missed source word locally", () => {
    const words = reconcileTranscriptTimings("What actually really matters most?", recognized, 1_800);
    expect(words).toHaveLength(5);
    expect(words[1].text).toBe("actually");
    expect(words[1].startMs).toBeGreaterThanOrEqual(words[0].endMs);
    expect(words[1].endMs).toBeLessThanOrEqual(words[2].startMs);
  });

  it("groups short-form cues into no more than five words", () => {
    const words = Array.from({ length: 11 }, (_, index) => ({ text: `word${index}`, startMs: index * 200, endMs: index * 200 + 180 }));
    const cues = buildSubtitleCues(words, 5);
    expect(cues.map((cue) => cue.words.length)).toEqual([5, 5, 1]);
  });

  it("emits portrait ASS with safe margins and karaoke word highlighting", () => {
    const ass = generateAssSubtitles(buildSubtitleCues(recognized));
    expect(ass).toContain("PlayResX: 1080");
    expect(ass).toContain("PlayResY: 1920");
    expect(ass).toContain("Style: ShortBold");
    expect(ass).toContain("{\\kf26}What");
    expect(ass).toContain("Dialogue: 0,0:00:00.12,0:00:01.65");
  });

  it("rejects overlapping fake timing data", () => {
    expect(() => validateWordTimings([{ text: "one", startMs: 0, endMs: 500 }, { text: "two", startMs: 450, endMs: 900 }])).toThrow("invalid or overlapping");
  });
});
