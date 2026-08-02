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

export function buildVisualStylePrefix(input: { visualStyle: string; niche: string }) {
  return `${input.visualStyle}, ${input.niche}, cohesive visual identity, dramatic cinematic lighting, high contrast, layered depth, portrait 9:16 composition, subject centered within safe margins, production-quality detail, no text, no letters, no captions, no logo, no watermark`;
}

export function buildSceneImagePrompt(stylePrefix: string, scenePrompt: string, sceneIndex: number) {
  return `${stylePrefix}. Scene ${sceneIndex + 1}: ${scenePrompt}. Preserve the same palette, rendering technique, lighting language, and character design across the complete scene set.`;
}

function channel(seed: string, offset: number) { return Number.parseInt(seed.slice(offset, offset + 2), 16); }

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
