# Local infrastructure

The primary Windows setup uses an installed PostgreSQL service and Memurai, configured through `DATABASE_URL` and `REDIS_URL`. No Docker or WSL dependency is required.

`docker compose up -d` remains an optional way to start PostgreSQL 17 and Redis 7. Media is written through the storage abstraction to `data/storage` by default. S3, R2, and MinIO use the same `S3CompatibleStorageProvider` configuration.
