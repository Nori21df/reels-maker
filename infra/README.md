# Local infrastructure

`docker compose up -d` starts PostgreSQL 17 and Redis 7. Media is written through the storage abstraction to `data/storage` by default. S3, R2, and MinIO use the same `S3CompatibleStorageProvider` configuration.

