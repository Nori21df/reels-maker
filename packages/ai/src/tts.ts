import { z } from "zod";
import { DomainError } from "@faceless/shared";
import type { AIProvider, AIRequest, AIResult } from "./index";

export const voiceIds = ["narrator-male-warm", "narrator-female-clear", "narrator-male-deep"] as const;
export type VoiceId = typeof voiceIds[number];

export const voiceCatalog: Record<VoiceId, { label: string; openAIVoice: string; omniVoiceDesign: string; instructions: string }> = {
  "narrator-male-warm": { label: "Male · Warm narrator", openAIVoice: "cedar", omniVoiceDesign: "male, middle-aged, moderate pitch, American accent", instructions: "Speak as a warm, confident documentary narrator with natural pacing and clear articulation." },
  "narrator-female-clear": { label: "Female · Clear documentary", openAIVoice: "marin", omniVoiceDesign: "female, young adult, moderate pitch, American accent", instructions: "Speak as a clear, composed documentary narrator with precise articulation and a natural pace." },
  "narrator-male-deep": { label: "Male · Deep cinematic", openAIVoice: "onyx", omniVoiceDesign: "male, middle-aged, low pitch, American accent", instructions: "Speak in a deep cinematic narration style with measured pacing, restrained drama, and clear articulation." },
};

export const ttsInputSchema = z.object({
  narration: z.string().trim().min(20).max(8000),
  voiceId: z.enum(voiceIds),
  language: z.string().trim().min(2).max(40),
});

export type TTSInput = z.infer<typeof ttsInputSchema>;
export type TTSWordTimestamp = { text: string; startMs: number; endMs: number; confidence?: number };
export type TTSOutput = { body: Buffer; mimeType: "audio/wav"; durationMs?: number; wordTimestamps?: TTSWordTimestamp[] };

export interface TTSProvider extends AIProvider {
  readonly capability: "tts";
  synthesize(input: TTSInput): Promise<AIResult<TTSOutput>>;
}

export function estimateSpeechDurationMs(narration: string) {
  const words = narration.trim().split(/\s+/u).filter(Boolean).length;
  return Math.max(1_000, Math.min(180_000, Math.round(words / 2.45 * 1_000)));
}

function deterministicWordTimestamps(narration: string, durationMs: number): TTSWordTimestamp[] {
  const words = narration.trim().split(/\s+/u).filter(Boolean);
  const weights = words.map((word) => Math.max(1, word.replace(/[^\p{L}\p{N}]/gu, "").length) + (/[.!?]$/u.test(word) ? 4 : /[,;:]$/u.test(word) ? 2 : 0));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = 0;
  return words.map((text, index) => {
    const endMs = index === words.length - 1 ? durationMs : Math.max(cursor + 1, Math.round(durationMs * weights.slice(0, index + 1).reduce((sum, weight) => sum + weight, 0) / total));
    const word = { text, startMs: cursor, endMs, confidence: 1 };
    cursor = endMs;
    return word;
  });
}

function wavHeader(dataBytes: number, sampleRate: number) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + dataBytes, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(dataBytes, 40);
  return header;
}

export class DeterministicTTSProvider implements TTSProvider {
  readonly id = "mock-tts";
  readonly capability = "tts" as const;

