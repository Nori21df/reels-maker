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
  concurrency?: number;
};

export type SkippedProvider = { provider: string; reason: "circuit-open" | "quota-exhausted"; circuitState?: CircuitState["state"] };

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
    if (current.state === "OPEN" && current.openedAt !== undefined && this.now() - current.openedAt >= this.cooldownMs) {
      current.state = "HALF_OPEN";
      this.states.set(providerId, current);
      logger.info({ provider: providerId }, "ai.circuit.half_open");
    } else {
      this.states.set(providerId, current);
    }
    return current.state;
  }
  canExecute(providerId: string) { return this.state(providerId) !== "OPEN"; }
  success(providerId: string) {
    const current = this.states.get(providerId) ?? { state: "CLOSED" as const, failures: 0, successCount: 0, failureCount: 0 };
    const wasOpen = current.state !== "CLOSED";
    Object.assign(current, { state: "CLOSED", failures: 0, openedAt: undefined, successCount: current.successCount + 1 });
    this.states.set(providerId, current);
    if (wasOpen) logger.info({ provider: providerId }, "ai.circuit.closed");
  }
  failure(providerId: string) {
    const current = this.states.get(providerId) ?? { state: "CLOSED" as const, failures: 0, successCount: 0, failureCount: 0 };
    const shouldOpen = current.state === "HALF_OPEN" || current.failures + 1 >= this.threshold;
    current.failures += 1;
    current.failureCount += 1;
    if (shouldOpen && current.state !== "OPEN") {
      Object.assign(current, { state: "OPEN", openedAt: this.now() });
      this.states.set(providerId, current);
      logger.info({ provider: providerId, failures: current.failures, threshold: this.threshold }, "ai.circuit.opened");
      return;
    }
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
  // Local long-form synthesis can legitimately take several minutes on a
  // consumer GPU. Keep the timeout above the longest supported video render
  // window so a healthy request is not abandoned and retried concurrently.
  tts: { attempts: 3, timeoutMs: 30 * 60_000 },
};
const taskCapabilities: Record<AITask, AICapability> = {
  "topic-generation": "llm", "script-generation": "llm", "scene-generation": "llm", "image-generation": "image", tts: "tts",
};

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DomainError("PROVIDER_TIMEOUT", "Provider timed out", "retryable")), timeoutMs); });
  try { return await Promise.race([operation, timeout]); } finally { if (timer) clearTimeout(timer); }
}

class AsyncSemaphore {
  private readonly waiters: Array<() => void> = [];
  private active = 0;
  constructor(private readonly limit: number) {}
  run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active < this.limit) {
      this.active += 1;
      return this.guarded(task);
    }
    return new Promise<T>((resolve, reject) => {
      this.waiters.push(() => { this.guarded(task).then(resolve, reject); });
    });
  }
  private guarded<T>(task: () => Promise<T>): Promise<T> {
    try { return task().finally(() => this.release()); }
    catch (error) { this.release(); return Promise.reject(error); }
  }
  private release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.active -= 1;
  }
}

export class AIRouter {
  private readonly semaphores = new Map<string, AsyncSemaphore>();
  constructor(
    private readonly registry: AIProviderRegistry,
    private readonly circuit: CircuitBreaker,
    private readonly quota: QuotaTracker,
    private readonly usage: UsageLedger,
    private readonly policies = defaultPolicies,
  ) {}

  private sceneIdOf(request: AIRequest): number | undefined {
    const input = request.input as { sceneIndex?: unknown };
    return typeof input?.sceneIndex === "number" ? input.sceneIndex : undefined;
  }

  private concurrencyFor(candidate: ProviderRegistration): number {
    if (candidate.concurrency !== undefined && candidate.concurrency > 0) return candidate.concurrency;
    return candidate.provider.capability === "image" ? 3 : Number.POSITIVE_INFINITY;
  }

