DROP INDEX "SubtitleTrack_videoProjectId_revision_key";
CREATE UNIQUE INDEX "SubtitleTrack_videoProjectId_revision_version_key" ON "SubtitleTrack"("videoProjectId", "revision", "version");
