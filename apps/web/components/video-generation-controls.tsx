"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Trash2, Upload } from "lucide-react";
import { Button } from "./ui/button";

function ActionButton({ endpoint, label, onStarted }: { endpoint: string; label: string; onStarted: () => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function run() {
    setLoading(true); setError("");
    const response = await fetch(endpoint, { method: "POST" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { setError(body.message ?? "Could not regenerate"); setLoading(false); return; }
    onStarted(); setLoading(false);
  }
  return <div><Button size="sm" variant="secondary" onClick={run} disabled={loading}><RefreshCw size={13} className={loading ? "animate-spin" : ""} />{loading ? "Starting…" : label}</Button>{error && <p className="mt-1 text-[10px] text-red-300">{error}</p>}</div>;
}

export function VideoLiveRefresh({ videoId, active }: { videoId: string; active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const source = new EventSource(`/api/videos/${videoId}/events`);
    const refresh = () => router.refresh();
    source.addEventListener("pipeline", refresh);
    return () => source.close();
  }, [active, router, videoId]);
  return null;
}

export function VideoRegenerateActions({ videoId }: { videoId: string }) {
  const router = useRouter();
  return <div className="flex flex-wrap gap-2"><ActionButton endpoint={`/api/videos/${videoId}/regenerate-topic`} label="New topic" onStarted={() => router.refresh()} /><ActionButton endpoint={`/api/videos/${videoId}/regenerate-script`} label="Rewrite script" onStarted={() => router.refresh()} /></div>;
}

export function SceneRegenerateButton({ videoId, sceneIndex }: { videoId: string; sceneIndex: number }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/scenes/${sceneIndex}/regenerate`} label="Rewrite scene" onStarted={() => router.refresh()} />;
}

export function GenerateVisualsButton({ videoId, label = "Generate visuals" }: { videoId: string; label?: string }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/generate-visuals`} label={label} onStarted={() => router.refresh()} />;
}

export function VoiceGenerationButton({ videoId, regenerate = false }: { videoId: string; regenerate?: boolean }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/${regenerate ? "regenerate-voice" : "generate-voice"}`} label={regenerate ? "New narration" : "Generate narration"} onStarted={() => router.refresh()} />;
}

export function SubtitleGenerationButton({ videoId, regenerate = false }: { videoId: string; regenerate?: boolean }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/generate-subtitles`} label={regenerate ? "Realign subtitles" : "Generate subtitles"} onStarted={() => router.refresh()} />;
}

export function RenderVideoButton({ videoId }: { videoId: string }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/render`} label="Render video" onStarted={() => router.refresh()} />;
}

export function SceneVisualControls({ videoId, sceneIndex, hasAsset }: { videoId: string; sceneIndex: number; hasAsset: boolean }) {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  async function upload(file?: File) {
    if (!file) return;
    setUploading(true); setError("");
    const form = new FormData(); form.set("image", file);
    const response = await fetch(`/api/videos/${videoId}/scenes/${sceneIndex}/upload-visual`, { method: "POST", body: form });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) setError(body.message ?? "Upload failed");
    else router.refresh();
    setUploading(false);
  }
  async function remove() {
    if (!window.confirm("Remove this image from the current revision? Older versions will remain in history.")) return;
    setRemoving(true); setError("");
    const response = await fetch(`/api/videos/${videoId}/scenes/${sceneIndex}/remove-visual`, { method: "DELETE" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) setError(body.message ?? "Could not remove image");
    else router.refresh();
    setRemoving(false);
  }
  return <div className="flex flex-wrap items-start gap-2"><ActionButton endpoint={`/api/videos/${videoId}/scenes/${sceneIndex}/regenerate-visual`} label={hasAsset ? "New image" : "Generate image"} onStarted={() => router.refresh()} /><label className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#30342a] bg-[#171914] px-3 text-xs font-semibold text-[#eef1e8] transition hover:bg-[#1d2018]"><input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploading} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} />{uploading ? <RefreshCw size={13} className="animate-spin" /> : <Upload size={13} />}{uploading ? "Uploading…" : "Upload"}</label>{hasAsset && <Button type="button" size="sm" variant="danger" onClick={() => void remove()} disabled={removing}>{removing ? <RefreshCw size={13} className="animate-spin" /> : <Trash2 size={13} />}{removing ? "Removing…" : "Remove"}</Button>}{error && <p className="w-full text-[10px] text-red-300">{error}</p>}</div>;
}