  private runWithConcurrency<T>(providerId: string, concurrency: number, task: () => Promise<T>): Promise<T> {
    if (!Number.isFinite(concurrency)) return task();
    let semaphore = this.semaphores.get(providerId);
    if (!semaphore) { semaphore = new AsyncSemaphore(concurrency); this.semaphores.set(providerId, semaphore); }
    return semaphore.run(task);
  }

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    const capability = taskCapabilities[request.task];
    const candidates = this.registry.forCapability(capability);
    const sceneId = this.sceneIdOf(request);
    logger.info({
      task: request.task,
      ...(sceneId === undefined ? {} : { sceneId }),
      candidateProviders: candidates.map((candidate) => candidate.provider.id),
    }, "ai.router.started");
    if (candidates.length === 0) {
      throw new DomainError("NO_AI_PROVIDER_AVAILABLE", `No ${capability} provider is configured`, "permanent", { task: request.task, ...(sceneId === undefined ? {} : { sceneId }) });
    }
    const skippedProviders: SkippedProvider[] = [];
    const providersAttempted: string[] = [];
    let lastError: DomainError | undefined;
    let lastProviderId: string | undefined;
    let lastAttempt: number | undefined;
    for (const candidate of candidates) {
      const providerId = candidate.provider.id;
      const circuitState = this.circuit.state(providerId);
      if (circuitState === "OPEN") {
        skippedProviders.push({ provider: providerId, reason: "circuit-open", circuitState });
        logger.warn({ provider: providerId, task: request.task, ...(sceneId === undefined ? {} : { sceneId }), circuitState }, "ai.provider.skipped");
        continue;
      }
      if (!(await this.quota.canExecute(providerId, request.task))) {
        skippedProviders.push({ provider: providerId, reason: "quota-exhausted" });
        logger.warn({ provider: providerId, task: request.task, ...(sceneId === undefined ? {} : { sceneId }), reason: "quota-exhausted" }, "ai.provider.skipped");
        continue;
      }
      const policy = this.policies[capability];
      const concurrency = this.concurrencyFor(candidate);
      providersAttempted.push(providerId);
      for (let attempt = 1; attempt <= policy.attempts; attempt++) {
        try {
          const result = await this.runWithConcurrency(providerId, concurrency, () => withTimeout(candidate.provider.execute<T>(request), policy.timeoutMs));
          this.circuit.success(providerId);
          await this.quota.consume(providerId, request.task);
          await this.usage.record({
            userId: request.userId, seriesId: request.seriesId, videoProjectId: request.videoProjectId,
            category: capability === "llm" ? "LLM" : capability === "image" ? "IMAGE_GENERATION" : "TTS",
            provider: candidate.provider.id, model: result.model, operation: request.task,
            quantity: result.usage.quantity, unit: result.usage.unit, estimatedCostUsd: result.usage.estimatedCostUsd,
            metadata: result.usage.inputTokens === undefined ? undefined : { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens },
          });
          if (providersAttempted.length > 1) {
            logger.info({ task: request.task, ...(sceneId === undefined ? {} : { sceneId }), from: providersAttempted[0], to: providerId, attempt }, "ai.provider.fallback");
          }
          return { ...result, provider: candidate.provider.id };
        } catch (error) {
          const normalized = normalizeProviderError(error);
          const providerError = error instanceof DomainError
            ? error
            : new DomainError(normalized.code ?? "PROVIDER_EXECUTION_FAILED", normalized.message, normalized.retryable ? "retryable" : "permanent", { provider: normalized.provider ?? providerId, status: normalized.status, originalCode: normalized.code });
          lastError = providerError;
          lastProviderId = providerId;
          lastAttempt = attempt;
          const retryable = providerError.kind === "retryable";
          logger.warn({ provider: providerId, task: request.task, ...(sceneId === undefined ? {} : { sceneId }), attempt, status: normalized.status, code: normalized.code, message: normalized.message, retryable }, "image.provider.failed");
          if (!retryable || attempt === policy.attempts) {
            if (retryable) this.circuit.failure(providerId);
            break;
          }
        }
      }
    }
    if (!lastError && skippedProviders.length > 0) {
      throw new DomainError(
        "AI_PROVIDERS_TEMPORARILY_UNAVAILABLE",
        `All ${capability} providers are temporarily unavailable`,
        "retryable",
        { task: request.task, ...(sceneId === undefined ? {} : { sceneId }), providers: skippedProviders, providersAttempted, providersSkipped: skippedProviders },
      );
    }
    const normalized = normalizeProviderError(lastError);
    const lastDetails = lastError instanceof DomainError && lastError.details ? lastError.details : {};
    throw new DomainError(
      "NO_AI_PROVIDER_AVAILABLE",
      `No healthy provider could execute the task. Last error from ${lastProviderId ?? "unknown"}: ${normalized.message}`,
      normalized.retryable ? "retryable" : "permanent",
      {
        provider: lastProviderId ?? normalized.provider,
        status: typeof lastDetails.status === "number" ? lastDetails.status : normalized.status,
        code: normalized.code,
        causeCode: lastError instanceof DomainError ? lastError.code : undefined,
        cause: normalized.message,
        attempt: lastAttempt,
        ...(sceneId === undefined ? {} : { sceneId }),
        providersAttempted,
        providersSkipped: skippedProviders,
      },
    );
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
