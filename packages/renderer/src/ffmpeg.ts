import { spawn } from "node:child_process";
import { DomainError } from "@faceless/shared";

export const PHASE6_RENDERER_VERSION = "phase6-ffmpeg-v1";

type ToolOptions = { ffmpegPath?: string; ffprobePath?: string; timeoutMs?: number };

function run(command: string, args: string[], timeoutMs: number) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = ""; let stderr = ""; let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new DomainError("RENDER_TIMEOUT", `${command} exceeded ${timeoutMs}ms`, "retryable"));
    }, timeoutMs);
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr = `${stderr}${chunk}`.slice(-16_000); });
    child.on("error", (error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      reject(new DomainError("RENDER_TOOL_UNAVAILABLE", `${command}: ${error.message}`, "retryable"));
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new DomainError("FFMPEG_FAILED", stderr.trim() || `${command} exited with ${code}`, "retryable"));
    });
  });
}

function motionFilter(motion: string | undefined, frames: number) {
  const progress = `on/${Math.max(1, frames - 1)}`;
  if (motion === "zoom-out") return `zoompan=z='1.08-0.079*${progress}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
  if (motion === "pan-left") return `zoompan=z='1.06':x='(iw-iw/zoom)*(1-${progress})':y='ih/2-(ih/zoom/2)'`;
  if (motion === "pan-right") return `zoompan=z='1.06':x='(iw-iw/zoom)*${progress}':y='ih/2-(ih/zoom/2)'`;
  return `zoompan=z='1.001+0.079*${progress}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
}

export async function renderSceneIntermediate(input: { imagePath: string; outputPath: string; durationMs: number; width: number; height: number; fps: number; motion?: string; crf?: number; preset?: string }, tools: ToolOptions = {}) {
  const duration = input.durationMs / 1_000;
  const frames = Math.max(1, Math.ceil(duration * input.fps));
  const filter = [`scale=${input.width}:${input.height}:force_original_aspect_ratio=increase`, `crop=${input.width}:${input.height}`, `${motionFilter(input.motion, frames)}:d=${frames}:s=${input.width}x${input.height}:fps=${input.fps}`, "setsar=1", "format=yuv420p"].join(",");
  await run(tools.ffmpegPath ?? "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-loop", "1", "-framerate", String(input.fps), "-i", input.imagePath, "-vf", filter, "-t", duration.toFixed(3), "-an", "-c:v", "libx264", "-preset", input.preset ?? "fast", "-crf", String(input.crf ?? 22), "-pix_fmt", "yuv420p", input.outputPath], tools.timeoutMs ?? 15 * 60_000);
}

function escapeAssPath(filePath: string) {
  return filePath.replaceAll("\\", "/").replace(":", "\\:").replaceAll("'", "\\'");
}

const transitions = new Set(["fade", "smoothleft", "smoothright", "fadeblack", "circleopen", "dissolve"]);

