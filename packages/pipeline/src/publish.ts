import { Prisma } from "@faceless/prisma-phase4";
import { db, PrismaUsageLedger } from "@faceless/db";
import { getConfig } from "@faceless/config";
import { publishVideoEvent, queueNames } from "@faceless/queue";
import { DomainError, logger, type PipelineEvent } from "@faceless/shared";
import { decryptToken, encryptToken, MockSocialProvider, SocialProviderRegistry, YouTubeSocialProvider, type SocialAccountCredentials } from "@faceless/social";
import type { StorageProvider } from "@faceless/storage";
import { PrismaDeadLetterService } from "./prisma";

export type PublishJobData = { publishJobId: string; videoProjectId: string; socialAccountId: string; platform: string; scheduledAt?: string };

export type ConnectedSocialAccount = {
  id: string;
  platform: string;
  externalAccountId: string;
  scope: string[];
  providerMetadata: Record<string, unknown> | null;
  updatedAt: Date;
};

export function createConfiguredSocialProviderRegistry() {
  const config = getConfig();
  const registry = new SocialProviderRegistry();
  if (config.SOCIAL_PROVIDER === "youtube") {
    registry.register(new YouTubeSocialProvider({
      clientId: config.GOOGLE_CLIENT_ID,
      clientSecret: config.GOOGLE_CLIENT_SECRET,
      apiKey: config.YOUTUBE_API_KEY,
      privacyStatus: config.YOUTUBE_PRIVACY_STATUS,
      redirectUri: config.SOCIAL_OAUTH_REDIRECT_URL,
    }));
  } else {
    registry.register(new MockSocialProvider());
  }
  return registry;
}

function mappedEvent(row: { id: string; videoProjectId: string; stage: string; eventType: string; progress: number; message: string | null; metadata: Prisma.JsonValue | null; createdAt: Date }): PipelineEvent {
  return { id: row.id, videoProjectId: row.videoProjectId, stage: row.stage, type: row.eventType, progress: row.progress, message: row.message ?? undefined, metadata: row.metadata as Record<string, unknown> | undefined, createdAt: row.createdAt };
}

async function publish(event: PipelineEvent) {
  try { await publishVideoEvent(event.videoProjectId, event); }
  catch (error) { logger.warn({ videoProjectId: event.videoProjectId, error: String(error) }, "publish.event.publish_failed"); }
}

export class PrismaSocialAccountService {
  async list(userId: string): Promise<ConnectedSocialAccount[]> {
    const accounts = await db.socialAccount.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
    return accounts.map((account) => ({
      id: account.id,
      platform: account.platform,
      externalAccountId: account.externalAccountId,
      scope: account.scope,
      providerMetadata: account.providerMetadata as Record<string, unknown> | null,
      updatedAt: account.updatedAt,
    }));
  }

  async connect(userId: string, platform: string, input: { accessToken: string; refreshToken?: string; expiresAt?: Date; scope: string[]; externalAccountId: string; providerMetadata?: Record<string, unknown> }) {
    const existing = await db.socialAccount.findFirst({ where: { userId, platform, externalAccountId: input.externalAccountId } });
    if (existing) {
      return db.socialAccount.update({
        where: { id: existing.id },
        data: {
          accessTokenEncrypted: encryptToken(input.accessToken, getConfig().TOKEN_ENCRYPTION_KEY),
          refreshTokenEncrypted: input.refreshToken ? encryptToken(input.refreshToken, getConfig().TOKEN_ENCRYPTION_KEY) : null,
          accessTokenExpiresAt: input.expiresAt ?? null,
          scope: input.scope,
          providerMetadata: input.providerMetadata as Prisma.InputJsonValue | undefined,
        },
      });
    }
    return db.socialAccount.create({
      data: {
        userId,
        platform,
        externalAccountId: input.externalAccountId,
        accessTokenEncrypted: encryptToken(input.accessToken, getConfig().TOKEN_ENCRYPTION_KEY),
        refreshTokenEncrypted: input.refreshToken ? encryptToken(input.refreshToken, getConfig().TOKEN_ENCRYPTION_KEY) : null,
        accessTokenExpiresAt: input.expiresAt ?? null,
        scope: input.scope,
        providerMetadata: input.providerMetadata as Prisma.InputJsonValue | undefined,
      },
    });
  }

  async disconnect(userId: string, id: string) {
    const deleted = await db.socialAccount.deleteMany({ where: { id, userId } });
    if (!deleted.count) throw new DomainError("SOCIAL_ACCOUNT_NOT_FOUND", "Social account was not found");
    return { deleted: true };
  }

  async credentials(userId: string, id: string): Promise<SocialAccountCredentials> {
    const account = await db.socialAccount.findFirst({ where: { id, userId } });
    if (!account) throw new DomainError("SOCIAL_ACCOUNT_NOT_FOUND", "Social account was not found");
    return {
      accessToken: decryptToken(account.accessTokenEncrypted, getConfig().TOKEN_ENCRYPTION_KEY),
      refreshToken: account.refreshTokenEncrypted ? decryptToken(account.refreshTokenEncrypted, getConfig().TOKEN_ENCRYPTION_KEY) : undefined,
      expiresAt: account.accessTokenExpiresAt ?? undefined,
    };
  }

  async persistRefreshed(userId: string, id: string, credentials: SocialAccountCredentials, changed: boolean) {
    if (!changed) return;
    await db.socialAccount.update({
      where: { id },
      data: {
        accessTokenEncrypted: encryptToken(credentials.accessToken, getConfig().TOKEN_ENCRYPTION_KEY),
        accessTokenExpiresAt: credentials.expiresAt ?? null,
      },
    });
  }
}

