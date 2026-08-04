import sharp from "sharp";
import { z } from "zod";
import { DomainError, logger, normalizeProviderError, stableHash } from "@faceless/shared";
import type { AIProvider, AIRequest, AIResult } from "./index";

export const imageGenerationInputSchema = z.object({
  prompt: z.string().trim().min(10).max(5000),
  width: z.number().int().min(256).max(2048).default(1080),
  height: z.number().int().min(256).max(2048).default(1920),
  sceneIndex: z.number().int().nonnegative(),
});

export type ImageGenerationInput = z.infer<typeof imageGenerationInputSchema>;
export type ImageGenerationOutput = { body: Buffer; mimeType: "image/webp"; width: number; height: number; revisedPrompt?: string };

export const MAX_NVIDIA_IMAGE_PIXELS = 1_062_400;
export const IMAGE_PRESETS = {
  square: { width: 1024, height: 1024 },
  reel: { width: 768, height: 1344 },
  landscape: { width: 1280, height: 800 },
} as const;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const cloudflareImageResponseSchema = z.object({
  success: z.boolean().optional(),
  result: z.object({ image: z.string().min(1) }),
  errors: z.array(z.object({ message: z.string().optional() }).passthrough()).optional(),
});

const nvidiaImageResponseSchema = z.object({
  image: z.string().min(1).optional(),
  images: z.array(z.union([z.string().min(1), z.object({ image: z.string().min(1).optional(), b64_json: z.string().min(1).optional(), base64: z.string().min(1).optional() })])).optional(),
  artifacts: z.array(z.object({ base64: z.string().min(1).optional(), image: z.string().min(1).optional() })).optional(),
  data: z.array(z.object({ b64_json: z.string().min(1).optional(), url: z.string().url().optional() })).optional(),
  error: z.object({ message: z.string().optional() }).optional(),
});

export function buildVisualStylePrefix(input: { visualStyle: string; niche: string }) {
  return `${input.visualStyle}, ${input.niche}, cohesive visual identity, dramatic cinematic lighting, high contrast, layered depth, portrait 9:16 composition, subject centered within safe margins, production-quality detail, no text, no letters, no captions, no logo, no watermark`;
}

export function buildSceneImagePrompt(stylePrefix: string, scenePrompt: string, sceneIndex: number) {
  return `${stylePrefix}. Scene ${sceneIndex + 1}: ${scenePrompt}. Preserve the same palette, rendering technique, lighting language, and character design across the complete scene set.`;
}

const NIM_MIN_DIMENSION = 512;
const NIM_MAX_DIMENSION = 1568;
const NIM_DIMENSION_STEP = 16;

export type ImageProviderName = "nvidia-nim" | "cloudflare";

function isNvidiaDimensionValid(width: number, height: number, maxPixels: number) {
  return width >= NIM_MIN_DIMENSION && height >= NIM_MIN_DIMENSION
    && width <= NIM_MAX_DIMENSION && height <= NIM_MAX_DIMENSION
    && width % NIM_DIMENSION_STEP === 0 && height % NIM_DIMENSION_STEP === 0
    && width * height <= maxPixels;
}

export function normalizeImageSizeForProvider(provider: ImageProviderName, width: number, height: number, maxPixels = MAX_NVIDIA_IMAGE_PIXELS) {
  if (provider !== "nvidia-nim" || isNvidiaDimensionValid(width, height, maxPixels)) return { width, height };
  const scale = Math.min(
    Math.max(1, NIM_MIN_DIMENSION / Math.min(width, height)),
    Math.sqrt(maxPixels / (width * height)),
    NIM_MAX_DIMENSION / Math.max(width, height),
  );
  const normalize = (value: number) => Math.max(
    NIM_MIN_DIMENSION,
    Math.min(NIM_MAX_DIMENSION, Math.floor(value * scale / NIM_DIMENSION_STEP) * NIM_DIMENSION_STEP),
  );
  let normalizedWidth = normalize(width);
  let normalizedHeight = normalize(height);
  while (normalizedWidth * normalizedHeight > maxPixels && (normalizedWidth > NIM_MIN_DIMENSION || normalizedHeight > NIM_MIN_DIMENSION)) {
    if (normalizedWidth / normalizedHeight >= width / height && normalizedWidth > NIM_MIN_DIMENSION) normalizedWidth -= NIM_DIMENSION_STEP;
    else if (normalizedHeight > NIM_MIN_DIMENSION) normalizedHeight -= NIM_DIMENSION_STEP;
    else normalizedWidth -= NIM_DIMENSION_STEP;
  }
  return { width: normalizedWidth, height: normalizedHeight };
}

