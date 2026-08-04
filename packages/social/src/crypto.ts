import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { DomainError } from "@faceless/shared";

export function normalizeEncryptionKey(value?: string): Buffer {
  if (!value) throw new DomainError("TOKEN_ENCRYPTION_KEY_MISSING", "TOKEN_ENCRYPTION_KEY is required to store real platform tokens");
  let decoded: Buffer;
  try { decoded = Buffer.from(value, "base64"); }
  catch { throw new DomainError("INVALID_TOKEN_ENCRYPTION_KEY", "TOKEN_ENCRYPTION_KEY must be a base64 string"); }
  if (decoded.length !== 32) throw new DomainError("INVALID_TOKEN_ENCRYPTION_KEY", "TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes");
  return decoded;
}

const PLAIN_PREFIX = "plain:";

export function encryptToken(plaintext: string, keyValue?: string): string {
  if (!keyValue) return `${PLAIN_PREFIX}${plaintext}`;
  const key = normalizeEncryptionKey(keyValue);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${iv.toString("base64")}.${cipher.getAuthTag().toString("base64")}.${encrypted.toString("base64")}`;
}

export function decryptToken(payload: string, keyValue?: string): string {
  if (payload.startsWith(PLAIN_PREFIX)) return payload.slice(PLAIN_PREFIX.length);
  if (!keyValue) throw new DomainError("TOKEN_ENCRYPTION_KEY_MISSING", "TOKEN_ENCRYPTION_KEY is required to read platform tokens");
  const key = normalizeEncryptionKey(keyValue);
  const [iv, tag, data] = payload.split(".");
  if (!iv || !tag || !data) throw new DomainError("INVALID_ENCRYPTED_TOKEN", "Stored token is malformed");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new DomainError("TOKEN_DECRYPTION_FAILED", "Stored token could not be decrypted; the TOKEN_ENCRYPTION_KEY may have changed");
  }
}
