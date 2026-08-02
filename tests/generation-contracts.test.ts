import { describe, expect, it } from "vitest";
import {
  DeterministicGenerationProvider,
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
});
