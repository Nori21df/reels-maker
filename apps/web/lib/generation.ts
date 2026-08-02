import { getConfig } from "@faceless/config";
import { createConfiguredStorage, createVideoRenderService, SubtitleGenerationService, VideoGenerationService, VideoRenderService, VisualGenerationService, VoiceGenerationService } from "@faceless/pipeline";
import { BullQueueBroker } from "@faceless/queue";

const globalGeneration = globalThis as unknown as { generationService?: VideoGenerationService; visualGenerationService?: VisualGenerationService; voiceGenerationService?: VoiceGenerationService; subtitleGenerationService?: SubtitleGenerationService; videoRenderService?: VideoRenderService; generationQueues?: BullQueueBroker };
const queues = globalGeneration.generationQueues ?? new BullQueueBroker(getConfig().REDIS_URL);

export const generationService = globalGeneration.generationService
  ?? new VideoGenerationService(queues);
export const visualGenerationService = globalGeneration.visualGenerationService
  ?? new VisualGenerationService(queues, createConfiguredStorage());
export const voiceGenerationService = globalGeneration.voiceGenerationService
  ?? new VoiceGenerationService(queues);
export const subtitleGenerationService = globalGeneration.subtitleGenerationService
  ?? new SubtitleGenerationService(queues);
export const videoRenderService = globalGeneration.videoRenderService
  ?? createVideoRenderService(queues);

if (process.env.NODE_ENV !== "production") {
  globalGeneration.generationQueues = queues;
  globalGeneration.generationService = generationService;
  globalGeneration.visualGenerationService = visualGenerationService;
  globalGeneration.voiceGenerationService = voiceGenerationService;
  globalGeneration.subtitleGenerationService = subtitleGenerationService;
  globalGeneration.videoRenderService = videoRenderService;
}