  async synthesize(input: TTSInput): Promise<AIResult<TTSOutput>> {
    const parsed = ttsInputSchema.parse(input);
    const durationMs = estimateSpeechDurationMs(parsed.narration);
    const sampleRate = 24_000;
    const samples = Math.round(sampleRate * durationMs / 1_000);
    const pcm = Buffer.allocUnsafe(samples * 2);
    const frequency = parsed.voiceId === "narrator-female-clear" ? 196 : parsed.voiceId === "narrator-male-deep" ? 92 : 128;
    for (let index = 0; index < samples; index++) {
      const syllable = Math.floor(index / (sampleRate * 0.16));
      const voiced = syllable % 5 !== 4;
      const envelope = Math.min(1, (index % Math.round(sampleRate * 0.16)) / (sampleRate * 0.015), ((sampleRate * 0.16) - (index % Math.round(sampleRate * 0.16))) / (sampleRate * 0.02));
      const value = voiced ? Math.sin(2 * Math.PI * (frequency + (syllable % 4) * 11) * index / sampleRate) * Math.max(0, envelope) * 2_800 : 0;
      pcm.writeInt16LE(Math.round(value), index * 2);
    }
    return { output: { body: Buffer.concat([wavHeader(pcm.byteLength, sampleRate), pcm]), mimeType: "audio/wav", durationMs, wordTimestamps: deterministicWordTimestamps(parsed.narration, durationMs) }, model: "mock-narrator-v1", usage: { quantity: durationMs / 1_000, unit: "AUDIO_SECOND", estimatedCostUsd: 0 } };
  }

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (request.task !== "tts") throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    return this.synthesize(ttsInputSchema.parse(request.input)) as Promise<AIResult<T>>;
  }
}

export class OpenAITTSProvider implements TTSProvider {
  readonly id = "openai-tts";
  readonly capability = "tts" as const;
  constructor(private readonly apiKey: string, private readonly model = "gpt-4o-mini-tts") {}

  async synthesize(input: TTSInput): Promise<AIResult<TTSOutput>> {
    const parsed = ttsInputSchema.parse(input);
    const response = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: this.model, input: parsed.narration, voice: voiceCatalog[parsed.voiceId].openAIVoice, instructions: voiceCatalog[parsed.voiceId].instructions, response_format: "wav" }),
    });
    if (!response.ok) {
      const message = await response.text();
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      throw new DomainError("OPENAI_TTS_FAILED", `OpenAI TTS returned ${response.status}: ${message.slice(0, 300)}`, retryable ? "retryable" : "permanent");
    }
    const durationMs = estimateSpeechDurationMs(parsed.narration);
    return { output: { body: Buffer.from(await response.arrayBuffer()), mimeType: "audio/wav", durationMs }, model: this.model, usage: { quantity: durationMs / 1_000, unit: "AUDIO_SECOND" } };
  }

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (request.task !== "tts") throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    return this.synthesize(ttsInputSchema.parse(request.input)) as Promise<AIResult<T>>;
  }
}

export class OmniVoiceLocalTTSProvider implements TTSProvider {
  readonly id = "omnivoice-local-tts";
  readonly capability = "tts" as const;

  constructor(
    private readonly baseUrl = "http://127.0.0.1:8100",
    private readonly model = "k2-fsa/OmniVoice",
  ) {}

  async synthesize(input: TTSInput): Promise<AIResult<TTSOutput>> {
    const parsed = ttsInputSchema.parse(input);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/u, "")}/synthesize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: parsed.narration,
          language: parsed.language,
          instruct: voiceCatalog[parsed.voiceId].omniVoiceDesign,
        }),
      });
    } catch (error) {
      throw new DomainError("OMNIVOICE_TTS_UNAVAILABLE", `Cannot reach local OmniVoice service at ${this.baseUrl}: ${error instanceof Error ? error.message : String(error)}`, "retryable");
    }
    if (!response.ok) {
      const message = await response.text();
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      throw new DomainError("OMNIVOICE_TTS_FAILED", `Local OmniVoice returned ${response.status}: ${message.slice(0, 500)}`, retryable ? "retryable" : "permanent");
    }
    const body = Buffer.from(await response.arrayBuffer());
    if (body.subarray(0, 4).toString() !== "RIFF") throw new DomainError("OMNIVOICE_TTS_INVALID_AUDIO", "Local OmniVoice returned invalid WAV audio", "retryable");
    const durationMs = Number(response.headers.get("X-Audio-Duration-Ms")) || estimateSpeechDurationMs(parsed.narration);
    return { output: { body, mimeType: "audio/wav", durationMs }, model: response.headers.get("X-OmniVoice-Model") ?? this.model, usage: { quantity: durationMs / 1_000, unit: "AUDIO_SECOND", estimatedCostUsd: 0 } };
  }

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (request.task !== "tts") throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    return this.synthesize(ttsInputSchema.parse(request.input)) as Promise<AIResult<T>>;
  }
}