export class PublishJobProcessor {
  private readonly usage = new PrismaUsageLedger();
  private readonly deadLetters = new PrismaDeadLetterService();
  constructor(
    private readonly providers: SocialProviderRegistry,
    private readonly storage: StorageProvider,
    private readonly accounts: PrismaSocialAccountService,
    private readonly privacyStatus: "private" | "unlisted" | "public" = "private",
  ) {}

  async process(data: PublishJobData) {
    const project = await db.videoProject.findFirst({ where: { id: data.videoProjectId }, include: { series: true } });
    if (!project) throw new DomainError("VIDEO_NOT_FOUND", "Video was not found");
    const userId = project.series.userId;
    const account = await db.socialAccount.findFirst({ where: { id: data.socialAccountId, userId } });
    if (!account) throw new DomainError("SOCIAL_ACCOUNT_NOT_FOUND", "The social account was not found or is not owned by this user");
    const provider = this.providers.forPlatform(data.platform);
    const finalAsset = project.finalAssetId ? await db.asset.findFirst({ where: { id: project.finalAssetId, active: true } }) : null;
    if (!finalAsset) throw new DomainError("FINAL_ASSET_REQUIRED", "Render the video before publishing");
    await this.updateJob(data.publishJobId, { status: "RUNNING", errorCode: null, errorMessage: null }, data);
    await db.videoProject.update({ where: { id: data.videoProjectId }, data: { status: "PUBLISHING", currentStage: "PUBLISHING", progress: 90 } });

    const credentials = await this.accounts.credentials(userId, account.id);
    const before = credentials.accessToken;
    const valid = await provider.ensureValidCredentials(credentials);
    await this.accounts.persistRefreshed(userId, account.id, valid, valid.accessToken !== before);

    const body = await this.storage.getObject(finalAsset.objectKey);
    const description = [project.topic, project.series.description].filter(Boolean).join("\n\n").slice(0, 5_000) || `Uploaded by FACeless Studio.`;
    const result = await provider.publishVideo({ body, title: project.title, description, tags: [], privacyStatus: this.privacyStatus }, valid);

    const row = await db.$transaction(async (tx) => {
      await tx.publishJob.update({ where: { id: data.publishJobId }, data: { status: "READY", publishedAt: new Date(), externalPostId: result.externalPostId, errorCode: null, errorMessage: null } });
      const post = await tx.publishedPost.upsert({
        where: { platform_externalPostId: { platform: data.platform, externalPostId: result.externalPostId } },
        create: { socialAccountId: account.id, videoProjectId: data.videoProjectId, platform: data.platform, externalPostId: result.externalPostId, publishedAt: new Date() },
        update: { videoProjectId: data.videoProjectId },
      });
      await tx.videoProject.update({ where: { id: data.videoProjectId }, data: { status: "PUBLISHED", currentStage: "PUBLISHED", progress: 100 } });
      const event = await tx.pipelineEvent.create({ data: { videoProjectId: data.videoProjectId, stage: "PUBLISH", eventType: "publish.completed", progress: 100, message: `Published to ${data.platform}`, metadata: { videoId: result.externalPostId, status: result.status, externalPostId: post.externalPostId, revision: project.revision } } });
      return event;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    await this.usage.record({ userId, seriesId: project.seriesId, videoProjectId: data.videoProjectId, category: "SOCIAL_API", provider: provider.id, operation: "publish-video", quantity: 1, unit: "API_QUOTA_UNIT", metadata: { platform: data.platform, videoId: result.externalPostId, status: result.status } });
    await publish(mappedEvent(row));
    return { externalPostId: result.externalPostId, status: result.status };
  }

  async fail(data: PublishJobData, error: Error, attemptCount: number, exhausted: boolean) {
    const domainError = error instanceof DomainError ? error : new DomainError("PUBLISH_FAILED", error.message, "retryable");
    const reauth = domainError.code === "SOCIAL_REAUTH_REQUIRED";
    const status = reauth ? "REAUTH_REQUIRED" : exhausted ? "FAILED" : "QUEUED";
    await this.updateJob(data.publishJobId, { status, errorCode: domainError.code, errorMessage: domainError.message }, data);
    await db.videoProject.update({ where: { id: data.videoProjectId }, data: { status: "READY", currentStage: "READY", errorCode: null, errorMessage: null } });
    const event = await db.pipelineEvent.create({ data: { videoProjectId: data.videoProjectId, stage: "PUBLISH", eventType: reauth ? "publish.reauth-required" : exhausted ? "publish.failed" : "publish.retrying", progress: 90, message: domainError.message, metadata: { errorCode: domainError.code, attemptCount } } });
    await publish(mappedEvent(event));
    if (exhausted && !reauth) {
      await this.deadLetters.capture({ domain: "publish", queueName: queueNames.publish, originalJobId: data.publishJobId, jobName: `${data.platform}-publish`, videoProjectId: data.videoProjectId, socialAccountId: data.socialAccountId, providerId: data.platform, error: domainError, attemptCount, payload: data });
    }
  }

  private async updateJob(id: string, patch: { status: string; errorCode?: string | null; errorMessage?: string | null }, data: PublishJobData) {
    const existing = await db.publishJob.findUnique({ where: { id } });
    if (existing) {
      await db.publishJob.update({ where: { id }, data: { status: patch.status as never, errorCode: patch.errorCode ?? null, errorMessage: patch.errorMessage ?? null } });
    } else {
      await db.publishJob.create({ data: { id, videoProjectId: data.videoProjectId, socialAccountId: data.socialAccountId, platform: data.platform, status: patch.status as never, scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : null } });
    }
  }
}