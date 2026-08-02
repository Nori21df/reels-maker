import { getConfig } from "@faceless/config";
import { VideoGenerationService } from "@faceless/pipeline";
import { BullQueueBroker } from "@faceless/queue";

const globalGeneration = globalThis as unknown as { generationService?: VideoGenerationService };

export const generationService = globalGeneration.generationService
  ?? new VideoGenerationService(new BullQueueBroker(getConfig().REDIS_URL));

if (process.env.NODE_ENV !== "production") globalGeneration.generationService = generationService;
