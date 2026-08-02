import { z } from "zod";
import { DomainError, stableHash } from "@faceless/shared";
import type { AIProvider, AIRequest, AIResult } from "./index";

const seriesContextSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  niche: z.string().min(1),
  language: z.string().min(1),
  targetDuration: z.number().int().positive(),
  visualStyle: z.string().min(1),
});

export const topicOutputSchema = z.object({
  title: z.string().trim().min(3).max(120),
  angle: z.string().trim().min(3).max(240),
  summary: z.string().trim().min(10).max(600),
});

export const scriptOutputSchema = z.object({
  title: z.string().trim().min(3).max(120),
  hook: z.string().trim().min(3).max(240),
  narration: z.string().trim().min(20).max(8000),
  estimatedDuration: z.number().int().min(10).max(180),
});

export const sceneOutputSchema = z.object({
  narration: z.string().trim().min(2).max(2000),
  visualPrompt: z.string().trim().min(5).max(2000),
  duration: z.number().int().min(1).max(30),
});

export const scenePlanOutputSchema = z.object({ scenes: z.array(sceneOutputSchema).min(2).max(30) });

export type TopicOutput = z.infer<typeof topicOutputSchema>;
export type ScriptOutput = z.infer<typeof scriptOutputSchema>;
export type SceneOutput = z.infer<typeof sceneOutputSchema>;
export type ScenePlanOutput = z.infer<typeof scenePlanOutputSchema>;
export type SeriesGenerationContext = z.infer<typeof seriesContextSchema>;

export type TopicGenerationInput = {
  series: SeriesGenerationContext;
  previousTopics: Array<{ title: string; angle: string; summary: string }>;
  prompt: string;
};
export type ScriptGenerationInput = { series: SeriesGenerationContext; topic: TopicOutput; prompt: string };
export type SceneGenerationInput = {
  series: SeriesGenerationContext;
  script: ScriptOutput;
  mode: "plan" | "single";
  sceneIndex?: number;
  existingScenes?: SceneOutput[];
  prompt: string;
};

export function buildTopicPrompt(series: SeriesGenerationContext, previousTopics: TopicGenerationInput["previousTopics"]) {
  const history = previousTopics.length
    ? previousTopics.map((topic, index) => `${index + 1}. ${topic.title} — ${topic.angle}`).join("\n")
    : "No previous topics.";
  return `Create one original short-video topic for the series "${series.name}".
Niche: ${series.niche}
Series description: ${series.description}
Language: ${series.language}
Target duration: ${series.targetDuration} seconds
Previous topics to avoid duplicating in subject or angle:
${history}
Return a concrete title, a distinct angle, and a concise summary. Do not make unsupported factual claims.`;
}

export function buildScriptPrompt(series: SeriesGenerationContext, topic: TopicOutput) {
  return `Write a narration-first vertical short-video script.
Series: ${series.name}
Niche: ${series.niche}
Series description: ${series.description}
Language: ${series.language}
Target duration: ${series.targetDuration} seconds
Topic: ${topic.title}
Angle: ${topic.angle}
Summary: ${topic.summary}
Start with a strong hook, keep one coherent argument, and end cleanly. Return title, hook, full narration, and estimated duration.`;
}

export function buildScenePrompt(series: SeriesGenerationContext, script: ScriptOutput, sceneIndex?: number, existingScenes: SceneOutput[] = []) {
  const target = sceneIndex === undefined
    ? "Split the full narration into a complete ordered scene plan."
    : `Regenerate only scene ${sceneIndex + 1}. Keep its role coherent with the surrounding scene plan: ${JSON.stringify(existingScenes)}.`;
  return `${target}
Language: ${series.language}
Visual style: ${series.visualStyle}
Aspect ratio: 9:16
Target total duration: ${series.targetDuration} seconds
Title: ${script.title}
Hook: ${script.hook}
Narration: ${script.narration}
Each scene needs narration, a specific production-ready visual prompt, and duration in whole seconds. Avoid text overlays and brand marks in visuals.`;
}

function parseRequest<T>(request: AIRequest, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(request.input);
  if (!parsed.success) throw new DomainError("INVALID_AI_INPUT", parsed.error.message);
  return parsed.data;
}

function isVietnamese(language: string) { return language.toLowerCase().includes("vietnam") || language.toLowerCase().includes("tiếng việt"); }

