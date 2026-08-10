# Local infrastructure

The Windows setup uses an installed PostgreSQL service and Memurai, configured through `DATABASE_URL` and `REDIS_URL`. Native services are the supported local workflow.

Media is written through the storage abstraction to `data/storage` by default. S3 and R2 use the same `S3CompatibleStorageProvider` configuration when remote storage is needed.
