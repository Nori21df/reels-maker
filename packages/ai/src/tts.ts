import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { DomainError } from "@faceless/shared";
import type { AIProvider, AIRequest, AIResult } from "./index";

export const voiceIds = ["narrator-male-warm", "narrator-female-clear", "narrator-male-deep"] as const;
export type VoiceId = typeof voiceIds[number];

export const voiceCatalog: Record<VoiceId, { label: string; openAIVoice: string; qwenSpeaker: string; gender: "Male" | "Female"; instructions: string }> = {
  "narrator-male-warm": { label: "Male · Warm narrator", openAIVoice: "cedar", qwenSpeaker: "Ryan", gender: "Male", instructions: "Speak as a warm, confident documentary narrator with natural pacing and clear articulation." },
  "narrator-female-clear": { label: "Female · Clear documentary", openAIVoice: "marin", qwenSpeaker: "Serena", gender: "Female", instructions: "Speak as a clear, composed documentary narrator with precise articulation and a natural pace." },
  "narrator-male-deep": { label: "Male · Deep cinematic", openAIVoice: "onyx", qwenSpeaker: "Aiden", gender: "Male", instructions: "Speak in a deep cinematic narration style with measured pacing, restrained drama, and clear articulation." },
};

export const ttsInputSchema = z.object({
  narration: z.string().trim().min(20).max(8000),
  voiceId: z.enum(voiceIds),
  language: z.string().trim().min(2).max(40),
});

export type TTSInput = z.infer<typeof ttsInputSchema>;
export type TTSOutput = { body: Buffer; mimeType: "audio/wav"; durationMs?: number };

export interface TTSProvider extends AIProvider {
  readonly capability: "tts";
  synthesize(input: TTSInput): Promise<AIResult<TTSOutput>>;
}

export function estimateSpeechDurationMs(narration: string) {
  const words = narration.trim().split(/\s+/u).filter(Boolean).length;
  return Math.max(1_000, Math.min(180_000, Math.round(words / 2.45 * 1_000)));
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
    return { output: { body: Buffer.concat([wavHeader(pcm.byteLength, sampleRate), pcm]), mimeType: "audio/wav", durationMs }, model: "mock-narrator-v1", usage: { quantity: durationMs / 1_000, unit: "AUDIO_SECOND", estimatedCostUsd: 0 } };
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

export class QwenLocalTTSProvider implements TTSProvider {
  readonly id = "qwen-local-tts";
  readonly capability = "tts" as const;

  constructor(
    private readonly baseUrl = "http://127.0.0.1:8100",
    private readonly model = "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice",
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
          speaker: voiceCatalog[parsed.voiceId].qwenSpeaker,
          instruct: voiceCatalog[parsed.voiceId].instructions,
        }),
      });
    } catch (error) {
      throw new DomainError("QWEN_TTS_UNAVAILABLE", `Cannot reach local Qwen3-TTS service at ${this.baseUrl}: ${error instanceof Error ? error.message : String(error)}`, "retryable");
    }
    if (!response.ok) {
      const message = await response.text();
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      throw new DomainError("QWEN_TTS_FAILED", `Local Qwen3-TTS returned ${response.status}: ${message.slice(0, 500)}`, retryable ? "retryable" : "permanent");
    }
    const body = Buffer.from(await response.arrayBuffer());
    if (body.subarray(0, 4).toString() !== "RIFF") throw new DomainError("QWEN_TTS_INVALID_AUDIO", "Local Qwen3-TTS returned invalid WAV audio", "retryable");
    const durationMs = Number(response.headers.get("X-Audio-Duration-Ms")) || estimateSpeechDurationMs(parsed.narration);
    return { output: { body, mimeType: "audio/wav", durationMs }, model: response.headers.get("X-Qwen-Model") ?? this.model, usage: { quantity: durationMs / 1_000, unit: "AUDIO_SECOND", estimatedCostUsd: 0 } };
  }

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (request.task !== "tts") throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    return this.synthesize(ttsInputSchema.parse(request.input)) as Promise<AIResult<T>>;
  }
}

function runPowerShell(script: string, payload: string) {
  return new Promise<void>((resolve, reject) => {
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const executable = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawn(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
    let errorText = "";
    child.stderr.setEncoding("utf8"); child.stderr.on("data", (chunk) => { errorText += chunk; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(errorText.trim() || `PowerShell exited with ${code}`)));
    child.stdin.end(payload, "utf8");
  });
}

export class WindowsSapiTTSProvider implements TTSProvider {
  readonly id = "windows-sapi";
  readonly capability = "tts" as const;

  async synthesize(input: TTSInput): Promise<AIResult<TTSOutput>> {
    if (process.platform !== "win32") throw new DomainError("WINDOWS_SAPI_UNAVAILABLE", "Windows SAPI is available only on Windows");
    const parsed = ttsInputSchema.parse(input);
    const root = await mkdtemp(path.join(tmpdir(), "faceless-sapi-"));
    const outputPath = path.join(root, "speech.wav");
    const script = `$ErrorActionPreference='Stop'\n$payload=[Console]::In.ReadToEnd() | ConvertFrom-Json\nAdd-Type -AssemblyName System.Speech\n$synth=New-Object System.Speech.Synthesis.SpeechSynthesizer\n$gender=[System.Speech.Synthesis.VoiceGender]::$($payload.gender)\n$synth.SelectVoiceByHints($gender,[System.Speech.Synthesis.VoiceAge]::Adult)\n$synth.Rate=-1\n$synth.SetOutputToWaveFile($payload.outputPath)\n$synth.Speak($payload.narration)\n$synth.Dispose()`;
    try {
      await runPowerShell(script, JSON.stringify({ narration: parsed.narration, gender: voiceCatalog[parsed.voiceId].gender, outputPath }));
      const body = await readFile(outputPath);
      const durationMs = estimateSpeechDurationMs(parsed.narration);
      return { output: { body, mimeType: "audio/wav", durationMs }, model: "windows-system-speech", usage: { quantity: durationMs / 1_000, unit: "AUDIO_SECOND", estimatedCostUsd: 0 } };
    } catch (error) {
      throw new DomainError("WINDOWS_SAPI_FAILED", error instanceof Error ? error.message : String(error), "permanent");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }

  async execute<T>(request: AIRequest): Promise<AIResult<T>> {
    if (request.task !== "tts") throw new DomainError("UNSUPPORTED_AI_TASK", request.task);
    return this.synthesize(ttsInputSchema.parse(request.input)) as Promise<AIResult<T>>;
  }
}
