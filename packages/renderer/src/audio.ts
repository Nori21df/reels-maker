import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DomainError } from "@faceless/shared";

function run(command: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = ""; let stderr = "";
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => reject(new DomainError("AUDIO_TOOL_UNAVAILABLE", `${command}: ${error.message}`)));
    child.on("close", (code) => code === 0 ? resolve(stdout) : reject(new DomainError("AUDIO_NORMALIZATION_FAILED", stderr.trim() || `${command} exited with ${code}`)));
  });
}

export type NormalizedAudio = { body: Buffer; mimeType: "audio/wav"; durationMs: number; sampleRate: 48000; channels: 1 };

export async function normalizeNarrationAudio(body: Buffer, tools: { ffmpegPath?: string; ffprobePath?: string } = {}): Promise<NormalizedAudio> {
  if (!body.byteLength) throw new DomainError("EMPTY_AUDIO", "The TTS provider returned an empty audio file");
  const root = await mkdtemp(path.join(tmpdir(), "faceless-audio-"));
  const inputPath = path.join(root, "input.wav");
  const outputPath = path.join(root, "normalized.wav");
  try {
    await writeFile(inputPath, body);
    await run(tools.ffmpegPath ?? "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", inputPath, "-vn", "-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", outputPath]);
    const probeText = await run(tools.ffprobePath ?? "ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate,channels:format=duration", "-of", "json", outputPath]);
    const probe = JSON.parse(probeText) as { streams?: Array<{ sample_rate?: string; channels?: number }>; format?: { duration?: string } };
    const stream = probe.streams?.[0];
    const durationMs = Math.round(Number(probe.format?.duration) * 1_000);
    if (stream?.sample_rate !== "48000" || stream.channels !== 1 || !Number.isFinite(durationMs) || durationMs <= 0) throw new DomainError("INVALID_NORMALIZED_AUDIO", "FFmpeg did not produce valid mono 48 kHz audio");
    return { body: await readFile(outputPath), mimeType: "audio/wav", durationMs, sampleRate: 48000, channels: 1 };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
