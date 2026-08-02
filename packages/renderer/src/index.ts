import { DomainError, stableHash } from "@faceless/shared";

export type RenderScene = { sceneId: string; imageAssetId: string; audioAssetId?: string; durationMs: number; crop?: string; motion?: string; transition?: string };
export type RenderManifestData = {
  videoProjectId: string;
  revision: number;
  scenes: RenderScene[];
  voiceAssetId: string;
  subtitleAssetId: string;
  musicAssetId?: string;
  renderSettings: { width: number; height: number; fps: number; crf?: number; preset?: string };
};

export function createManifest(data: RenderManifestData, rendererVersion: string) {
  if (!data.voiceAssetId || !data.subtitleAssetId || !data.scenes.length || data.scenes.some((scene) => scene.durationMs <= 0)) throw new DomainError("INVALID_RENDER_MANIFEST", "Manifest has an invalid timeline or required asset");
  if (data.renderSettings.width !== 1080 || data.renderSettings.height !== 1920 || data.renderSettings.fps !== 30) throw new DomainError("UNSUPPORTED_RENDER_PROFILE", "Phase 6 requires the 1080x1920 at 30 fps profile");
  return { ...data, rendererVersion, manifestHash: stableHash({ data, rendererVersion }) };
}

export function sceneRenderHash(input: RenderScene & { imageAssetHash: string; audioAssetHash?: string }, settings: RenderManifestData["renderSettings"], rendererVersion: string) {
  const contentInputs = { imageAssetHash: input.imageAssetHash, audioAssetHash: input.audioAssetHash, durationMs: input.durationMs, crop: input.crop, motion: input.motion, transition: input.transition };
  return stableHash({ input: contentInputs, settings, rendererVersion });
}

export class SceneRenderCache {
  private readonly values = new Map<string, string>();
  get(hash: string) { return this.values.get(hash); }
  put(hash: string, objectKey: string) { this.values.set(hash, objectKey); }
  resolve(hash: string, factory: () => string) {
    const hit = this.get(hash);
    if (hit) return { hit: true, objectKey: hit };
    const objectKey = factory(); this.put(hash, objectKey); return { hit: false, objectKey };
  }
}

export type RenderFailure = "transient_storage" | "ffmpeg_crash" | "filesystem" | "timeout" | "resource" | "invalid_manifest" | "missing_asset" | "corrupt_media" | "unsupported_media" | "invalid_timeline";
export class RenderExecutionPolicy {
  readonly attempts = 3;
  readonly timeoutMs = 15 * 60_000;
  isRetryable(failure: RenderFailure) { return ["transient_storage", "ffmpeg_crash", "filesystem", "timeout", "resource"].includes(failure); }
}

export * from "./audio";
export * from "./ffmpeg";
