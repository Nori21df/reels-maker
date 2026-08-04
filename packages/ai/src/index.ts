import { DomainError, logger, normalizeProviderError, type UsageLedger } from "@faceless/shared";

export type AICapability = "llm" | "image" | "tts";
export type AITask = "topic-generation" | "script-generation" | "scene-generation" | "image-generation" | "tts";
export type AIRequest = { task: AITask; input: unknown; userId?: string; seriesId?: string; videoProjectId?: string };
export type AIResult<T = unknown> = { output: T; usage: { quantity: number; unit: string; estimatedCostUsd?: number; inputTokens?: number; outputTokens?: number }; model?: string; provider?: string };

export interface AIProvider {
  id: string;
  capability: AICapability;
  execute<T>(request: AIRequest): Promise<AIResult<T>>;
}

export type ProviderRegistration = {
  provider: AIProvider;
  enabled: boolean;
  priority: number;
  models: string[];
  costProfile?: Record<string, number>;
  quotaProfile?: Record<string, number>;
};

export class AIProviderRegistry {
  private readonly registrations = new Map<string, ProviderRegistration>();
  register(registration: ProviderRegistration) {
    if (this.registrations.has(registration.provider.id)) throw new DomainError("DUPLICATE_PROVIDER", registration.provider.id);
    this.registrations.set(registration.provider.id, registration);
  }
  get(id: string) { return this.registrations.get(id); }
  forCapability(capability: AICapability) {
    return [...this.registrations.values()].filter((item) => item.enabled && item.provider.capability === capability).sort((a, b) => a.priority - b.priority);
  }
}

type CircuitState = { state: "CLOSED" | "OPEN" | "HALF_OPEN"; failures: number; openedAt?: number; successCount: number; failureCount: number };
export class CircuitBreaker {
  private readonly states = new Map<string, CircuitState>();
  constructor(private readonly threshold = 3, private readonly cooldownMs = 30_000, private readonly now = () => Date.now()) {}
  state(providerId: string) {
    const current = this.states.get(providerId) ?? { state: "CLOSED" as const, failures: 0, successCount: 0, failureCount: 0 };
    if (current.state === "OPEN" && current.openedAt !== undefined && this.now() - current.openedAt >= this.cooldownMs) current.state = "HALF_OPEN";
    this.states.set(providerId, current);
    return current.state;
  }
  canExecute(providerId: string) { return this.state(providerId) !== "OPEN"; }
  success(providerId: string) {
    const current = this.states.get(providerId) ?? { state: "CLOSED" as const, failures: 0, successCount: 0, failureCount: 0 };
    Object.assign(current, { state: "CLOSED", failures: 0, openedAt: undefined, successCount: current.successCount + 1 });
    this.states.set(providerId, current);
  }
  failure(providerId: string) {
    const current = this.states.get(providerId) ?? { state: "CLOSED" as const, failures: 0, successCount: 0, failureCount: 0 };
    current.failures += 1; current.failureCount += 1;
    if (current.failures >= this.threshold || current.state === "HALF_OPEN") Object.assign(current, { state: "OPEN", openedAt: this.now() });
    this.states.set(providerId, current);
  }
}

export interface QuotaTracker { canExecute(providerId: string, task: AITask): Promise<boolean>; consume(providerId: string, task: AITask): Promise<void>; }
export class MemoryQuotaTracker implements QuotaTracker {
  private readonly exhausted = new Set<string>();
  exhaust(providerId: string, task: AITask) { this.exhausted.add(`${providerId}:${task}`); }
  async canExecute(providerId: string, task: AITask) { return !this.exhausted.has(`${providerId}:${task}`); }
  async consume() {}
}

