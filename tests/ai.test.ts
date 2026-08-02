import { describe, expect, it } from "vitest";
import { AIRouter, AIProviderRegistry, CircuitBreaker, MemoryQuotaTracker, MockAIProvider } from "@faceless/ai";
import { MemoryUsageLedger } from "@faceless/shared";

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
});

