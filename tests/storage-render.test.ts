import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LocalStorageProvider } from "@faceless/storage";
import { MemoryUsageLedger } from "@faceless/shared";
import { DependencyService, GenerationAssetWorker, MemoryAssetRepository, RenderAssetWorker, renderQueueJobId } from "@faceless/pipeline";
import { RenderExecutionPolicy, SceneRenderCache, createManifest, sceneRenderHash } from "@faceless/renderer";

const tempDirs: string[] = [];
async function storage(usage?: MemoryUsageLedger) { const root = await mkdtemp(path.join(os.tmpdir(), "faceless-")); tempDirs.push(root); return new LocalStorageProvider(root, usage); }
afterEach(async () => { await Promise.all(tempDirs.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

describe("shared object storage and render boundary", () => {
  it("writes and retrieves an object while recording storage usage", async () => {
    const usage = new MemoryUsageLedger(); const provider = await storage(usage);
    const result = await provider.putObject({ key: "users/u/videos/v/scenes/001/image.webp", body: Buffer.from("media"), contentType: "image/webp" });
    expect(await provider.getObject(result.key)).toEqual(Buffer.from("media"));
    expect(result.hash).toHaveLength(64);
    expect(usage.records.map((item) => item.category)).toEqual(["STORAGE_WRITE", "STORAGE_READ"]);
  });

  it("generation persists metadata and render resolves binary through asset IDs", async () => {
    const usage = new MemoryUsageLedger(); const provider = await storage(usage); const assets = new MemoryAssetRepository(); const deps = new DependencyService();
    deps.define({ videoProjectId: "v1", revision: 1, key: "visual:1", state: "PENDING" });
    const generated = await new GenerationAssetWorker(provider, assets, deps).execute({ videoProjectId: "v1", revision: 1, currentRevision: 1, dependencyKey: "visual:1", objectKey: "v1/scene.webp", body: Buffer.from("binary-image"), mimeType: "image/webp" });
    expect(assets.get(generated.id).objectKey).toBe("v1/scene.webp");
    const output = await new RenderAssetWorker(provider, assets, usage).execute({ renderManifestId: "manifest-1", assetIds: [generated.id], videoProjectId: "v1" });
    expect(output.toString()).toBe("binary-image");
    expect(usage.records.some((item) => item.category === "RENDER_CPU")).toBe(true);
  });

  it("creates immutable manifest identity and rejects invalid timelines", () => {
    const data = { videoProjectId: "v1", revision: 2, voiceAssetId: "voice-1", subtitleAssetId: "subs-1", scenes: [{ sceneId: "s1", imageAssetId: "a1", durationMs: 4000 }], renderSettings: { width: 1080, height: 1920, fps: 30 } };
    expect(createManifest(data, "1.0").manifestHash).toHaveLength(64);
    expect(() => createManifest({ ...data, scenes: [] }, "1.0")).toThrowError(/invalid timeline/i);
  });

  it("returns a scene render cache hit for unchanged inputs", () => {
    const hash = sceneRenderHash({ sceneId: "s1", imageAssetId: "a1", durationMs: 4000, imageAssetHash: "abc", motion: "zoom" }, { width: 1080, height: 1920, fps: 30 }, "1");
    expect(sceneRenderHash({ sceneId: "new-revision-scene", imageAssetId: "new-asset-row", durationMs: 4000, imageAssetHash: "abc", motion: "zoom" }, { width: 1080, height: 1920, fps: 30 }, "1")).toBe(hash);
    const cache = new SceneRenderCache();
    expect(cache.resolve(hash, () => "cache/s1.mp4").hit).toBe(false);
    expect(cache.resolve(hash, () => "wrong.mp4")).toEqual({ hit: true, objectKey: "cache/s1.mp4" });
  });

  it("keeps render resilience independent and classifies failures", () => {
    const policy = new RenderExecutionPolicy();
    expect(policy.attempts).toBe(3);
    expect(policy.isRetryable("ffmpeg_crash")).toBe(true);
    expect(policy.isRetryable("invalid_manifest")).toBe(false);
  });

  it("uses a fresh queue identity for each explicit rerender", () => {
    expect(renderQueueJobId("v1", 4, false, "ignored")).toBe("render:v1:4");
    expect(renderQueueJobId("v1", 4, true, "attempt-a")).toBe("render:v1:4:rerender:attempt-a");
    expect(renderQueueJobId("v1", 4, true, "attempt-b")).not.toBe(renderQueueJobId("v1", 4, true, "attempt-a"));
  });
});
