"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Upload } from "lucide-react";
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

export function GenerateVisualsButton({ videoId }: { videoId: string }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/generate-visuals`} label="Generate visuals" onStarted={() => router.refresh()} />;
}

export function SceneVisualControls({ videoId, sceneIndex }: { videoId: string; sceneIndex: number }) {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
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
  return <div className="flex flex-wrap items-start gap-2"><ActionButton endpoint={`/api/videos/${videoId}/scenes/${sceneIndex}/regenerate-visual`} label="New image" onStarted={() => router.refresh()} /><label className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#30342a] bg-[#171914] px-3 text-xs font-semibold text-[#eef1e8] transition hover:bg-[#1d2018]"><input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploading} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} />{uploading ? <RefreshCw size={13} className="animate-spin" /> : <Upload size={13} />}{uploading ? "Uploading…" : "Upload"}</label>{error && <p className="w-full text-[10px] text-red-300">{error}</p>}</div>;
}
