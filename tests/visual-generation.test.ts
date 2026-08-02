import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildSceneImagePrompt, buildVisualStylePrefix, DeterministicImageProvider, type ImageGenerationOutput } from "@faceless/ai";

describe("Phase 3 visual generation", () => {
  it("builds one consistent portrait-safe style prefix", () => {
    const prefix = buildVisualStylePrefix({ visualStyle: "dark Korean historical illustration", niche: "Korean history" });
    const prompt = buildSceneImagePrompt(prefix, "a scholar opens an ancient archive", 2);
    expect(prompt).toContain("portrait 9:16");
    expect(prompt).toContain("no text");
    expect(prompt).toContain("Scene 3");
    expect(prompt).toContain("same palette");
  });

  it("creates deterministic valid WebP image bytes without a paid provider", async () => {
    const provider = new DeterministicImageProvider();
    const request = { task: "image-generation" as const, input: { prompt: "cinematic portrait scene with dramatic layered depth, no text", width: 256, height: 384, sceneIndex: 0 } };
    const first = await provider.execute<ImageGenerationOutput>(request);
    const second = await provider.execute<ImageGenerationOutput>(request);
    const metadata = await sharp(first.output.body).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 256, height: 384 });
    expect(first.output.body.equals(second.output.body)).toBe(true);
    expect(first.usage).toMatchObject({ quantity: 1, unit: "IMAGE", estimatedCostUsd: 0 });
  });
});