export type RetryPolicy = { attempts: number; timeoutMs: number };
const defaultPolicies: Record<AICapability, RetryPolicy> = {
  llm: { attempts: 3, timeoutMs: 45_000 },
  image: { attempts: 2, timeoutMs: 120_000 },
  tts: { attempts: 3, timeoutMs: 90_000 },
};
const taskCapabilities: Record<AITask, AICapability> = {
  "topic-generation": "llm", "script-generation": "llm", "scene-generation": "llm", "image-generation": "image", tts: "tts",
};

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DomainError("PROVIDER_TIMEOUT", "Provider timed out", "retryable")), timeoutMs); });
  try { return await Promise.race([operation, timeout]); } finally { if (timer) clearTimeout(timer); }
}

export class AIRouter {
  constructor(
    private readonly registry: AIProviderRegistry,
    private readonly circuit: CircuitBreaker,
    private readonly quota: QuotaTracker,
    private readonly usage: UsageLedger,
    private readonly policies = defaultPolicies,
  ) {}

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    const capability = taskCapabilities[request.task];
    const candidates = this.registry.forCapability(capability);
    let lastError: unknown;
    for (const candidate of candidates) {
      if (!this.circuit.canExecute(candidate.provider.id) || !(await this.quota.canExecute(candidate.provider.id, request.task))) continue;
      const policy = this.policies[capability];
      for (let attempt = 1; attempt <= policy.attempts; attempt++) {
        try {
          const result = await withTimeout(candidate.provider.execute<T>(request), policy.timeoutMs);
          this.circuit.success(candidate.provider.id);
          await this.quota.consume(candidate.provider.id, request.task);
          await this.usage.record({
            userId: request.userId, seriesId: request.seriesId, videoProjectId: request.videoProjectId,
            category: capability === "llm" ? "LLM" : capability === "image" ? "IMAGE_GENERATION" : "TTS",
            provider: candidate.provider.id, model: result.model, operation: request.task,
            quantity: result.usage.quantity, unit: result.usage.unit, estimatedCostUsd: result.usage.estimatedCostUsd,
            metadata: result.usage.inputTokens === undefined ? undefined : { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens },
          });
          return { ...result, provider: candidate.provider.id };
        } catch (error) {
          const normalized = normalizeProviderError(error);
          const providerError = error instanceof DomainError
            ? error
            : new DomainError(normalized.code ?? "PROVIDER_EXECUTION_FAILED", normalized.message, normalized.retryable ? "retryable" : "permanent", { status: normalized.status, provider: candidate.provider.id });
          lastError = providerError;
          const retryable = providerError.kind === "retryable";
          logger.warn({ provider: candidate.provider.id, task: request.task, sceneId: typeof (request.input as { sceneIndex?: unknown })?.sceneIndex === "number" ? (request.input as { sceneIndex: number }).sceneIndex : undefined, attempt, status: normalized.status, message: normalized.message, retryable }, "image.provider.failed");
          if (!retryable || attempt === policy.attempts) {
            if (retryable) this.circuit.failure(candidate.provider.id);
            break;
          }
        }
      }
    }
    const normalized = normalizeProviderError(lastError);
    throw new DomainError("NO_AI_PROVIDER_AVAILABLE", `No healthy provider could execute the task. Last error: ${normalized.message}`, normalized.retryable ? "retryable" : "permanent", { cause: normalized.message, causeCode: normalized.code, status: normalized.status });
  }
}

export class MockAIProvider implements AIProvider {
  constructor(public readonly id: string, public readonly capability: AICapability, private readonly behavior: "success" | "retryable-failure" | "permanent-failure" = "success") {}
  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (this.behavior === "retryable-failure") throw new DomainError("MOCK_OVERLOAD", "Mock provider overloaded", "retryable");
    if (this.behavior === "permanent-failure") throw new DomainError("MOCK_REJECTED", "Mock provider rejected request", "permanent");
    return { output: { mock: true, task: request.task, input: request.input } as T, model: "mock-v1", usage: { quantity: 1, unit: "REQUEST", estimatedCostUsd: 0 } };
  }
}

export * from "./generation";
export * from "./images";
export * from "./tts";
