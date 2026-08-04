import { createHash } from "node:crypto";
import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: process.env.SERVICE_NAME ?? "faceless" },
});

export function stableHash(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(normalize);
    if (input && typeof input === "object") {
      return Object.fromEntries(
        Object.entries(input as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, item]) => [key, normalize(item)]),
      );
    }
    return input;
  };
  return createHash("sha256").update(JSON.stringify(normalize(value))).digest("hex");
}

export type ErrorKind = "retryable" | "permanent";

export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly kind: ErrorKind = "permanent",
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export type NormalizedProviderError = {
  provider?: string;
  status?: number;
  code?: string;
  message: string;
  retryable?: boolean;
};

export function normalizeProviderError(error: unknown): NormalizedProviderError {
  if (error instanceof DomainError) {
    const status = typeof error.details?.status === "number" ? error.details.status : undefined;
    return { provider: typeof error.details?.provider === "string" ? error.details.provider : undefined, status, code: error.code, message: error.message || "Unknown provider error", retryable: error.kind === "retryable" };
  }
  if (typeof error === "string") return { message: error || "Unknown provider error" };
  if (error instanceof Error) {
    const candidate = error as Error & { code?: unknown; status?: unknown; response?: { status?: unknown; data?: unknown }; cause?: unknown };
    const response = candidate.response;
    const status = typeof response?.status === "number" ? response.status : typeof candidate.status === "number" ? candidate.status : undefined;
    const body = response?.data;
    const bodyMessage = body && typeof body === "object" ? providerErrorMessage(body) : typeof body === "string" ? body : undefined;
    const code = typeof candidate.code === "string" ? candidate.code : undefined;
    return { status, code, message: bodyMessage || error.message || "Unknown provider error", retryable: isRetryableProviderFailure(status, code) };
  }
  if (error && typeof error === "object") {
    const candidate = error as { provider?: unknown; status?: unknown; code?: unknown; detail?: unknown; error?: unknown; message?: unknown; response?: { status?: unknown; data?: unknown } };
    const status = typeof candidate.response?.status === "number" ? candidate.response.status : typeof candidate.status === "number" ? candidate.status : undefined;
    const body = candidate.response?.data;
    return {
      provider: typeof candidate.provider === "string" ? candidate.provider : undefined,
      status,
      code: typeof candidate.code === "string" ? candidate.code : undefined,
      message: (typeof body === "string" ? body : providerErrorMessage(body)) || providerErrorMessage(candidate) || "Unknown provider error",
      retryable: isRetryableProviderFailure(status, typeof candidate.code === "string" ? candidate.code : undefined),
    };
  }
  return { message: "Unknown provider error" };
}

function providerErrorMessage(value: unknown): string | undefined {
  if (typeof value === "string") return value || undefined;
  if (!value || typeof value !== "object") return undefined;
  const record = value as { message?: unknown; detail?: unknown; error?: unknown };
  for (const item of [record.message, record.detail, record.error]) {
    if (typeof item === "string" && item) return item;
    if (item && typeof item === "object") {
      const nested = providerErrorMessage(item);
      if (nested) return nested;
    }
  }
  try { return JSON.stringify(value); } catch { return undefined; }
}

function isRetryableProviderFailure(status: number | undefined, code?: string) {
  return status === 408 || status === 409 || status === 429 || (status !== undefined && status >= 500)
    || ["ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EAI_AGAIN", "ENETUNREACH", "ENOTFOUND", "ERR_NETWORK", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"].includes(code ?? "");
}

export type PipelineEvent = {
  id: string;
  videoProjectId: string;
  stage: string;
  type: string;
  progress: number;
  message?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
};

export type UsageInput = {
  userId?: string;
  seriesId?: string;
  videoProjectId?: string;
  category: string;
  provider?: string;
  model?: string;
  operation: string;
  quantity: number;
  unit: string;
  estimatedCostUsd?: number;
  metadata?: Record<string, unknown>;
};

export interface UsageLedger {
  record(input: UsageInput): Promise<void>;
}

export class MemoryUsageLedger implements UsageLedger {
  readonly records: UsageInput[] = [];
  async record(input: UsageInput) { this.records.push(structuredClone(input)); }
}

export * from "./series";
export * from "./scene";
