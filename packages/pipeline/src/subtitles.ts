import { Prisma } from "@faceless/prisma-phase4";
import { getConfig } from "@faceless/config";
import { db } from "@faceless/db";
import type { QueueBroker } from "@faceless/queue";
import { publishVideoEvent } from "@faceless/queue";
import { DomainError, joinSceneNarration, logger, type PipelineEvent } from "@faceless/shared";
import type { StorageProvider } from "@faceless/storage";
import { cloneCurrentRevision } from "./revision";
import { withSerializableRetry } from "./transaction";

export type WordTiming = { text: string; startMs: number; endMs: number; confidence?: number };
export type SubtitleCueData = { startMs: number; endMs: number; text: string; words: WordTiming[] };
export type SubtitleJobData = { videoProjectId: string; revision: number; userId: string };

export interface SubtitleAlignmentProvider {
  readonly id: string;
  readonly model?: string;
  align(input: { audio: Buffer; transcript: string; language: string }): Promise<WordTiming[]>;
}

const subtitleDependencyKey = "subtitles";
const subtitleLineageKey = "subtitles:ass";
export const subtitlePresetVersion = "clean-pop-v2";

function mapEvent(row: { id: string; videoProjectId: string; stage: string; eventType: string; progress: number; message: string | null; metadata: Prisma.JsonValue | null; createdAt: Date }): PipelineEvent {
  return { id: row.id, videoProjectId: row.videoProjectId, stage: row.stage, type: row.eventType, progress: row.progress, message: row.message ?? undefined, metadata: row.metadata as Record<string, unknown> | undefined, createdAt: row.createdAt };
}

async function publish(event: PipelineEvent) {
  try { await publishVideoEvent(event.videoProjectId, event); }
  catch (error) { logger.warn({ videoProjectId: event.videoProjectId, error: String(error) }, "subtitle.event.publish_failed"); }
}

function normalizedWord(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
}

export function transcriptWords(transcript: string) {
  return transcript.trim().split(/\s+/u).filter(Boolean);
}

export function validateWordTimings(words: WordTiming[], durationMs?: number) {
  if (!words.length) throw new DomainError("SUBTITLE_ALIGNMENT_EMPTY", "Alignment provider returned no word timestamps");
  let previousEnd = -1;
  for (const word of words) {
    if (!word.text.trim() || !Number.isFinite(word.startMs) || !Number.isFinite(word.endMs) || word.startMs < 0 || word.endMs <= word.startMs || word.startMs < previousEnd) {
      throw new DomainError("SUBTITLE_ALIGNMENT_INVALID", "Alignment provider returned invalid or overlapping word timestamps");
    }
    if (durationMs && word.endMs > durationMs + 1_000) throw new DomainError("SUBTITLE_ALIGNMENT_INVALID", "Word timestamps exceed narration duration");
    previousEnd = word.endMs;
  }
  return words;
}

function wordWeight(word: string) {
  return Math.max(1, normalizedWord(word).length);
}

function fillUnmatched(source: string[], aligned: Array<WordTiming | undefined>, durationMs: number) {
  let index = 0;
  while (index < aligned.length) {
    if (aligned[index]) { index += 1; continue; }
    const start = index;
    while (index < aligned.length && !aligned[index]) index += 1;
    const end = index;
    const left = start > 0 ? aligned[start - 1]?.endMs ?? 0 : 0;
    const right = end < aligned.length ? aligned[end]?.startMs ?? durationMs : durationMs;
    const available = Math.max(end - start, right - left);
    const weights = source.slice(start, end).map(wordWeight);
    const totalWeight = weights.reduce((sum, value) => sum + value, 0);
    let cursor = left;
    for (let offset = 0; offset < weights.length; offset++) {
      const remaining = weights.slice(offset).reduce((sum, value) => sum + value, 0);
      const share = offset === weights.length - 1 ? right - cursor : Math.max(1, Math.round(available * weights[offset] / totalWeight));
      const maxEnd = right - Math.max(0, remaining - weights[offset]);
      const wordEnd = Math.max(cursor + 1, Math.min(cursor + share, maxEnd));
      aligned[start + offset] = { text: source[start + offset], startMs: cursor, endMs: wordEnd };
      cursor = wordEnd;
    }
  }
}

