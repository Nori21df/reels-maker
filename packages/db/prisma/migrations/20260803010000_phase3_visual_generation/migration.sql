ALTER TYPE "VideoStatus" ADD VALUE IF NOT EXISTS 'GENERATING_VISUALS';
ALTER TYPE "VideoStatus" ADD VALUE IF NOT EXISTS 'VISUALS_READY';

ALTER TABLE "VideoProject" ADD COLUMN "visualStylePrefix" TEXT;
ALTER TABLE "Asset" ADD COLUMN "lineageKey" TEXT;
ALTER TABLE "Asset" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'generated';

CREATE INDEX "Asset_videoProjectId_lineageKey_version_idx" ON "Asset"("videoProjectId", "lineageKey", "version");
