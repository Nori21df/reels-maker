export type SocialAccountCredentials = { accessToken: string; refreshToken?: string; expiresAt?: Date; reauthRequired?: boolean };
export type PublishResult = { externalPostId: string; status: "PUBLISHED" | "PROCESSING" };
export type AnalyticsResult = { views: number; likes: number; comments: number; shares: number };
export type PublishVideoInput = {
  body: Buffer;
  title: string;
  description: string;
  tags?: string[];
  privacyStatus?: "private" | "unlisted" | "public";
};

export interface SocialProvider {
  id: string;
  platform: "youtube" | "tiktok" | "instagram";
  ensureValidCredentials(account: SocialAccountCredentials): Promise<SocialAccountCredentials>;
  publishVideo(video: PublishVideoInput, account: SocialAccountCredentials): Promise<PublishResult>;
  getAnalytics(externalPostId: string, account: SocialAccountCredentials): Promise<AnalyticsResult>;
}