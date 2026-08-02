import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { buildSceneImagePrompt, buildVisualStylePrefix, CloudflareFluxImageProvider, DeterministicImageProvider, type ImageGenerationOutput } from "@faceless/ai";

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

  it("generates with Cloudflare FLUX.1 Schnell and normalizes the result for the portrait renderer", async () => {
    const jpeg = await sharp({ create: { width: 512, height: 512, channels: 3, background: "#345678" } }).jpeg().toBuffer();
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ success: true, result: { image: jpeg.toString("base64") } }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const provider = new CloudflareFluxImageProvider("account-id", "secret-token", "@cf/black-forest-labs/flux-1-schnell", 4, fetchMock);
    const result = await provider.execute<ImageGenerationOutput>({ task: "image-generation", input: { prompt: "cinematic portrait scene with a centered subject and no text", width: 256, height: 384, sceneIndex: 2 } });
    const metadata = await sharp(result.output.body).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 256, height: 384 });
    expect(result.model).toBe("@cf/black-forest-labs/flux-1-schnell");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toContain("/ai/run/@cf/black-forest-labs/flux-1-schnell");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer secret-token" });
    expect(JSON.parse(String(init?.body))).toMatchObject({ steps: 4 });
  });
});
