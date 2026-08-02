import { afterEach, describe, expect, it, vi } from "vitest";
import { AIRouter, AIProviderRegistry, CircuitBreaker, DeterministicTTSProvider, MemoryQuotaTracker, OmniVoiceLocalTTSProvider, OpenAITTSProvider } from "@faceless/ai";
import { normalizeNarrationAudio } from "@faceless/renderer";
import { MemoryUsageLedger } from "@faceless/shared";

const input = { narration: "A complete narration sample with enough words to exercise the speech provider contract.", voiceId: "narrator-male-warm" as const, language: "English" };

afterEach(() => vi.unstubAllGlobals());

describe("Phase 4 text to speech", () => {
  it("routes deterministic whole-narration synthesis and records audio seconds", async () => {
    const registry = new AIProviderRegistry();
    registry.register({ provider: new DeterministicTTSProvider(), enabled: true, priority: 1, models: ["mock-narrator-v1"] });
    const usage = new MemoryUsageLedger();
    const router = new AIRouter(registry, new CircuitBreaker(), new MemoryQuotaTracker(), usage);
    const result = await router.execute({ task: "tts", input });
    expect(Buffer.isBuffer((result.output as { body: Buffer }).body)).toBe(true);
    expect(result.provider).toBe("mock-tts");
    expect(usage.records).toMatchObject([{ category: "TTS", operation: "tts", unit: "AUDIO_SECOND" }]);
  });

  it("normalizes provider audio to browser-playable mono 48 kHz WAV", async () => {
    const generated = await new DeterministicTTSProvider().synthesize(input);
    const normalized = await normalizeNarrationAudio(generated.output.body);
    expect(normalized.body.subarray(0, 4).toString()).toBe("RIFF");
    expect(normalized).toMatchObject({ mimeType: "audio/wav", sampleRate: 48000, channels: 1 });
    expect(normalized.durationMs).toBeGreaterThan(1_000);
  }, 30_000);

  it("uses the documented OpenAI speech endpoint through its provider adapter", async () => {
    const wav = (await new DeterministicTTSProvider().synthesize(input)).output.body;
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(Uint8Array.from(wav).buffer, { status: 200, headers: { "Content-Type": "audio/wav" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await new OpenAITTSProvider("test-key", "gpt-4o-mini-tts").synthesize(input);
    expect(result.model).toBe("gpt-4o-mini-tts");
    expect(fetchMock).toHaveBeenCalledWith("https://api.openai.com/v1/audio/speech", expect.objectContaining({ method: "POST" }));
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({ model: "gpt-4o-mini-tts", voice: "cedar", response_format: "wav" });
  });

  it("maps provider-neutral voices to the local OmniVoice service", async () => {
    const wav = (await new DeterministicTTSProvider().synthesize(input)).output.body;
    const fetchMock = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(Uint8Array.from(wav).buffer, { status: 200, headers: { "Content-Type": "audio/wav", "X-OmniVoice-Model": "k2-fsa/OmniVoice" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await new OmniVoiceLocalTTSProvider().synthesize(input);
    expect(result.model).toBe("k2-fsa/OmniVoice");
    expect(result.usage.estimatedCostUsd).toBe(0);
    expect(fetchMock).toHaveBeenCalledWith("http://127.0.0.1:8100/synthesize", expect.objectContaining({ method: "POST" }));
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({ language: "English", instruct: "male, middle-aged, moderate pitch, American accent" });
  });
});