export function reconcileTranscriptTimings(transcript: string, recognized: WordTiming[], durationMs: number): WordTiming[] {
  validateWordTimings(recognized, durationMs);
  const source = transcriptWords(transcript);
  if (!source.length) throw new DomainError("SUBTITLE_TRANSCRIPT_EMPTY", "Narration transcript is empty");
  const sourceNormalized = source.map(normalizedWord);
  const recognizedNormalized = recognized.map((word) => normalizedWord(word.text));
  const rows = source.length + 1;
  const columns = recognized.length + 1;
  const costs = Array.from({ length: rows }, () => Array<number>(columns).fill(0));
  for (let row = 0; row < rows; row++) costs[row][0] = row;
  for (let column = 0; column < columns; column++) costs[0][column] = column;
  for (let row = 1; row < rows; row++) {
    for (let column = 1; column < columns; column++) {
      const equal = sourceNormalized[row - 1] === recognizedNormalized[column - 1];
      costs[row][column] = Math.min(costs[row - 1][column] + 1, costs[row][column - 1] + 1, costs[row - 1][column - 1] + (equal ? 0 : 2));
    }
  }
  const aligned: Array<WordTiming | undefined> = Array(source.length).fill(undefined);
  let row = source.length;
  let column = recognized.length;
  let matchCount = 0;
  while (row > 0 && column > 0) {
    const equal = sourceNormalized[row - 1] === recognizedNormalized[column - 1];
    if (equal && costs[row][column] === costs[row - 1][column - 1]) {
      aligned[row - 1] = { ...recognized[column - 1], text: source[row - 1] };
      matchCount += 1; row -= 1; column -= 1;
    } else if (costs[row][column] === costs[row - 1][column] + 1) row -= 1;
    else if (costs[row][column] === costs[row][column - 1] + 1) column -= 1;
    else { row -= 1; column -= 1; }
  }
  if (matchCount / source.length < 0.45) throw new DomainError("SUBTITLE_ALIGNMENT_MISMATCH", "Whisper transcript does not match the narration closely enough");
  fillUnmatched(source, aligned, durationMs);
  return validateWordTimings(aligned as WordTiming[], durationMs);
}

export function buildSubtitleCues(words: WordTiming[], maxWords = 4, maxCharacters = 24): SubtitleCueData[] {
  if (maxWords < 1 || maxWords > 4 || maxCharacters < 12 || maxCharacters > 32) throw new DomainError("INVALID_SUBTITLE_PRESET", "Subtitle cues must contain 1 to 4 words within a safe line width");
  const cues: SubtitleCueData[] = [];
  let current: WordTiming[] = [];
  const flush = () => {
    if (!current.length) return;
    cues.push({ startMs: current[0].startMs, endMs: current.at(-1)!.endMs, text: current.map((item) => item.text).join(" "), words: current });
    current = [];
  };
  for (const word of words) {
    const candidate = [...current, word].map((item) => item.text).join(" ");
    if (current.length && candidate.length > maxCharacters) flush();
    current.push(word);
    const punctuationBreak = /[.!?;:]$/u.test(word.text);
    const durationBreak = word.endMs - current[0].startMs >= 1_600;
    if (current.length >= maxWords || punctuationBreak || durationBreak) {
      flush();
    }
  }
  flush();
  return cues;
}