export function normalizeNvidiaNimDimensions(width: number, height: number) { return normalizeImageSizeForProvider("nvidia-nim", width, height); }

function maxPixelsFromNvidiaSizeError(message: string) {
  const match = /requested image size\s+\d+\s+exceeds supported image size\s+(\d+)/iu.exec(message);
  return match ? Number.parseInt(match[1]!, 10) : undefined;
}

function isNvidiaSizeLimitError(message: string) { return maxPixelsFromNvidiaSizeError(message) !== undefined; }

function responseErrorMessage(body: string) {
  try {
    const value = JSON.parse(body) as { detail?: unknown; message?: unknown; error?: { message?: unknown } | unknown };
    if (typeof value.detail === "string" && value.detail) return value.detail;
    if (typeof value.message === "string" && value.message) return value.message;
    if (value.error && typeof value.error === "object" && typeof (value.error as { message?: unknown }).message === "string") return (value.error as { message: string }).message;
  } catch {}
  return body.slice(0, 500) || undefined;
}

export class CloudflareFlux2ImageProvider implements AIProvider {
  readonly id = "cloudflare-workers-ai";
  readonly capability = "image" as const;

  constructor(
    private readonly accountId: string,
    private readonly apiToken: string,
    private readonly model = "@cf/black-forest-labs/flux-2-klein-4b",
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    if (!accountId.trim() || !apiToken.trim()) throw new DomainError("CLOUDFLARE_IMAGE_CONFIG_REQUIRED", "Cloudflare account ID and API token are required");
  }

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (request.task !== "image-generation") throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    const input = imageGenerationInputSchema.parse(request.input);
    const prompt = input.prompt.slice(0, 2048);
    const seedHash = stableHash({ prompt, sceneIndex: input.sceneIndex });
    const seed = (Number.parseInt(seedHash.slice(0, 8), 16) % 2_147_483_647) + 1;
    const form = new FormData();
    form.append("prompt", prompt);
    form.append("width", String(input.width));
    form.append("height", String(input.height));
    form.append("seed", String(seed));
    let response: Response;
    try {
      response = await this.fetchImpl(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.accountId)}/ai/run/${this.model}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${this.apiToken}` },
          body: form,
        },
      );
    } catch (error) {
      const normalized = normalizeProviderError(error);
      throw new DomainError("CLOUDFLARE_IMAGE_UNAVAILABLE", `Cloudflare Workers AI could not be reached: ${normalized.message}`, "retryable", { status: normalized.status, cause: normalized.message, provider: "cloudflare-workers-ai" });
    }

    const responseText = await response.text();
    if (!response.ok) {
      let providerMessage = responseText.slice(0, 500);
      try {
        const payload = JSON.parse(responseText) as { errors?: Array<{ message?: string }> };
        providerMessage = payload.errors?.map((item) => item.message).filter(Boolean).join("; ") || providerMessage;
      } catch {}
      const dailyQuotaExhausted = response.status === 429 && /daily free allocation|used up.*neurons|account limited/iu.test(providerMessage);
      const retryable = !dailyQuotaExhausted && (response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500);
      const code = dailyQuotaExhausted ? "CLOUDFLARE_DAILY_QUOTA_EXHAUSTED" : response.status === 429 ? "CLOUDFLARE_RATE_LIMIT" : "CLOUDFLARE_IMAGE_REQUEST_FAILED";
      throw new DomainError(code, `Cloudflare Workers AI returned HTTP ${response.status}${providerMessage ? `: ${providerMessage}` : ""}`, retryable ? "retryable" : "permanent", { status: response.status, provider: "cloudflare-workers-ai", responseBody: responseText.slice(0, 2_000) });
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

export class NvidiaNimFlux2ImageProvider implements AIProvider {
  readonly id = "nvidia-nim";
  readonly capability = "image" as const;

  constructor(
    private readonly apiKey: string,
    private readonly model = "black-forest-labs/flux.2-klein-4b",
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    if (!apiKey.trim()) throw new DomainError("NVIDIA_NIM_KEY_REQUIRED", "NVIDIA_NIM_KEY is required");
  }

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (request.task !== "image-generation") throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    const input = imageGenerationInputSchema.parse(request.input);
    const prompt = input.prompt.slice(0, 2048);
    const seedHash = stableHash({ prompt, sceneIndex: input.sceneIndex });
    const seed = (Number.parseInt(seedHash.slice(0, 8), 16) % 2_147_483_647) + 1;
    let requestDimensions = normalizeImageSizeForProvider("nvidia-nim", input.width, input.height);
    if (requestDimensions.width !== input.width || requestDimensions.height !== input.height) {
      logger.debug({ provider: "nvidia-nim", requestedWidth: input.width, requestedHeight: input.height, actualWidth: requestDimensions.width, actualHeight: requestDimensions.height, requestedPixels: input.width * input.height, actualPixels: requestDimensions.width * requestDimensions.height }, "image.size.normalized");
    }
    let retriedForSize = false;
    let response: Response;
    let responseText: string;
    while (true) {
      try {
        response = await this.fetchImpl(`https://ai.api.nvidia.com/v1/genai/${this.model}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ prompt, width: requestDimensions.width, height: requestDimensions.height, seed }),
        });
      } catch (error) {
        const normalized = normalizeProviderError(error);
        throw new DomainError("NVIDIA_NIM_UNAVAILABLE", `NVIDIA NIM request failed: ${normalized.message}`, "retryable", { status: normalized.status, cause: normalized.message, sceneId: input.sceneIndex, attempt: retriedForSize ? 2 : 1, provider: "nvidia-nim" });
      }
      responseText = await response.text();
      const reportedMaxPixels = response.status === 422 ? maxPixelsFromNvidiaSizeError(responseText) : undefined;
      if (!response.ok && !retriedForSize && reportedMaxPixels && isNvidiaSizeLimitError(responseText)) {
        const retryDimensions = normalizeImageSizeForProvider("nvidia-nim", requestDimensions.width, requestDimensions.height, reportedMaxPixels);
        if (retryDimensions.width !== requestDimensions.width || retryDimensions.height !== requestDimensions.height) {
          logger.warn({ provider: "nvidia-nim", oldWidth: requestDimensions.width, oldHeight: requestDimensions.height, newWidth: retryDimensions.width, newHeight: retryDimensions.height }, "image.size.retry");
          requestDimensions = retryDimensions;
          retriedForSize = true;
          continue;
        }
      }
      break;
    }
    if (!response.ok) {
      const providerMessage = responseErrorMessage(responseText);
      const status = response.status;
      const retryable = status === 408 || status === 409 || status === 429 || status >= 500;
      const code = status === 429 ? "NVIDIA_NIM_RATE_LIMIT"
        : status === 408 ? "NVIDIA_NIM_TIMEOUT"
        : status === 409 ? "NVIDIA_NIM_CONFLICT"
        : "NVIDIA_NIM_IMAGE_REQUEST_FAILED";
      logger.warn({ provider: "nvidia-nim", sceneId: input.sceneIndex, task: request.task, attempt: retriedForSize ? 2 : 1, status, code, message: providerMessage ?? `NVIDIA NIM returned HTTP ${status}`, retryable }, "image.provider.failed");
      throw new DomainError(code, `NVIDIA NIM returned HTTP ${status}${providerMessage ? `: ${providerMessage}` : ""}`, retryable ? "retryable" : "permanent", { status, responseBody: responseText.slice(0, 2_000), sceneId: input.sceneIndex, attempt: retriedForSize ? 2 : 1, provider: "nvidia-nim" });
    }

    let source: Buffer;
    try {
      const payload = nvidiaImageResponseSchema.parse(JSON.parse(responseText));
      const firstImage = payload.images?.[0];
      const encodedImage = payload.image
        ?? (typeof firstImage === "string" ? firstImage : firstImage?.image ?? firstImage?.b64_json ?? firstImage?.base64)
        ?? payload.data?.[0]?.b64_json
        ?? payload.artifacts?.[0]?.base64
        ?? payload.artifacts?.[0]?.image;
      if (!encodedImage) throw new Error(payload.data?.[0]?.url ? "NVIDIA NIM returned an image URL instead of image bytes" : "Image field is missing");
      source = Buffer.from(encodedImage.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, ""), "base64");
      if (!source.length) throw new Error("Decoded image is empty");
    } catch (error) {
      throw new DomainError("NVIDIA_NIM_IMAGE_RESPONSE_INVALID", "NVIDIA NIM returned an invalid image response", "retryable", { cause: error instanceof Error ? error.message : String(error) });
    }

    try {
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
      throw new DomainError("NVIDIA_NIM_IMAGE_DECODE_FAILED", "NVIDIA NIM returned unreadable image data", "retryable", { cause: error instanceof Error ? error.message : String(error) });
    }
  }
}
