import { describe, expect, it } from "vitest";
import { AIRouter, AIProviderRegistry, CircuitBreaker, MemoryQuotaTracker, MockAIProvider, type AIProvider, type AIRequest } from "@faceless/ai";
import { DomainError, MemoryUsageLedger, normalizeProviderError } from "@faceless/shared";

function setup(primary: "success" | "retryable-failure" | "permanent-failure" = "success") {
  const registry = new AIProviderRegistry();
  registry.register({ provider: new MockAIProvider("primary", "llm", primary), enabled: true, priority: 1, models: ["mock-v1"] });
  registry.register({ provider: new MockAIProvider("fallback", "llm"), enabled: true, priority: 2, models: ["mock-v1"] });
  const circuit = new CircuitBreaker(2, 10);
  const quota = new MemoryQuotaTracker();
  const usage = new MemoryUsageLedger();
  return { router: new AIRouter(registry, circuit, quota, usage, { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } }), circuit, quota, usage };
}

describe("AI routing foundation", () => {
  it("normalizes nullish, structured, and Axios-style provider failures", () => {
    expect(normalizeProviderError(undefined)).toMatchObject({ message: "Unknown provider error" });
    expect(normalizeProviderError(null)).toMatchObject({ message: "Unknown provider error" });
    expect(normalizeProviderError({ detail: "NIM rejected dimensions" })).toMatchObject({ message: "NIM rejected dimensions" });
    expect(normalizeProviderError({ error: { message: "NIM overloaded" } })).toMatchObject({ message: "NIM overloaded" });
    expect(normalizeProviderError({ code: "ECONNRESET", response: { status: 500, data: { detail: "upstream reset" } } })).toMatchObject({ code: "ECONNRESET", status: 500, message: "upstream reset", retryable: true });
  });

  it("selects a mock provider and records AI usage", async () => {
    const { router, usage } = setup();
    const result = await router.execute({ task: "script-generation", input: { niche: "history" }, videoProjectId: "v1" });
    expect(result.output).toMatchObject({ mock: true, task: "script-generation" });
    expect(usage.records).toHaveLength(1);
    expect(usage.records[0]).toMatchObject({ provider: "primary", category: "LLM", videoProjectId: "v1" });
  });

  it("falls back when the primary fails", async () => {
    const { router, usage } = setup("retryable-failure");
    await router.execute({ task: "topic-generation", input: {} });
    expect(usage.records[0]?.provider).toBe("fallback");
  });

  it("opens and recovers a provider circuit", () => {
    let now = 0; const circuit = new CircuitBreaker(2, 100, () => now);
    circuit.failure("provider"); circuit.failure("provider");
    expect(circuit.state("provider")).toBe("OPEN");
    now = 101;
    expect(circuit.state("provider")).toBe("HALF_OPEN");
    circuit.success("provider");
    expect(circuit.state("provider")).toBe("CLOSED");
  });

  it("skips a locally exhausted provider", async () => {
    const { router, quota, usage } = setup();
    quota.exhaust("primary", "script-generation");
    await router.execute({ task: "script-generation", input: {} });
    expect(usage.records[0]?.provider).toBe("fallback");
  });

  it("does not trip circuits for permanent request errors but does for retryable provider failures", async () => {
    const requestFailure: AIProvider = { id: "request-error", capability: "llm", execute: async () => { throw new DomainError("NVIDIA_NIM_IMAGE_REQUEST_FAILED", "HTTP 422", "permanent", { status: 422 }); } };
    const outage: AIProvider = { id: "outage", capability: "llm", execute: async () => { throw new DomainError("NVIDIA_NIM_IMAGE_REQUEST_FAILED", "HTTP 500", "retryable", { status: 500 }); } };
    const fallback = new MockAIProvider("fallback", "llm");
    const registry = new AIProviderRegistry();
    registry.register({ provider: requestFailure, enabled: true, priority: 1, models: [] });
    registry.register({ provider: fallback, enabled: true, priority: 2, models: [] });
    const circuit = new CircuitBreaker(2, 100);
    const router = new AIRouter(registry, circuit, new MemoryQuotaTracker(), new MemoryUsageLedger(), { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    await router.execute({ task: "script-generation", input: {} });
    await router.execute({ task: "script-generation", input: {} });
    expect(circuit.state("request-error")).toBe("CLOSED");
    const outageRegistry = new AIProviderRegistry();
    outageRegistry.register({ provider: outage, enabled: true, priority: 1, models: [] });
    outageRegistry.register({ provider: new MockAIProvider("outage-fallback", "llm"), enabled: true, priority: 2, models: [] });
    const outageCircuit = new CircuitBreaker(2, 100);
    const outageRouter = new AIRouter(outageRegistry, outageCircuit, new MemoryQuotaTracker(), new MemoryUsageLedger(), { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    await outageRouter.execute({ task: "script-generation", input: {} });
    await outageRouter.execute({ task: "script-generation", input: {} });
    expect(outageCircuit.state("outage")).toBe("OPEN");
  });

  it.each([undefined, "NIM disconnected", { detail: "NIM detailed failure" }, new Error("NIM threw an Error")])("never emits undefined for arbitrary provider rejection: %#", async (rejection) => {
    const registry = new AIProviderRegistry();
    registry.register({ provider: { id: "nvidia-nim", capability: "image", execute: async () => Promise.reject(rejection) }, enabled: true, priority: 1, models: [] });
    const router = new AIRouter(registry, new CircuitBreaker(), new MemoryQuotaTracker(), new MemoryUsageLedger(), { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    const error = await router.execute({ task: "image-generation", input: { sceneIndex: 4 } }).catch((caught) => caught);
    expect(error).toMatchObject({ code: "NO_AI_PROVIDER_AVAILABLE" });
    expect((error as Error).message).not.toContain("Last error: undefined");
    expect((error as Error).message).toContain(rejection === undefined ? "Unknown provider error" : rejection instanceof Error ? rejection.message : typeof rejection === "string" ? rejection : rejection.detail);
  });

  it("keeps a healthy circuit closed after four successes and one transient fifth image failure", async () => {
    let calls = 0;
    const registry = new AIProviderRegistry();
    registry.register({ provider: { id: "nvidia-nim", capability: "image", execute: async <T>() => { calls += 1; if (calls === 5) throw new DomainError("NVIDIA_NIM_IMAGE_REQUEST_FAILED", "NVIDIA NIM HTTP 429: Rate limit exceeded", "retryable", { status: 429 }); return { output: { scene: calls } as T, usage: { quantity: 1, unit: "IMAGE" } }; } }, enabled: true, priority: 1, models: [] });
    const circuit = new CircuitBreaker(2, 100);
    const router = new AIRouter(registry, circuit, new MemoryQuotaTracker(), new MemoryUsageLedger(), { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    const results = await Promise.allSettled(Array.from({ length: 5 }, (_, sceneIndex) => router.execute({ task: "image-generation", input: { sceneIndex } })));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(4);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(circuit.state("nvidia-nim")).toBe("CLOSED");
  });

  it.each([429, 500])("retries only the failed fifth scene on transient HTTP %s", async (status) => {
    const callsByScene = new Map<number, number>();
    const registry = new AIProviderRegistry();
    registry.register({ provider: { id: "nvidia-nim", capability: "image", execute: async <T>(request: AIRequest) => {
      const sceneIndex = (request.input as { sceneIndex: number }).sceneIndex;
      const calls = (callsByScene.get(sceneIndex) ?? 0) + 1;
      callsByScene.set(sceneIndex, calls);
      if (sceneIndex === 4 && calls === 1) throw new DomainError("NVIDIA_NIM_IMAGE_REQUEST_FAILED", `NVIDIA NIM HTTP ${status}: transient`, "retryable", { status });
      return { output: { sceneIndex } as T, usage: { quantity: 1, unit: "IMAGE" } };
    } }, enabled: true, priority: 1, models: [] });
    const router = new AIRouter(registry, new CircuitBreaker(3, 100), new MemoryQuotaTracker(), new MemoryUsageLedger(), { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 2, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    const results = await Promise.allSettled(Array.from({ length: 5 }, (_, sceneIndex) => router.execute({ task: "image-generation", input: { sceneIndex } })));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(5);
    expect([...callsByScene.entries()].filter(([sceneIndex]) => sceneIndex !== 4).map(([, calls]) => calls)).toEqual([1, 1, 1, 1]);
    expect(callsByScene.get(4)).toBe(2);
  });

  it("skips an OPEN NVIDIA circuit and falls back to a healthy Cloudflare provider", async () => {
    const nvidia = { id: "nvidia-nim", capability: "image" as const, execute: async () => { throw new DomainError("NVIDIA_NIM_RATE_LIMIT", "NVIDIA NIM returned HTTP 429: rate limited", "retryable", { provider: "nvidia-nim", status: 429 }); } };
    const cloudflare = { id: "cloudflare-workers-ai", capability: "image" as const, execute: async <T>(request: AIRequest) => ({ output: { sceneIndex: (request.input as { sceneIndex: number }).sceneIndex } as T, model: "cf-flux", usage: { quantity: 1, unit: "IMAGE" } }) };
    const registry = new AIProviderRegistry();
    registry.register({ provider: nvidia, enabled: true, priority: 1, models: [] });
    registry.register({ provider: cloudflare, enabled: true, priority: 2, models: [] });
    const circuit = new CircuitBreaker(2, 100);
    circuit.failure("nvidia-nim");
    circuit.failure("nvidia-nim");
    expect(circuit.state("nvidia-nim")).toBe("OPEN");
    const usage = new MemoryUsageLedger();
    const router = new AIRouter(registry, circuit, new MemoryQuotaTracker(), usage, { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    const result = await router.execute({ task: "image-generation", input: { sceneIndex: 3 } });
    expect(result.provider).toBe("cloudflare-workers-ai");
    expect(usage.records[0]?.provider).toBe("cloudflare-workers-ai");
  });

  it("throws a retryable AI_PROVIDERS_TEMPORARILY_UNAVAILABLE when every provider circuit is OPEN", async () => {
    const nvidia = { id: "nvidia-nim", capability: "image" as const, execute: async () => { throw new DomainError("NVIDIA_NIM_RATE_LIMIT", "rate limited", "retryable", { provider: "nvidia-nim", status: 429 }); } };
    const cloudflare = { id: "cloudflare-workers-ai", capability: "image" as const, execute: async () => { throw new DomainError("CLOUDFLARE_RATE_LIMIT", "rate limited", "retryable", { provider: "cloudflare-workers-ai", status: 429 }); } };
    const registry = new AIProviderRegistry();
    registry.register({ provider: nvidia, enabled: true, priority: 1, models: [] });
    registry.register({ provider: cloudflare, enabled: true, priority: 2, models: [] });
    const circuit = new CircuitBreaker(2, 100);
    for (const id of ["nvidia-nim", "cloudflare-workers-ai"]) { circuit.failure(id); circuit.failure(id); }
    const router = new AIRouter(registry, circuit, new MemoryQuotaTracker(), new MemoryUsageLedger(), { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    const error = await router.execute({ task: "image-generation", input: { sceneIndex: 4 } }).catch((caught) => caught);
    expect(error).toMatchObject({ code: "AI_PROVIDERS_TEMPORARILY_UNAVAILABLE", kind: "retryable" });
    expect((error as Error).message).toBe("All image providers are temporarily unavailable");
    expect((error as Error).message).not.toContain("Unknown provider error");
    expect(error.details).toMatchObject({ providers: [{ provider: "nvidia-nim", reason: "circuit-open" }, { provider: "cloudflare-workers-ai", reason: "circuit-open" }] });
  });

  it("falls back to Cloudflare when NVIDIA fails retryably", async () => {
    const nvidia = { id: "nvidia-nim", capability: "image" as const, execute: async () => { throw new DomainError("NVIDIA_NIM_RATE_LIMIT", "NVIDIA NIM returned HTTP 429: rate limited", "retryable", { provider: "nvidia-nim", status: 429 }); } };
    const cloudflare = { id: "cloudflare-workers-ai", capability: "image" as const, execute: async <T>(request: AIRequest) => ({ output: { sceneIndex: (request.input as { sceneIndex: number }).sceneIndex } as T, model: "cf-flux", usage: { quantity: 1, unit: "IMAGE" } }) };
    const registry = new AIProviderRegistry();
    registry.register({ provider: nvidia, enabled: true, priority: 1, models: [] });
    registry.register({ provider: cloudflare, enabled: true, priority: 2, models: [] });
    const circuit = new CircuitBreaker(2, 100);
    const router = new AIRouter(registry, circuit, new MemoryQuotaTracker(), new MemoryUsageLedger(), { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    const result = await router.execute({ task: "image-generation", input: { sceneIndex: 2 } });
    expect(result.provider).toBe("cloudflare-workers-ai");
  });

  it("keeps the aggregate retryable when the only provider fails with 429", async () => {
    const registry = new AIProviderRegistry();
    registry.register({ provider: { id: "nvidia-nim", capability: "image", execute: async () => { throw new DomainError("NVIDIA_NIM_RATE_LIMIT", "NVIDIA NIM returned HTTP 429: rate limited", "retryable", { provider: "nvidia-nim", status: 429 }); } }, enabled: true, priority: 1, models: [] });
    const router = new AIRouter(registry, new CircuitBreaker(3, 100), new MemoryQuotaTracker(), new MemoryUsageLedger(), { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    const error = await router.execute({ task: "image-generation", input: { sceneIndex: 3 } }).catch((caught) => caught);
    expect(error).toMatchObject({ code: "NO_AI_PROVIDER_AVAILABLE", kind: "retryable", details: { provider: "nvidia-nim", status: 429 } });
    expect((error as Error).message).toContain("Last error from nvidia-nim");
    expect((error as Error).message).toContain("NVIDIA NIM returned HTTP 429: rate limited");
  });

  it("keeps the aggregate permanent with the last provider's actual error when all providers fail permanently", async () => {
    const nvidia = { id: "nvidia-nim", capability: "image" as const, execute: async () => { throw new DomainError("NVIDIA_NIM_IMAGE_REQUEST_FAILED", "NVIDIA NIM returned HTTP 422: width must be divisible by 16", "permanent", { provider: "nvidia-nim", status: 422 }); } };
    const cloudflare = { id: "cloudflare-workers-ai", capability: "image" as const, execute: async () => { throw new DomainError("CLOUDFLARE_IMAGE_REQUEST_FAILED", "Cloudflare Workers AI returned HTTP 400: bad prompt", "permanent", { provider: "cloudflare-workers-ai", status: 400 }); } };
    const registry = new AIProviderRegistry();
    registry.register({ provider: nvidia, enabled: true, priority: 1, models: [] });
    registry.register({ provider: cloudflare, enabled: true, priority: 2, models: [] });
    const router = new AIRouter(registry, new CircuitBreaker(3, 100), new MemoryQuotaTracker(), new MemoryUsageLedger(), { llm: { attempts: 1, timeoutMs: 100 }, image: { attempts: 1, timeoutMs: 100 }, tts: { attempts: 1, timeoutMs: 100 } });
    const error = await router.execute({ task: "image-generation", input: { sceneIndex: 5 } }).catch((caught) => caught);
    expect(error).toMatchObject({ code: "NO_AI_PROVIDER_AVAILABLE", kind: "permanent", details: { provider: "cloudflare-workers-ai", status: 400 } });
    expect((error as Error).message).toContain("Last error from cloudflare-workers-ai");
    expect((error as Error).message).toContain("Cloudflare Workers AI returned HTTP 400: bad prompt");
  });
});

