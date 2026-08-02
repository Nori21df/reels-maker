"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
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
  return <ActionButton endpoint={`/api/videos/${videoId}/scenes/${sceneIndex}/regenerate`} label="Regenerate" onStarted={() => router.refresh()} />;
}
