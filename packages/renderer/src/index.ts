import { DomainError, stableHash } from "@faceless/shared";

export type RenderScene = { sceneId: string; imageAssetId: string; audioAssetId?: string; durationMs: number; crop?: string; motion?: string; transition?: string };
export type RenderManifestData = {
  videoProjectId: string;
  revision: number;
  scenes: RenderScene[];
  subtitleAssetId?: string;
  musicAssetId?: string;
  renderSettings: { width: number; height: number; fps: number };
};

export function createManifest(data: RenderManifestData, rendererVersion: string) {
  if (!data.scenes.length || data.scenes.some((scene) => scene.durationMs <= 0)) throw new DomainError("INVALID_RENDER_MANIFEST", "Manifest has an invalid timeline");
  return { ...data, rendererVersion, manifestHash: stableHash({ data, rendererVersion }) };
}

export function sceneRenderHash(input: RenderScene & { imageAssetHash: string; audioAssetHash?: string }, settings: RenderManifestData["renderSettings"], rendererVersion: string) {
  return stableHash({ input, settings, rendererVersion });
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
