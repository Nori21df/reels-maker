import sharp from "sharp";
import { imageGenerationInputSchema, type AIProvider, type AIRequest, type AIResult, type ImageGenerationOutput } from "@faceless/ai";

export class TestImageProvider implements AIProvider {
  readonly id = "test-image";
  readonly capability = "image" as const;

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    const input = imageGenerationInputSchema.parse(request.input);
    const body = await sharp({ create: { width: input.width, height: input.height, channels: 3, background: "#345678" } }).webp().toBuffer();
    return { output: { body, mimeType: "image/webp", width: input.width, height: input.height } as ImageGenerationOutput as T, model: "test-image-v1", usage: { quantity: 1, unit: "IMAGE", estimatedCostUsd: 0 } };
  }
}
