ALTER TYPE "VideoStatus" ADD VALUE IF NOT EXISTS 'GENERATING_VOICE';
ALTER TYPE "VideoStatus" ADD VALUE IF NOT EXISTS 'VOICE_READY';

CREATE TABLE "VoiceTrack" (
    "id" TEXT NOT NULL,
    "videoProjectId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "voiceId" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "sampleRate" INTEGER NOT NULL DEFAULT 48000,
    "channels" INTEGER NOT NULL DEFAULT 1,
    "revision" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VoiceTrack_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "VoiceTrack_assetId_key" ON "VoiceTrack"("assetId");
CREATE UNIQUE INDEX "VoiceTrack_videoProjectId_revision_key" ON "VoiceTrack"("videoProjectId", "revision");
CREATE INDEX "VoiceTrack_videoProjectId_active_idx" ON "VoiceTrack"("videoProjectId", "active");

ALTER TABLE "VoiceTrack" ADD CONSTRAINT "VoiceTrack_videoProjectId_fkey" FOREIGN KEY ("videoProjectId") REFERENCES "VideoProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VoiceTrack" ADD CONSTRAINT "VoiceTrack_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
