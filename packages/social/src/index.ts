import { DomainError } from "@faceless/shared";

export type SocialAccountCredentials = { accessToken: string; refreshToken?: string; expiresAt?: Date; reauthRequired?: boolean };
export type PublishResult = { externalPostId: string; status: "PUBLISHED" | "PROCESSING" };
export type AnalyticsResult = { views: number; likes: number; comments: number; shares: number };

export interface SocialProvider {
  id: string;
  platform: "youtube" | "tiktok" | "instagram";
  ensureValidCredentials(account: SocialAccountCredentials): Promise<SocialAccountCredentials>;
  publishVideo(objectKey: string, account: SocialAccountCredentials): Promise<PublishResult>;
  getAnalytics(externalPostId: string): Promise<AnalyticsResult>;
}

export class SocialProviderRegistry {
  private readonly providers = new Map<string, SocialProvider>();
  register(provider: SocialProvider) { if (this.providers.has(provider.id)) throw new DomainError("DUPLICATE_SOCIAL_PROVIDER", provider.id); this.providers.set(provider.id, provider); }
  get(id: string) { const provider = this.providers.get(id); if (!provider) throw new DomainError("SOCIAL_PROVIDER_NOT_FOUND", id); return provider; }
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
  async publishVideo(objectKey: string) { return { externalPostId: `mock-${objectKey.replace(/\W/g, "-")}`, status: "PUBLISHED" as const }; }
  async getAnalytics() { return { views: 1200, likes: 87, comments: 9, shares: 12 }; }
}

