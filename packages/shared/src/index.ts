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
