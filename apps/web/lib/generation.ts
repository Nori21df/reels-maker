import { getConfig } from "@faceless/config";
import { createConfiguredStorage, VideoGenerationService, VisualGenerationService } from "@faceless/pipeline";
import { BullQueueBroker } from "@faceless/queue";

const globalGeneration = globalThis as unknown as { generationService?: VideoGenerationService; visualGenerationService?: VisualGenerationService; generationQueues?: BullQueueBroker };
const queues = globalGeneration.generationQueues ?? new BullQueueBroker(getConfig().REDIS_URL);

export const generationService = globalGeneration.generationService
  ?? new VideoGenerationService(queues);
export const visualGenerationService = globalGeneration.visualGenerationService
  ?? new VisualGenerationService(queues, createConfiguredStorage());

if (process.env.NODE_ENV !== "production") {
  globalGeneration.generationQueues = queues;
  globalGeneration.generationService = generationService;
  globalGeneration.visualGenerationService = visualGenerationService;
}
