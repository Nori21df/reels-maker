import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DeterministicGenerationProvider,
  OpenRouterGenerationProvider,
  buildScenePrompt,
  buildScriptPrompt,
  buildTopicPrompt,
  scenePlanOutputSchema,
  scriptOutputSchema,
  topicOutputSchema,
} from "@faceless/ai";

const series = {
  name: "Quiet History",
  description: "Short stories about overlooked moments in world history.",
  niche: "history",
  language: "English",
  targetDuration: 45,
  visualStyle: "cinematic archival illustration",
};

afterEach(() => vi.unstubAllGlobals());

describe("Phase 2 structured generation", () => {
  it("puts the creative brief and duplicate history into the topic prompt", () => {
    const prompt = buildTopicPrompt(series, [{ title: "Old topic", angle: "Old angle", summary: "Previously generated summary" }]);
    expect(prompt).toContain("Quiet History");
    expect(prompt).toContain("45 seconds");
    expect(prompt).toContain("Old topic — Old angle");
    expect(prompt).toContain("avoid duplicating");
  });

  it("returns schema-valid deterministic topic, script, and scene outputs", async () => {
    const provider = new DeterministicGenerationProvider();
    const topicResult = await provider.execute({ task: "topic-generation", input: { series, previousTopics: [], prompt: buildTopicPrompt(series, []) } });
    const topic = topicOutputSchema.parse(topicResult.output);
    const scriptResult = await provider.execute({ task: "script-generation", input: { series, topic, prompt: buildScriptPrompt(series, topic) } });
    const script = scriptOutputSchema.parse(scriptResult.output);
    const sceneResult = await provider.execute({ task: "scene-generation", input: { series, script, mode: "plan", prompt: buildScenePrompt(series, script) } });
    const plan = scenePlanOutputSchema.parse(sceneResult.output);
    expect(script.estimatedDuration).toBe(45);
    expect(plan.scenes.length).toBeGreaterThanOrEqual(3);
    expect(plan.scenes.every((scene) => scene.visualPrompt.includes("no text"))).toBe(true);
  });

  it("changes deterministic topics when history grows", async () => {
    const provider = new DeterministicGenerationProvider();
    const first = topicOutputSchema.parse((await provider.execute({ task: "topic-generation", input: { series, previousTopics: [], prompt: buildTopicPrompt(series, []) } })).output);
    const second = topicOutputSchema.parse((await provider.execute({ task: "topic-generation", input: { series, previousTopics: [first], prompt: buildTopicPrompt(series, [first]) } })).output);
    expect(second.title).not.toBe(first.title);
  });

  it("requests zero-cost structured output through OpenRouter", async () => {
    const output = { title: "A forgotten bridge", angle: "The design choice nobody notices", summary: "A concise history topic with a concrete and useful angle for a short documentary." };
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ model: "example/free-model:free", choices: [{ message: { content: JSON.stringify(output) } }], usage: { prompt_tokens: 100, completion_tokens: 40, cost: 0 } }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenRouterGenerationProvider("test-key");
    const result = await provider.execute({ task: "topic-generation", input: { series, previousTopics: [], prompt: buildTopicPrompt(series, []) } });
    expect(result).toMatchObject({ output, model: "example/free-model:free", usage: { quantity: 140, estimatedCostUsd: 0 } });
    expect(fetchMock).toHaveBeenCalledWith("https://openrouter.ai/api/v1/chat/completions", expect.objectContaining({ method: "POST" }));
    const request = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(request).toMatchObject({ model: "openrouter/free", provider: { require_parameters: true }, response_format: { type: "json_schema", json_schema: { strict: true } } });
  });
});