export class DeterministicGenerationProvider implements AIProvider {
  readonly id = "mock-structured";
  readonly capability = "llm" as const;

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    let output: TopicOutput | ScriptOutput | ScenePlanOutput | SceneOutput;
    if (request.task === "topic-generation") {
      const input = parseRequest(request, z.object({ series: seriesContextSchema, previousTopics: z.array(topicOutputSchema), prompt: z.string() }));
      const sequence = input.previousTopics.length + 1;
      output = isVietnamese(input.series.language)
        ? { title: `${input.series.niche}: góc nhìn #${sequence}`, angle: `Một chi tiết ít được chú ý trong ${input.series.niche}`, summary: `Video giải thích một ý tưởng thực tế, dễ nhớ về ${input.series.niche} theo góc nhìn mới số ${sequence}.` }
        : { title: `${input.series.niche}: overlooked idea #${sequence}`, angle: `A practical detail people often miss in ${input.series.niche}`, summary: `A concise explanation of one useful ${input.series.niche} idea from a fresh angle, edition ${sequence}.` };
      output = topicOutputSchema.parse(output);
    } else if (request.task === "script-generation") {
      const input = parseRequest(request, z.object({ series: seriesContextSchema, topic: topicOutputSchema, prompt: z.string() }));
      const vi = isVietnamese(input.series.language);
      const hook = vi ? `Bạn có đang bỏ lỡ điều quan trọng nhất về ${input.topic.title}?` : `What if the most important part of ${input.topic.title} is the part everyone skips?`;
      const narration = vi
        ? `${hook} ${input.topic.summary} Hãy bắt đầu từ góc nhìn này: ${input.topic.angle}. Khi hiểu đúng chi tiết đó, bạn có thể áp dụng ý tưởng rõ ràng hơn, tránh kết luận vội vàng và ghi nhớ nội dung lâu hơn. Đó là thay đổi nhỏ nhưng tạo ra khác biệt lớn.`
        : `${hook} ${input.topic.summary} Start with this perspective: ${input.topic.angle}. Once that detail is clear, the idea becomes easier to apply, easier to remember, and much harder to misinterpret. It is a small shift with an outsized result.`;
      output = scriptOutputSchema.parse({ title: input.topic.title, hook, narration, estimatedDuration: input.series.targetDuration });
    } else if (request.task === "scene-generation") {
      const input = parseRequest(request, z.object({ series: seriesContextSchema, script: scriptOutputSchema, mode: z.enum(["plan", "single"]), sceneIndex: z.number().int().nonnegative().optional(), existingScenes: z.array(sceneOutputSchema).optional(), prompt: z.string() }));
      const parts = input.script.narration.split(/(?<=[.!?])\s+/).filter(Boolean);
      if (input.mode === "single") {
        const index = input.sceneIndex ?? 0;
        output = sceneOutputSchema.parse({
          narration: parts[index % parts.length] ?? input.script.narration,
          visualPrompt: `${input.series.visualStyle}, vertical cinematic composition, fresh alternate shot for scene ${index + 1}, no text, no logo`,
          duration: Math.max(3, Math.round(input.series.targetDuration / Math.max(parts.length, 3))),
        });
      } else {
        const sceneCount = Math.max(3, Math.min(8, parts.length));
        output = scenePlanOutputSchema.parse({ scenes: Array.from({ length: sceneCount }, (_, index) => ({
          narration: parts[index] ?? parts[parts.length - 1] ?? input.script.narration,
          visualPrompt: `${input.series.visualStyle}, vertical cinematic shot illustrating scene ${index + 1} of ${input.script.title}, clear subject, depth, no text, no logo`,
          duration: Math.max(3, Math.round(input.series.targetDuration / sceneCount)),
        })) });
      }
    } else {
      throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    }
    return { output: output as T, model: "mock-structured-v2", usage: { quantity: 1, unit: "REQUEST", estimatedCostUsd: 0 } };
  }
}

const jsonSchemas = {
  topic: { type: "object", additionalProperties: false, required: ["title", "angle", "summary"], properties: { title: { type: "string" }, angle: { type: "string" }, summary: { type: "string" } } },
  script: { type: "object", additionalProperties: false, required: ["title", "hook", "narration", "estimatedDuration"], properties: { title: { type: "string" }, hook: { type: "string" }, narration: { type: "string" }, estimatedDuration: { type: "integer" } } },
  scene: { type: "object", additionalProperties: false, required: ["narration", "visualPrompt", "duration"], properties: { narration: { type: "string" }, visualPrompt: { type: "string" }, duration: { type: "integer" } } },
} as const;

