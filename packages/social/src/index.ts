import { DomainError } from "@faceless/shared";
import type { PublishVideoInput, SocialAccountCredentials, SocialProvider } from "./types";

export * from "./types";
export * from "./crypto";
export * from "./youtube";

export class SocialProviderRegistry {
  private readonly providers = new Map<string, SocialProvider>();
  register(provider: SocialProvider) { if (this.providers.has(provider.id)) throw new DomainError("DUPLICATE_SOCIAL_PROVIDER", provider.id); this.providers.set(provider.id, provider); }
  get(id: string) { const provider = this.providers.get(id); if (!provider) throw new DomainError("SOCIAL_PROVIDER_NOT_FOUND", id); return provider; }
  forPlatform(platform: string) {
    const provider = [...this.providers.values()].find((item) => item.platform === platform);
    if (!provider) throw new DomainError("SOCIAL_PROVIDER_NOT_FOUND", `No social provider is registered for platform ${platform}`);
    return provider;
  }
}

export class MockSocialProvider implements SocialProvider {
  readonly id = "mock-social";
  readonly platform = "youtube" as const;
  async ensureValidCredentials(account: SocialAccountCredentials) {
    if (account.reauthRequired || (!account.accessToken && !account.refreshToken)) throw new DomainError("SOCIAL_REAUTH_REQUIRED", "Reconnect the social account");
    if (account.expiresAt && account.expiresAt <= new Date()) {
      if (!account.refreshToken) throw new DomainError("SOCIAL_REAUTH_REQUIRED", "Refresh token is unavailable");
      return { ...account, accessToken: "mock-refreshed-access-token", expiresAt: new Date(Date.now() + 3_600_000) };
    }
    return account;
  }
  async publishVideo(video: PublishVideoInput) {
    const slug = video.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    return { externalPostId: `mock-${slug}-${Date.now()}`, status: "PUBLISHED" as const };
  }
  async getAnalytics() { return { views: 1200, likes: 87, comments: 9, shares: 12 }; }
}
