import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { buildSceneImagePrompt, buildVisualStylePrefix, CloudflareFlux2ImageProvider, type ImageGenerationOutput } from "@faceless/ai";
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
});
