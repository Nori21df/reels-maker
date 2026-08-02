ALTER TYPE "VideoStatus" ADD VALUE 'GENERATING_SUBTITLES';
ALTER TYPE "VideoStatus" ADD VALUE 'SUBTITLES_READY';

CREATE TABLE "SubtitleTrack" (
    "id" TEXT NOT NULL,
    "videoProjectId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT,
    "format" TEXT NOT NULL DEFAULT 'ass',
    "preset" TEXT NOT NULL DEFAULT 'short-bold',
    "durationMs" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SubtitleTrack_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SubtitleCue" (
    "id" TEXT NOT NULL,
    "subtitleTrackId" TEXT NOT NULL,
    "videoProjectId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "cueIndex" INTEGER NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "wordData" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SubtitleCue_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubtitleTrack_assetId_key" ON "SubtitleTrack"("assetId");
CREATE UNIQUE INDEX "SubtitleTrack_videoProjectId_revision_key" ON "SubtitleTrack"("videoProjectId", "revision");
CREATE INDEX "SubtitleTrack_videoProjectId_active_idx" ON "SubtitleTrack"("videoProjectId", "active");
CREATE UNIQUE INDEX "SubtitleCue_subtitleTrackId_cueIndex_key" ON "SubtitleCue"("subtitleTrackId", "cueIndex");
CREATE INDEX "SubtitleCue_videoProjectId_revision_cueIndex_idx" ON "SubtitleCue"("videoProjectId", "revision", "cueIndex");

ALTER TABLE "SubtitleTrack" ADD CONSTRAINT "SubtitleTrack_videoProjectId_fkey" FOREIGN KEY ("videoProjectId") REFERENCES "VideoProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubtitleTrack" ADD CONSTRAINT "SubtitleTrack_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SubtitleCue" ADD CONSTRAINT "SubtitleCue_subtitleTrackId_fkey" FOREIGN KEY ("subtitleTrackId") REFERENCES "SubtitleTrack"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubtitleCue" ADD CONSTRAINT "SubtitleCue_videoProjectId_fkey" FOREIGN KEY ("videoProjectId") REFERENCES "VideoProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