export async function composeVerticalVideo(input: { scenePaths: string[]; sceneDurationsMs: number[]; transitions?: Array<string | undefined>; voicePath: string; subtitlePath: string; musicPath?: string; outputPath: string; width: number; height: number; fps: number; crf?: number; preset?: string }, tools: ToolOptions = {}) {
  if (!input.scenePaths.length || input.scenePaths.length !== input.sceneDurationsMs.length) throw new DomainError("INVALID_TIMELINE", "Scene inputs and durations do not match");
  const durationSeconds = input.sceneDurationsMs.reduce((sum, value) => sum + value, 0) / 1_000;
  const args = ["-hide_banner", "-loglevel", "error", "-y"];
  for (const scenePath of input.scenePaths) args.push("-i", scenePath);
  const voiceIndex = input.scenePaths.length;
  args.push("-i", input.voicePath);
  const musicIndex = input.musicPath ? voiceIndex + 1 : -1;
  if (input.musicPath) args.push("-stream_loop", "-1", "-i", input.musicPath);

  const filters: string[] = [];
  let videoLabel = "0:v";
  let overlapTotal = 0;
  let accumulated = input.sceneDurationsMs[0] / 1_000;
  for (let index = 1; index < input.scenePaths.length; index += 1) {
    const overlap = Math.min(0.35, input.sceneDurationsMs[index - 1] / 4_000, input.sceneDurationsMs[index] / 4_000);
    overlapTotal += overlap;
    const transition = transitions.has(input.transitions?.[index - 1] ?? "") ? input.transitions?.[index - 1] : "fade";
    const output = `vx${index}`;
    const offset = Math.max(0, accumulated - overlapTotal);
    filters.push(`[${videoLabel}][${index}:v]xfade=transition=${transition}:duration=${overlap.toFixed(3)}:offset=${offset.toFixed(3)}[${output}]`);
    videoLabel = output;
    accumulated += input.sceneDurationsMs[index] / 1_000;
  }
  const subtitle = `ass=filename='${escapeAssPath(input.subtitlePath)}'`;
  filters.push(`[${videoLabel}]tpad=stop_mode=clone:stop_duration=${overlapTotal.toFixed(3)},trim=duration=${durationSeconds.toFixed(3)},fps=${input.fps},${subtitle},format=yuv420p[vout]`);

  if (input.musicPath) {
    filters.push(`[${voiceIndex}:a]asplit=2[voicekey][voicein]`);
    filters.push(`[${musicIndex}:a]volume=0.24,atrim=duration=${durationSeconds.toFixed(3)}[music]`);
    filters.push(`[music][voicekey]sidechaincompress=threshold=0.025:ratio=10:attack=20:release=500[ducked]`);
    filters.push(`[voicein]loudnorm=I=-16:TP=-1.5:LRA=11[voice]`);
    filters.push(`[voice][ducked]amix=inputs=2:duration=first:dropout_transition=0,loudnorm=I=-14:TP=-1.5:LRA=11,apad,atrim=duration=${durationSeconds.toFixed(3)}[aout]`);
  } else {
    filters.push(`[${voiceIndex}:a]loudnorm=I=-16:TP=-1.5:LRA=11,apad,atrim=duration=${durationSeconds.toFixed(3)}[aout]`);
  }
  args.push("-filter_complex", filters.join(";"), "-map", "[vout]", "-map", "[aout]", "-t", durationSeconds.toFixed(3), "-c:v", "libx264", "-preset", input.preset ?? "fast", "-crf", String(input.crf ?? 22), "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", String(input.fps), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", input.outputPath);
  await run(tools.ffmpegPath ?? "ffmpeg", args, tools.timeoutMs ?? 15 * 60_000);
}

export type ValidatedRender = { durationMs: number; width: number; height: number; fps: number; videoCodec: string; audioCodec: string };

export async function validateRenderedVideo(filePath: string, expected: { width: number; height: number; fps: number; durationMs: number }, tools: ToolOptions = {}): Promise<ValidatedRender> {
  const text = await run(tools.ffprobePath ?? "ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate:format=duration", "-of", "json", filePath], tools.timeoutMs ?? 30_000);
  const probe = JSON.parse(text) as { streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string }>; format?: { duration?: string } };
  const video = probe.streams?.find((stream) => stream.codec_type === "video");
  const audio = probe.streams?.find((stream) => stream.codec_type === "audio");
  const [numerator, denominator] = (video?.r_frame_rate ?? "0/1").split("/").map(Number);
  const fps = denominator ? numerator / denominator : 0;
  const durationMs = Math.round(Number(probe.format?.duration) * 1_000);
  if (video?.codec_name !== "h264" || video.width !== expected.width || video.height !== expected.height || Math.abs(fps - expected.fps) > 0.01 || audio?.codec_name !== "aac" || !Number.isFinite(durationMs) || Math.abs(durationMs - expected.durationMs) > 1_000) {
    throw new DomainError("INVALID_RENDER_OUTPUT", "FFprobe rejected the rendered MP4 profile or duration");
  }
  return { durationMs, width: video.width, height: video.height, fps, videoCodec: video.codec_name, audioCodec: audio.codec_name };
}
