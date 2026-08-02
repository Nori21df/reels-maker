# Renderer

Phase 0 defines immutable manifests, asset resolution, scene-cache hashing, and an independent execution policy. It does not invoke FFmpeg. The Phase 6 renderer will resolve asset IDs through PostgreSQL and StorageProvider, generate cached intermediates, compose the final file, validate it with ffprobe, and write usage records.

