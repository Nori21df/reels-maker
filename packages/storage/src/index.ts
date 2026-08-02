import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { UsageLedger } from "@faceless/shared";
import { DomainError } from "@faceless/shared";

export type PutObjectInput = {
  key: string;
  body: Buffer | Uint8Array;
  contentType: string;
  userId?: string;
  videoProjectId?: string;
};

export type StoredObject = { key: string; hash: string; size: number; contentType: string };

export interface StorageProvider {
  putObject(input: PutObjectInput): Promise<StoredObject>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  objectExists(key: string): Promise<boolean>;
  getSignedUrl(key: string, options?: { expiresIn?: number }): Promise<string>;
}

function safeKey(key: string) {
  const normalized = key.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!normalized || normalized.split("/").includes("..")) throw new DomainError("INVALID_OBJECT_KEY", "Object key is unsafe");
  return normalized;
}

export class LocalStorageProvider implements StorageProvider {
  constructor(private readonly root: string, private readonly usage?: UsageLedger) {}

  private resolve(key: string) {
    const resolvedRoot = path.resolve(this.root);
    const resolved = path.resolve(resolvedRoot, safeKey(key));
    if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new DomainError("INVALID_OBJECT_KEY", "Object key escapes storage root");
    }
    return resolved;
  }

  async putObject(input: PutObjectInput) {
    const body = Buffer.from(input.body);
    const target = this.resolve(input.key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, body);
    await this.usage?.record({
      userId: input.userId,
      videoProjectId: input.videoProjectId,
      category: "STORAGE_WRITE",
      operation: "putObject",
      quantity: body.byteLength,
      unit: "BYTE",
      metadata: { key: safeKey(input.key), contentType: input.contentType },
    });
    return {
      key: safeKey(input.key),
      hash: createHash("sha256").update(body).digest("hex"),
      size: body.byteLength,
      contentType: input.contentType,
    };
  }

  async getObject(key: string) {
    const body = await readFile(this.resolve(key));
    await this.usage?.record({ category: "STORAGE_READ", operation: "getObject", quantity: body.byteLength, unit: "BYTE", metadata: { key } });
    return body;
  }
  async deleteObject(key: string) { await rm(this.resolve(key), { force: true }); }
  async objectExists(key: string) { try { await stat(this.resolve(key)); return true; } catch { return false; } }
  async getSignedUrl(key: string) { return `/api/storage/${encodeURIComponent(safeKey(key))}`; }
}

export class S3CompatibleStorageProvider implements StorageProvider {
  private readonly client: S3Client;
  constructor(
    private readonly bucket: string,
    options: { endpoint?: string; region: string; accessKeyId: string; secretAccessKey: string; forcePathStyle?: boolean },
    private readonly usage?: UsageLedger,
  ) {
    this.client = new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      forcePathStyle: options.forcePathStyle,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
    });
  }
  async putObject(input: PutObjectInput) {
    const body = Buffer.from(input.body);
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: safeKey(input.key), Body: body, ContentType: input.contentType }));
    await this.usage?.record({ userId: input.userId, videoProjectId: input.videoProjectId, category: "STORAGE_WRITE", operation: "putObject", quantity: body.byteLength, unit: "BYTE", metadata: { key: safeKey(input.key), contentType: input.contentType } });
    return { key: safeKey(input.key), hash: createHash("sha256").update(body).digest("hex"), size: body.byteLength, contentType: input.contentType };
  }
  async getObject(key: string) {
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: safeKey(key) }));
    if (!response.Body) throw new DomainError("OBJECT_NOT_FOUND", `Object ${key} has no body`);
    const body = Buffer.from(await response.Body.transformToByteArray());
    await this.usage?.record({ category: "STORAGE_READ", operation: "getObject", quantity: body.byteLength, unit: "BYTE", metadata: { key } });
    return body;
  }
  async deleteObject(key: string) { await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: safeKey(key) })); }
  async objectExists(key: string) { try { await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: safeKey(key) })); return true; } catch { return false; } }
  async getSignedUrl(key: string, options?: { expiresIn?: number }) {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: safeKey(key) }), { expiresIn: options?.expiresIn ?? 900 });
  }
}
