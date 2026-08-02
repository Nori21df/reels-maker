ALTER TYPE "VideoStatus" ADD VALUE IF NOT EXISTS 'GENERATING_TOPIC';
ALTER TYPE "VideoStatus" ADD VALUE IF NOT EXISTS 'GENERATING_SCRIPT';
ALTER TYPE "VideoStatus" ADD VALUE IF NOT EXISTS 'GENERATING_SCENES';
ALTER TYPE "VideoStatus" ADD VALUE IF NOT EXISTS 'SCRIPT_READY';

CREATE TABLE "TopicHistory" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "videoProjectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "angle" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TopicHistory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TopicHistory_videoProjectId_revision_key" ON "TopicHistory"("videoProjectId", "revision");
CREATE INDEX "TopicHistory_seriesId_createdAt_idx" ON "TopicHistory"("seriesId", "createdAt");

ALTER TABLE "TopicHistory" ADD CONSTRAINT "TopicHistory_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "Series"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TopicHistory" ADD CONSTRAINT "TopicHistory_videoProjectId_fkey" FOREIGN KEY ("videoProjectId") REFERENCES "VideoProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
