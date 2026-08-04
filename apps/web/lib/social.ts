import { getConfig } from "@faceless/config";
import { createConfiguredSocialProviderRegistry, PrismaSocialAccountService, PublishService } from "@faceless/pipeline";
import { BullQueueBroker } from "@faceless/queue";
import { YouTubeSocialProvider } from "@faceless/social";

const globalSocial = globalThis as unknown as { socialQueues?: BullQueueBroker; socialAccountService?: PrismaSocialAccountService; publishService?: PublishService; socialRegistry?: ReturnType<typeof createConfiguredSocialProviderRegistry> };

const queues = globalSocial.socialQueues ?? new BullQueueBroker(getConfig().REDIS_URL);
export const socialAccountService = globalSocial.socialAccountService ?? new PrismaSocialAccountService();
export const publishService = globalSocial.publishService ?? new PublishService(queues);
export const socialRegistry = globalSocial.socialRegistry ?? createConfiguredSocialProviderRegistry();

export function createYoutubeOAuthProvider(origin: string) {
  const config = getConfig();
  const redirectUri = config.SOCIAL_OAUTH_REDIRECT_URL ?? `${origin}/api/social/oauth/callback`;
  return new YouTubeSocialProvider({ clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET, redirectUri });
}

if (process.env.NODE_ENV !== "production") {
  globalSocial.socialQueues = queues;
  globalSocial.socialAccountService = socialAccountService;
  globalSocial.publishService = publishService;
  globalSocial.socialRegistry = socialRegistry;
}
