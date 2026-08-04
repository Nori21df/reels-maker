-- Phase 7: user music library and lightweight scene editor.
CREATE TABLE "MusicTrack" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "artist" TEXT NOT NULL,
    "genre" TEXT NOT NULL,
    "mood" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "objectKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "isLibraryDefault" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MusicTrack_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "VideoProject" ADD COLUMN "musicTrackId" TEXT;
ALTER TABLE "Scene" ADD COLUMN "motion" TEXT;
ALTER TABLE "Scene" ADD COLUMN "transition" TEXT;
ALTER TABLE "Scene" ADD COLUMN "narrationOverride" TEXT;

CREATE UNIQUE INDEX "MusicTrack_userId_contentHash_key" ON "MusicTrack"("userId", "contentHash");
CREATE INDEX "VideoProject_musicTrackId_idx" ON "VideoProject"("musicTrackId");
ALTER TABLE "MusicTrack" ADD CONSTRAINT "MusicTrack_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VideoProject" ADD CONSTRAINT "VideoProject_musicTrackId_fkey" FOREIGN KEY ("musicTrackId") REFERENCES "MusicTrack"("id") ON DELETE SET NULL ON UPDATE CASCADE;