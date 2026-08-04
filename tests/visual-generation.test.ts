import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { IMAGE_PRESETS, MAX_NVIDIA_IMAGE_PIXELS, buildSceneImagePrompt, buildVisualStylePrefix, CloudflareFlux2ImageProvider, normalizeImageSizeForProvider, NvidiaNimFlux2ImageProvider, type ImageGenerationOutput } from "@faceless/ai";
import { DomainError } from "@faceless/shared";

describe("Phase 3 visual generation", () => {
  it("builds one consistent portrait-safe style prefix", () => {
    const prefix = buildVisualStylePrefix({ visualStyle: "dark Korean historical illustration", niche: "Korean history" });
    const prompt = buildSceneImagePrompt(prefix, "a scholar opens an ancient archive", 2);
    expect(prompt).toContain("portrait 9:16");
    expect(prompt).toContain("no text");
    expect(prompt).toContain("Scene 3");
    expect(prompt).toContain("same palette");
  });

  it("generates a native portrait with Cloudflare FLUX.2 Klein 4B multipart input", async () => {
    const jpeg = await sharp({ create: { width: 256, height: 384, channels: 3, background: "#345678" } }).jpeg().toBuffer();
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ success: true, result: { image: jpeg.toString("base64") } }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const provider = new CloudflareFlux2ImageProvider("account-id", "secret-token", "@cf/black-forest-labs/flux-2-klein-4b", fetchMock);
    const result = await provider.execute<ImageGenerationOutput>({ task: "image-generation", input: { prompt: "cinematic portrait scene with a centered subject and no text", width: 256, height: 384, sceneIndex: 2 } });
    const metadata = await sharp(result.output.body).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 256, height: 384 });
    expect(result.model).toBe("@cf/black-forest-labs/flux-2-klein-4b");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toContain("/ai/run/@cf/black-forest-labs/flux-2-klein-4b");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer secret-token" });
    expect(init?.headers).not.toHaveProperty("Content-Type");
    expect(init?.body).toBeInstanceOf(FormData);
    const form = init?.body as FormData;
    expect(Object.fromEntries(form.entries())).toMatchObject({ width: "256", height: "384" });
    expect(form.get("prompt")).toContain("cinematic portrait");
  });

  it("treats an exhausted daily Cloudflare allocation as a permanent error", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ errors: [{ message: "you have used up your daily free allocation of 10,000 neurons" }] }), { status: 429 }));
    const provider = new CloudflareFlux2ImageProvider("account-id", "secret-token", "@cf/black-forest-labs/flux-2-klein-4b", fetchMock);
    const error = await provider.execute({ task: "image-generation", input: { prompt: "cinematic portrait scene with no text or logo", width: 256, height: 384, sceneIndex: 0 } }).catch((caught) => caught);
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({ code: "CLOUDFLARE_DAILY_QUOTA_EXHAUSTED", kind: "permanent" });
  });

  it("generates a normalized portrait through NVIDIA NIM FLUX.2 Klein 4B", async () => {
    const jpeg = await sharp({ create: { width: 384, height: 256, channels: 3, background: "#456789" } }).jpeg().toBuffer();
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ images: [{ base64: jpeg.toString("base64") }] }), { status: 200 }));
    const provider = new NvidiaNimFlux2ImageProvider("nim-secret", "black-forest-labs/flux.2-klein-4b", fetchMock);
    const result = await provider.execute<ImageGenerationOutput>({ task: "image-generation", input: { prompt: "cinematic portrait scene with a centered subject and no text", width: 256, height: 384, sceneIndex: 2 } });
    expect(await sharp(result.output.body).metadata()).toMatchObject({ format: "webp", width: 256, height: 384 });
    expect(result.model).toBe("black-forest-labs/flux.2-klein-4b");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.2-klein-4b");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer nim-secret", "Content-Type": "application/json" });
    expect(JSON.parse(init?.body as string)).toMatchObject({ prompt: expect.stringContaining("cinematic portrait"), width: 512, height: 768 });
    expect(JSON.parse(init?.body as string)).not.toHaveProperty("num_images");
    expect(JSON.parse(init?.body as string)).not.toHaveProperty("output_format");
  });

  it("keeps valid NVIDIA sizes and constrains oversized vertical requests by area", () => {
    expect(normalizeImageSizeForProvider("nvidia-nim", 1024, 1024)).toEqual({ width: 1024, height: 1024 });
    const normalized = normalizeImageSizeForProvider("nvidia-nim", 1080, 1920);
    expect(normalized.width * normalized.height).toBeLessThanOrEqual(MAX_NVIDIA_IMAGE_PIXELS);
    expect(normalized.width % 16).toBe(0);
    expect(normalized.height % 16).toBe(0);
    expect(normalized.width / normalized.height).toBeCloseTo(1080 / 1920, 2);
    const currentFailure = normalizeImageSizeForProvider("nvidia-nim", 880, 1568);
    expect(880 * 1568).toBe(1_379_840);
    expect(currentFailure.width * currentFailure.height).toBeLessThanOrEqual(MAX_NVIDIA_IMAGE_PIXELS);
    expect(IMAGE_PRESETS.reel).toEqual({ width: 768, height: 1344 });
    for (const preset of Object.values(IMAGE_PRESETS)) expect(preset.width * preset.height).toBeLessThanOrEqual(MAX_NVIDIA_IMAGE_PIXELS);
  });

  it("retries once after a reported NVIDIA image-size limit", async () => {
    const jpeg = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#456789" } }).jpeg().toBuffer();
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Requested image size 1048576 exceeds supported image size 900000" }), { status: 422 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ images: [{ base64: jpeg.toString("base64") }] }), { status: 200 }));
    const provider = new NvidiaNimFlux2ImageProvider("nim-secret", "black-forest-labs/flux.2-klein-4b", fetchMock);
    await provider.execute<ImageGenerationOutput>({ task: "image-generation", input: { prompt: "cinematic portrait scene with a centered subject and no text", width: 1024, height: 1024, sceneIndex: 0 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = JSON.parse(fetchMock.mock.calls[0]![1]?.body as string);
    const second = JSON.parse(fetchMock.mock.calls[1]![1]?.body as string);
    expect(second.width * second.height).toBeLessThanOrEqual(900_000);
    expect(second.width * second.height).toBeLessThan(first.width * first.height);
  });

  it("preserves NVIDIA HTTP 422 response details as a permanent scene error", async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ detail: "width must be divisible by 16" }), { status: 422 }));
    const provider = new NvidiaNimFlux2ImageProvider("nim-secret", "black-forest-labs/flux.2-klein-4b", fetchMock);
    const error = await provider.execute({ task: "image-generation", input: { prompt: "cinematic portrait scene with a centered subject and no text", width: 768, height: 1344, sceneIndex: 4 } }).catch((caught) => caught);
    expect(error).toMatchObject({ code: "NVIDIA_NIM_IMAGE_REQUEST_FAILED", kind: "permanent", details: { status: 422, sceneId: 4, provider: "nvidia-nim" } });
    expect((error as Error).message).toBe("NVIDIA NIM returned HTTP 422: width must be divisible by 16");
  });

  it("classifies NVIDIA HTTP 429 as a retryable rate limit with provider metadata", async () => {
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ detail: "Request rate limit exceeded" }), { status: 429 }));
    const provider = new NvidiaNimFlux2ImageProvider("nim-secret", "black-forest-labs/flux.2-klein-4b", fetchMock);
    const error = await provider.execute({ task: "image-generation", input: { prompt: "cinematic portrait scene with a centered subject and no text", width: 768, height: 1344, sceneIndex: 3 } }).catch((caught) => caught);
    expect(error).toMatchObject({ code: "NVIDIA_NIM_RATE_LIMIT", kind: "retryable", details: { provider: "nvidia-nim", status: 429, sceneId: 3 } });
    expect((error as Error).message).toBe("NVIDIA NIM returned HTTP 429: Request rate limit exceeded");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("normalizes oversized dimensions before the first NVIDIA API request", async () => {
    const jpeg = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#456789" } }).jpeg().toBuffer();
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ images: [{ base64: jpeg.toString("base64") }] }), { status: 200 }));
    const provider = new NvidiaNimFlux2ImageProvider("nim-secret", "black-forest-labs/flux.2-klein-4b", fetchMock);
    await provider.execute<ImageGenerationOutput>({ task: "image-generation", input: { prompt: "cinematic portrait scene with a centered subject and no text", width: 1080, height: 1920, sceneIndex: 0 } });
    expect(fetchMock).toHaveBeenCalledOnce();
    const body = JSON.parse(fetchMock.mock.calls[0]![1]?.body as string);
    expect(body.width * body.height).toBeLessThanOrEqual(MAX_NVIDIA_IMAGE_PIXELS);
    expect(body.width % 16).toBe(0);
    expect(body.height % 16).toBe(0);
  });
});
