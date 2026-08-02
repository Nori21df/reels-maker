import sharp from "sharp";
import { z } from "zod";
import { DomainError, stableHash } from "@faceless/shared";
import type { AIProvider, AIRequest, AIResult } from "./index";

export const imageGenerationInputSchema = z.object({
  prompt: z.string().trim().min(10).max(5000),
  width: z.number().int().min(256).max(2048).default(1080),
  height: z.number().int().min(256).max(2048).default(1920),
  sceneIndex: z.number().int().nonnegative(),
});

export type ImageGenerationInput = z.infer<typeof imageGenerationInputSchema>;
export type ImageGenerationOutput = { body: Buffer; mimeType: "image/webp"; width: number; height: number; revisedPrompt?: string };

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const cloudflareImageResponseSchema = z.object({
  success: z.boolean().optional(),
  result: z.object({ image: z.string().min(1) }),
  errors: z.array(z.object({ message: z.string().optional() }).passthrough()).optional(),
});

export function buildVisualStylePrefix(input: { visualStyle: string; niche: string }) {
  return `${input.visualStyle}, ${input.niche}, cohesive visual identity, dramatic cinematic lighting, high contrast, layered depth, portrait 9:16 composition, subject centered within safe margins, production-quality detail, no text, no letters, no captions, no logo, no watermark`;
}

export function buildSceneImagePrompt(stylePrefix: string, scenePrompt: string, sceneIndex: number) {
  return `${stylePrefix}. Scene ${sceneIndex + 1}: ${scenePrompt}. Preserve the same palette, rendering technique, lighting language, and character design across the complete scene set.`;
}

function channel(seed: string, offset: number) { return Number.parseInt(seed.slice(offset, offset + 2), 16); }

export class CloudflareFluxImageProvider implements AIProvider {
  readonly id = "cloudflare-workers-ai";
  readonly capability = "image" as const;

  constructor(
    private readonly accountId: string,
    private readonly apiToken: string,
    private readonly model = "@cf/black-forest-labs/flux-1-schnell",
    private readonly steps = 4,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    if (!accountId.trim() || !apiToken.trim()) throw new DomainError("CLOUDFLARE_IMAGE_CONFIG_REQUIRED", "Cloudflare account ID and API token are required");
    if (!Number.isInteger(steps) || steps < 1 || steps > 8) throw new DomainError("CLOUDFLARE_IMAGE_STEPS_INVALID", "FLUX.1 Schnell steps must be between 1 and 8");
  }

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (request.task !== "image-generation") throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    const input = imageGenerationInputSchema.parse(request.input);
    const prompt = input.prompt.slice(0, 2048);
    const seedHash = stableHash({ prompt, sceneIndex: input.sceneIndex });
    const seed = (Number.parseInt(seedHash.slice(0, 8), 16) % 9_999_999_999) + 1;
    let response: Response;
    try {
      response = await this.fetchImpl(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.accountId)}/ai/run/${this.model}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${this.apiToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ prompt, steps: this.steps, seed }),
        },
      );
    } catch (error) {
      throw new DomainError("CLOUDFLARE_IMAGE_UNAVAILABLE", "Cloudflare Workers AI could not be reached", "retryable", { cause: error instanceof Error ? error.message : String(error) });
    }

    const responseText = await response.text();
    if (!response.ok) {
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      let providerMessage = responseText.slice(0, 500);
      try {
        const payload = JSON.parse(responseText) as { errors?: Array<{ message?: string }> };
        providerMessage = payload.errors?.map((item) => item.message).filter(Boolean).join("; ") || providerMessage;
      } catch {}
      throw new DomainError("CLOUDFLARE_IMAGE_REQUEST_FAILED", `Cloudflare Workers AI returned HTTP ${response.status}${providerMessage ? `: ${providerMessage}` : ""}`, retryable ? "retryable" : "permanent", { status: response.status });
    }

    let encodedImage: string;
    try {
      const payload = cloudflareImageResponseSchema.parse(JSON.parse(responseText));
      if (payload.success === false) throw new Error(payload.errors?.map((item) => item.message).filter(Boolean).join("; ") || "Cloudflare reported an unsuccessful response");
      encodedImage = payload.result.image;
    } catch (error) {
      throw new DomainError("CLOUDFLARE_IMAGE_RESPONSE_INVALID", "Cloudflare Workers AI returned an invalid image response", "retryable", { cause: error instanceof Error ? error.message : String(error) });
    }

    try {
      const source = Buffer.from(encodedImage.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, ""), "base64");
      if (!source.length) throw new Error("Decoded image is empty");
      const body = await sharp(source)
        .rotate()
        .resize(input.width, input.height, { fit: "cover", position: "centre" })
        .webp({ quality: 88, effort: 4 })
        .toBuffer();
      return {
        output: { body, mimeType: "image/webp", width: input.width, height: input.height, revisedPrompt: prompt } as T,
        model: this.model,
        usage: { quantity: 1, unit: "IMAGE" },
      };
    } catch (error) {
      throw new DomainError("CLOUDFLARE_IMAGE_DECODE_FAILED", "Cloudflare Workers AI returned unreadable image data", "retryable", { cause: error instanceof Error ? error.message : String(error) });
    }
  }
}

export class DeterministicImageProvider implements AIProvider {
  readonly id = "mock-image";
  readonly capability = "image" as const;

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (request.task !== "image-generation") throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    const input = imageGenerationInputSchema.parse(request.input);
    const seed = stableHash({ prompt: input.prompt, sceneIndex: input.sceneIndex });
    const colors = [
      [channel(seed, 0), channel(seed, 2), channel(seed, 4)],
      [channel(seed, 6), channel(seed, 8), channel(seed, 10)],
      [channel(seed, 12), channel(seed, 14), channel(seed, 16)],
    ];
    const pixels = Buffer.allocUnsafe(input.width * input.height * 3);
    for (let y = 0; y < input.height; y++) {
      const vertical = y / Math.max(1, input.height - 1);
      for (let x = 0; x < input.width; x++) {
        const horizontal = x / Math.max(1, input.width - 1);
        const wave = (Math.sin(horizontal * Math.PI * 3 + vertical * Math.PI * 2 + input.sceneIndex) + 1) / 2;
        const spotlight = Math.max(0, 1 - Math.hypot(horizontal - 0.5, vertical - 0.4) * 1.8);
        const index = (y * input.width + x) * 3;
        for (let c = 0; c < 3; c++) pixels[index + c] = Math.round(colors[0][c] * (1 - vertical) * 0.45 + colors[1][c] * vertical * 0.45 + colors[2][c] * wave * 0.25 + 50 * spotlight);
      }
    }
    const body = await sharp(pixels, { raw: { width: input.width, height: input.height, channels: 3 } }).webp({ quality: 84, effort: 4 }).toBuffer();
    return { output: { body, mimeType: "image/webp", width: input.width, height: input.height, revisedPrompt: input.prompt } as T, model: "mock-portrait-v1", usage: { quantity: 1, unit: "IMAGE", estimatedCostUsd: 0 } };
  }
}