function assTime(milliseconds: number) {
  const centiseconds = Math.max(0, Math.round(milliseconds / 10));
  const hours = Math.floor(centiseconds / 360_000);
  const minutes = Math.floor(centiseconds % 360_000 / 6_000);
  const seconds = Math.floor(centiseconds % 6_000 / 100);
  const fraction = centiseconds % 100;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(fraction).padStart(2, "0")}`;
}

function assText(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll("{", "\\{").replaceAll("}", "\\}").replaceAll("\n", "\\N");
}

export function generateAssSubtitles(cues: SubtitleCueData[]) {
  const header = `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\nScaledBorderAndShadow: yes\nWrapStyle: 0\nKerning: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: CleanPop,Arial,64,&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,4,0,2,130,130,280,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;
  const events = cues.flatMap((cue) => cue.words.map((word, activeIndex) => {
    const endMs = Math.max(word.startMs + 10, cue.words[activeIndex + 1]?.startMs ?? cue.endMs);
    const line = cue.words.map((item, index) => `{\\c&${index === activeIndex ? "H0000FFFF" : "H00FFFFFF"}&}${assText(item.text)}`).join(" ");
    return `Dialogue: 0,${assTime(word.startMs)},${assTime(endMs)},CleanPop,,0,0,0,,${line}`;
  }));
  return `${header}\n${events.join("\n")}\n`;
}

export class FasterWhisperAlignmentProvider implements SubtitleAlignmentProvider {
  readonly id = "faster-whisper-local";
  constructor(private readonly baseUrl: string, readonly model: string) {}