export class OpenAIResponsesProvider implements AIProvider {
  readonly id = "openai";
  readonly capability = "llm" as const;
  constructor(private readonly apiKey: string, private readonly model = "gpt-5.6-sol", private readonly inputCostPerMillion = 5, private readonly outputCostPerMillion = 30) {}

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    const input = request.input as { prompt?: string; mode?: string };
    if (!input.prompt) throw new DomainError("INVALID_AI_INPUT", "Generation prompt is missing");
    const singleScene = request.task === "scene-generation" && input.mode === "single";
    const schema = request.task === "topic-generation" ? jsonSchemas.topic : request.task === "script-generation" ? jsonSchemas.script : singleScene
      ? jsonSchemas.scene
      : { type: "object", additionalProperties: false, required: ["scenes"], properties: { scenes: { type: "array", minItems: 2, maxItems: 30, items: jsonSchemas.scene } } };
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        instructions: "You are the structured script engine for a short-video production system. Follow the requested language and return only schema-valid data.",
        input: input.prompt,
        text: { format: { type: "json_schema", name: `faceless_${request.task.replaceAll("-", "_")}_${stableHash(schema).slice(0, 8)}`, strict: true, schema } },
      }),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new DomainError("OPENAI_REQUEST_FAILED", `OpenAI returned ${response.status}: ${detail.slice(0, 300)}`, response.status === 429 || response.status >= 500 ? "retryable" : "permanent");
    }
    const body = await response.json() as { output_text?: string; usage?: { input_tokens?: number; output_tokens?: number } };
    if (!body.output_text) throw new DomainError("OPENAI_EMPTY_OUTPUT", "OpenAI returned no structured output", "retryable");
    let value: unknown;
    try { value = JSON.parse(body.output_text); } catch { throw new DomainError("OPENAI_INVALID_JSON", "OpenAI returned invalid JSON", "retryable"); }
    const validator = request.task === "topic-generation" ? topicOutputSchema : request.task === "script-generation" ? scriptOutputSchema : singleScene ? sceneOutputSchema : scenePlanOutputSchema;
    const parsed = validator.safeParse(value);
    if (!parsed.success) throw new DomainError("OPENAI_SCHEMA_MISMATCH", parsed.error.message, "retryable");
    const inputTokens = body.usage?.input_tokens ?? 0;
    const outputTokens = body.usage?.output_tokens ?? 0;
    return {
      output: parsed.data as T,
      model: this.model,
      usage: {
        quantity: inputTokens + outputTokens,
        unit: "TOKEN",
        estimatedCostUsd: inputTokens * this.inputCostPerMillion / 1_000_000 + outputTokens * this.outputCostPerMillion / 1_000_000,
        inputTokens,
        outputTokens,
      },
    };
  }
}

export class OpenRouterGenerationProvider implements AIProvider {
  readonly id = "openrouter";
  readonly capability = "llm" as const;

  constructor(
    private readonly apiKey: string,
    private readonly model = "openrouter/free",
    private readonly siteUrl = "http://localhost:3000",
    private readonly appName = "Faceless Local",
  ) {}

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    const input = request.input as { prompt?: string; mode?: string };
    if (!input.prompt) throw new DomainError("INVALID_AI_INPUT", "Generation prompt is missing");
    const singleScene = request.task === "scene-generation" && input.mode === "single";
    const schema = request.task === "topic-generation" ? jsonSchemas.topic : request.task === "script-generation" ? jsonSchemas.script : singleScene
      ? jsonSchemas.scene
      : { type: "object", additionalProperties: false, required: ["scenes"], properties: { scenes: { type: "array", minItems: 2, maxItems: 30, items: jsonSchemas.scene } } };
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": this.siteUrl,
        "X-Title": this.appName,
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: "system", content: "You are the structured script engine for a short-video production system. Follow the requested language and return only schema-valid data." },
          { role: "user", content: input.prompt },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: `faceless_${request.task.replaceAll("-", "_")}_${stableHash(schema).slice(0, 8)}`, strict: true, schema },
        },
        provider: { require_parameters: true },
      }),
    });
    const body = await response.json() as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
      error?: { message?: string };
    };
    if (!response.ok || body.error) {
      const detail = body.error?.message ?? `HTTP ${response.status}`;
      throw new DomainError("OPENROUTER_REQUEST_FAILED", `OpenRouter returned ${response.status}: ${detail.slice(0, 300)}`, response.status === 408 || response.status === 429 || response.status >= 500 ? "retryable" : "permanent");
    }
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new DomainError("OPENROUTER_EMPTY_OUTPUT", "OpenRouter returned no structured output", "retryable");
    let value: unknown;
    try { value = JSON.parse(content); } catch { throw new DomainError("OPENROUTER_INVALID_JSON", "OpenRouter returned invalid JSON", "retryable"); }
    const validator = request.task === "topic-generation" ? topicOutputSchema : request.task === "script-generation" ? scriptOutputSchema : singleScene ? sceneOutputSchema : scenePlanOutputSchema;
    const parsed = validator.safeParse(value);
    if (!parsed.success) throw new DomainError("OPENROUTER_SCHEMA_MISMATCH", parsed.error.message, "retryable");
    const inputTokens = body.usage?.prompt_tokens ?? 0;
    const outputTokens = body.usage?.completion_tokens ?? 0;
    return {
      output: parsed.data as T,
      model: body.model ?? this.model,
      usage: {
        quantity: inputTokens + outputTokens,
        unit: "TOKEN",
        estimatedCostUsd: body.usage?.cost ?? 0,
        inputTokens,
        outputTokens,
      },
    };
  }
}