  async align(input: { audio: Buffer; transcript: string; language: string }) {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/u, "")}/align`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audioBase64: input.audio.toString("base64"), language: input.language }),
      });
    } catch (error) {
      throw new DomainError("SUBTITLE_ALIGNER_UNAVAILABLE", `Cannot reach local Whisper aligner at ${this.baseUrl}: ${error instanceof Error ? error.message : String(error)}`, "retryable");
    }
    if (!response.ok) {
      const message = await response.text();
      throw new DomainError("SUBTITLE_ALIGNMENT_FAILED", `Local Whisper returned ${response.status}: ${message.slice(0, 500)}`, response.status >= 500 ? "retryable" : "permanent");
    }
    const body = await response.json() as { words?: WordTiming[]; model?: string };
    return body.words ?? [];
  }
}

export function createConfiguredSubtitleAlignmentProvider() {
  const config = getConfig();
  return new FasterWhisperAlignmentProvider(config.SUBTITLE_ALIGNMENT_URL, config.SUBTITLE_ALIGNMENT_MODEL);
}

export class SubtitleGenerationService {
  constructor(private readonly queues: QueueBroker) {}

  async start(userId: string, videoProjectId: string, options: { force?: boolean } = {}) {
    const project = await db.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } } });
    if (!project?.script) throw new DomainError("VIDEO_SCRIPT_REQUIRED", "A complete script is required before subtitle generation");
    const [voice, existing] = await Promise.all([
      db.voiceTrack.findUnique({ where: { videoProjectId_revision: { videoProjectId, revision: project.revision } } }),
      db.subtitleTrack.findFirst({ where: { videoProjectId, revision: project.revision, active: true } }),
    ]);
    if (!voice) throw new DomainError("VOICE_REQUIRED", "Narration audio is required before subtitle generation");
    if (project.status === "GENERATING_SUBTITLES") return project;
    if (existing && !options.force) return project;
    if (existing && options.force) {
      const prepared = await this.prepareRegenerationRevision(userId, videoProjectId);
      await publish(prepared.event);
      await this.queues.enqueue("generation", { id: `subtitles:${videoProjectId}:${prepared.revision}:${Date.now()}`, name: "generate-subtitles", data: { videoProjectId, revision: prepared.revision, userId }, attempts: 3 });
      return prepared.project;
    }
    const transition = await db.$transaction(async (tx) => {
      await tx.pipelineDependency.upsert({ where: { videoProjectId_revision_key: { videoProjectId, revision: project.revision, key: subtitleDependencyKey } }, create: { videoProjectId, revision: project.revision, key: subtitleDependencyKey, state: "PENDING" }, update: { state: "PENDING", assetId: null } });
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { status: "GENERATING_SUBTITLES", currentStage: "SUBTITLES", progress: 68, errorCode: null, errorMessage: null } });
      const event = mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId, stage: "SUBTITLES", eventType: "subtitles.started", progress: 68, message: "Word-level alignment queued", metadata: { revision: project.revision } } }));
      return { project: updated, event };
    });
    await publish(transition.event);
    await this.queues.enqueue("generation", { id: `subtitles:${videoProjectId}:${project.revision}:initial`, name: "generate-subtitles", data: { videoProjectId, revision: project.revision, userId }, attempts: 3 });
    return transition.project;
  }

  private async prepareRegenerationRevision(userId: string, videoProjectId: string) {
    return withSerializableRetry(() => db.$transaction(async (tx) => {
      const project = await tx.videoProject.findFirst({ where: { id: videoProjectId, series: { userId } } });
      if (!project?.script) throw new DomainError("VIDEO_SCRIPT_REQUIRED", "A complete script is required before subtitle generation");
      const voice = await tx.voiceTrack.findUnique({ where: { videoProjectId_revision: { videoProjectId, revision: project.revision } } });
      if (!voice) throw new DomainError("VOICE_REQUIRED", "Narration audio is required before subtitle generation");
      const tracks = await tx.subtitleTrack.findFirst({ where: { videoProjectId, revision: project.revision, active: true } });
      if (!tracks) throw new DomainError("SUBTITLE_NOT_FOUND", "Subtitles must exist before realignment");
      const cloned = await cloneCurrentRevision(tx, project, { cloneVoice: true, cloneSubtitles: false, cloneMusic: true });
      await tx.pipelineDependency.create({ data: { videoProjectId, revision: cloned.revision, key: subtitleDependencyKey, state: "PENDING" } });
      const updated = await tx.videoProject.update({ where: { id: videoProjectId }, data: { revision: cloned.revision, status: "GENERATING_SUBTITLES", currentStage: "SUBTITLES", progress: 68, finalAssetId: null, errorCode: null, errorMessage: null } });
      const event = mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId, stage: "SUBTITLES", eventType: "subtitles.regeneration-started", progress: 68, message: "Word-level realignment queued on a new revision", metadata: { revision: cloned.revision } } }));
      return { project: updated, revision: cloned.revision, event };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  }
}

export class SubtitleJobProcessor {
  constructor(private readonly aligner: SubtitleAlignmentProvider, private readonly storage: StorageProvider) {}

  async process(data: SubtitleJobData) {
    const project = await db.videoProject.findUnique({ where: { id: data.videoProjectId }, include: { series: true } });
    if (!project || project.series.userId !== data.userId) throw new DomainError("VIDEO_NOT_FOUND", "Video was not found");
    if (project.revision !== data.revision) throw new DomainError("STALE_REVISION", "Subtitle job belongs to a stale revision");
    const existing = await db.subtitleTrack.findFirst({ where: { videoProjectId: project.id, revision: data.revision, active: true } });
    if (existing && project.status === "SUBTITLES_READY") return existing;
    const voice = await db.voiceTrack.findUnique({ where: { videoProjectId_revision: { videoProjectId: project.id, revision: data.revision } }, include: { asset: true } });
    if (!voice || !project.script) throw new DomainError("VOICE_REQUIRED", "Narration audio is required before subtitle alignment");
    await db.pipelineDependency.updateMany({ where: { videoProjectId: project.id, revision: data.revision, key: subtitleDependencyKey }, data: { state: "RUNNING" } });
    try {
      const metadata = voice.metadata as { wordTimestamps?: WordTiming[] } | null;
      const providerWords = metadata?.wordTimestamps;
      const audio = await this.storage.getObject(voice.asset.objectKey);
      const scenes = await db.scene.findMany({ where: { videoProjectId: project.id, revision: data.revision }, orderBy: { sceneIndex: "asc" } });
      const narration = joinSceneNarration(scenes);
      const rawWords = providerWords?.length ? providerWords : await this.aligner.align({ audio, transcript: narration, language: project.series.language });
      const words = providerWords?.length ? validateWordTimings(rawWords, voice.durationMs) : reconcileTranscriptTimings(narration, rawWords, voice.durationMs);
      const cues = buildSubtitleCues(words, 4, 24);
      const ass = Buffer.from(generateAssSubtitles(cues), "utf8");
      const latest = await db.subtitleTrack.aggregate({ where: { videoProjectId: project.id }, _max: { version: true } });
      const version = (latest._max.version ?? 0) + 1;
      const objectKey = `users/${data.userId}/series/${project.seriesId}/videos/${project.id}/subtitles/v${version}.ass`;
      const stored = await this.storage.putObject({ key: objectKey, body: ass, contentType: "text/x-ssa", userId: data.userId, videoProjectId: project.id });
      const saved = await db.$transaction(async (tx) => {
        const fresh = await tx.videoProject.findUniqueOrThrow({ where: { id: project.id } });
        if (fresh.revision !== data.revision) throw new DomainError("STALE_REVISION", "Subtitle result belongs to a stale revision");
        const parent = await tx.asset.findFirst({ where: { videoProjectId: project.id, lineageKey: subtitleLineageKey, active: true }, orderBy: { version: "desc" } });
        await tx.asset.updateMany({ where: { videoProjectId: project.id, lineageKey: subtitleLineageKey, active: true }, data: { active: false } });
        await tx.subtitleTrack.updateMany({ where: { videoProjectId: project.id, active: true }, data: { active: false } });
        const asset = await tx.asset.create({ data: { videoProjectId: project.id, parentAssetId: parent?.id, lineageKey: subtitleLineageKey, source: "generated", type: "subtitle-ass", lifecycle: "INTERMEDIATE", provider: providerWords?.length ? voice.provider : this.aligner.id, objectKey: stored.key, mimeType: stored.contentType, hash: stored.hash, sizeBytes: stored.size, version, revision: data.revision, active: true, metadata: { cueCount: cues.length, wordCount: words.length, preset: subtitlePresetVersion, alignmentModel: providerWords?.length ? voice.model : this.aligner.model } } });
        const track = await tx.subtitleTrack.create({ data: { videoProjectId: project.id, assetId: asset.id, provider: providerWords?.length ? voice.provider : this.aligner.id, model: providerWords?.length ? voice.model : this.aligner.model, preset: subtitlePresetVersion, durationMs: voice.durationMs, revision: data.revision, version, active: true, metadata: { wordCount: words.length, highlightedWords: true, maxWords: 4, maxCharacters: 24 }, cues: { create: cues.map((cue, cueIndex) => ({ videoProjectId: project.id, revision: data.revision, cueIndex, startMs: cue.startMs, endMs: cue.endMs, text: cue.text, wordData: cue.words as Prisma.InputJsonValue })) } } });
        await tx.pipelineDependency.upsert({ where: { videoProjectId_revision_key: { videoProjectId: project.id, revision: data.revision, key: subtitleDependencyKey } }, create: { videoProjectId: project.id, revision: data.revision, key: subtitleDependencyKey, state: "READY", assetId: asset.id }, update: { state: "READY", assetId: asset.id } });
        await tx.videoProject.update({ where: { id: project.id }, data: { status: "SUBTITLES_READY", currentStage: "SUBTITLES_READY", progress: 75, errorCode: null, errorMessage: null } });
        const event = mapEvent(await tx.pipelineEvent.create({ data: { videoProjectId: project.id, stage: "SUBTITLES", eventType: "subtitles.completed", progress: 75, message: `${cues.length} timed cues ready`, metadata: { revision: data.revision, assetId: asset.id, subtitleTrackId: track.id, provider: track.provider, version } } }));
        return { track, event };
      });
      await publish(saved.event);
      return saved.track;
    } catch (error) {
      if (!(error instanceof DomainError && error.code === "STALE_REVISION")) await db.$transaction([db.pipelineDependency.updateMany({ where: { videoProjectId: project.id, revision: data.revision, key: subtitleDependencyKey }, data: { state: "FAILED" } }), db.videoProject.updateMany({ where: { id: project.id, revision: data.revision }, data: { status: "FAILED", currentStage: "SUBTITLES_FAILED", errorCode: error instanceof DomainError ? error.code : "SUBTITLE_GENERATION_FAILED", errorMessage: error instanceof Error ? error.message : String(error) } })]);
      throw error;
    }
  }
}
