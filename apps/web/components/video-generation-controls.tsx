"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Trash2, Upload } from "lucide-react";
import { Button } from "./ui/button";
import { useToast } from "./toast-provider";
import { readResponseBody, responseError, transportError } from "../lib/client-request";

function ActionButton({ endpoint, label, onStarted, disabled = false, successMessage, confirmMessage }: { endpoint: string; label: string; onStarted: () => void; disabled?: boolean; successMessage?: string; confirmMessage?: string }) {
  const { push } = useToast();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function run() {
    if (confirmMessage && !window.confirm(confirmMessage)) return;
    setLoading(true); setError("");
    try {
      const response = await fetch(endpoint, { method: "POST" });
      const body = await readResponseBody(response);
      if (!response.ok) { const message = responseError(body, "Could not regenerate"); setError(message); push("error", message); return; }
      push("success", successMessage ?? `${label} started`);
      onStarted();
    } catch (error) { const message = transportError(error, "Could not reach the server."); setError(message); push("error", message); }
    finally { setLoading(false); }
  }
  return <div><Button size="sm" variant="secondary" onClick={run} disabled={disabled || loading} aria-busy={loading}><RefreshCw size={13} className={loading ? "animate-spin" : ""} />{loading ? "Starting…" : label}</Button>{error && <p className="mt-1 text-[10px] text-red-300" role="alert">{error}</p>}</div>;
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

export function VideosLiveRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => router.refresh(), 3000);
    return () => window.clearInterval(id);
  }, [active, router]);
  return null;
}

export function VideoRegenerateActions({ videoId, disabled = false }: { videoId: string; disabled?: boolean }) {
  const router = useRouter();
  return <div className="flex flex-wrap gap-2"><ActionButton endpoint={`/api/videos/${videoId}/regenerate-topic`} label="New topic" disabled={disabled} onStarted={() => router.refresh()} /><ActionButton endpoint={`/api/videos/${videoId}/regenerate-script`} label="Rewrite script" disabled={disabled} onStarted={() => router.refresh()} /></div>;
}

export function SceneRegenerateButton({ videoId, sceneIndex }: { videoId: string; sceneIndex: number }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/scenes/${sceneIndex}/regenerate`} label="Rewrite scene" onStarted={() => router.refresh()} />;
}

export function GenerateVisualsButton({ videoId, label = "Generate visuals", disabled = false }: { videoId: string; label?: string; disabled?: boolean }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/generate-visuals`} label={label} disabled={disabled} onStarted={() => router.refresh()} />;
}

export function VoiceGenerationButton({ videoId, regenerate = false }: { videoId: string; regenerate?: boolean }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/${regenerate ? "regenerate-voice" : "generate-voice"}`} label={regenerate ? "New narration" : "Generate narration"} onStarted={() => router.refresh()} />;
}

export function SubtitleGenerationButton({ videoId, regenerate = false }: { videoId: string; regenerate?: boolean }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/generate-subtitles`} label={regenerate ? "Realign subtitles" : "Generate subtitles"} successMessage={regenerate ? "Subtitle realignment queued" : "Subtitle generation queued"} confirmMessage={regenerate ? "Realign subtitles from the current narration? This creates a new revision and keeps the current revision in history." : undefined} onStarted={() => router.refresh()} />;
}

export function RenderVideoButton({ videoId, force = false, label = "Render video" }: { videoId: string; force?: boolean; label?: string }) {
  const router = useRouter();
  return <ActionButton endpoint={`/api/videos/${videoId}/render${force ? "?force=1" : ""}`} label={label} successMessage={force ? "Fresh render queued" : "Render queued"} confirmMessage={force ? "Render a fresh MP4 from this revision? The current video stays available until the new render finishes." : undefined} onStarted={() => router.refresh()} />;
}

export function SceneVisualControls({ videoId, sceneIndex, hasAsset }: { videoId: string; sceneIndex: number; hasAsset: boolean }) {
  const router = useRouter();
  const { push } = useToast();
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  async function upload(file?: File) {
    if (!file) return;
    setUploading(true); setError("");
    const form = new FormData(); form.set("image", file);
    try {
      const response = await fetch(`/api/videos/${videoId}/scenes/${sceneIndex}/upload-visual`, { method: "POST", body: form });
      const body = await readResponseBody(response);
      if (!response.ok) { const message = responseError(body, "Upload failed"); setError(message); push("error", message); } else { push("success", "Image uploaded"); router.refresh(); }
    } catch (error) { const message = transportError(error, "Upload could not reach the server."); setError(message); push("error", message); }
    finally { setUploading(false); }
  }
  async function remove() {
    if (!window.confirm("Remove this image from the current revision? Older versions will remain in history.")) return;
    setRemoving(true); setError("");
    try {
      const response = await fetch(`/api/videos/${videoId}/scenes/${sceneIndex}/remove-visual`, { method: "DELETE" });
      const body = await readResponseBody(response);
      if (!response.ok) { const message = responseError(body, "Could not remove image"); setError(message); push("error", message); } else { push("success", "Image removed"); router.refresh(); }
    } catch (error) { const message = transportError(error, "Image removal could not reach the server."); setError(message); push("error", message); }
    finally { setRemoving(false); }
  }
  return <div className="flex flex-wrap items-start gap-2"><ActionButton endpoint={`/api/videos/${videoId}/scenes/${sceneIndex}/regenerate-visual`} label={hasAsset ? "New image" : "Generate image"} onStarted={() => router.refresh()} /><label className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#30342a] bg-[#171914] px-3 text-xs font-semibold text-[#eef1e8] transition hover:bg-[#1d2018]"><input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploading} onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} />{uploading ? <RefreshCw size={13} className="animate-spin" /> : <Upload size={13} />}{uploading ? "Uploading…" : "Upload"}</label>{hasAsset && <Button type="button" size="sm" variant="danger" onClick={() => void remove()} disabled={removing}>{removing ? <RefreshCw size={13} className="animate-spin" /> : <Trash2 size={13} />}{removing ? "Removing…" : "Remove"}</Button>}{error && <p className="w-full text-[10px] text-red-300">{error}</p>}</div>;
}

export function MusicControls({ videoId, currentTrackId, tracks }: { videoId: string; currentTrackId?: string | null; tracks: Array<{ id: string; title: string; artist: string; genre: string; mood: string; durationMs: number }> }) {
  const router = useRouter(); const { push } = useToast(); const [trackId, setTrackId] = useState(currentTrackId ?? ""); const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  async function update(method: "POST" | "DELETE") { setLoading(true); setError(""); try { const response = await fetch(`/api/videos/${videoId}/music`, method === "POST" ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trackId }) } : { method }); const body = await readResponseBody(response); if (!response.ok) { const message = responseError(body, "Music update failed"); setError(message); push("error", message); } else { push("success", method === "POST" ? "Background music updated" : "Background music cleared"); router.refresh(); } } catch (error) { const message = transportError(error, "Music update could not reach the server."); setError(message); push("error", message); } finally { setLoading(false); } }
  return <div className="mt-5 space-y-3"><select value={trackId} onChange={(event) => setTrackId(event.target.value)} className="h-10 w-full rounded-lg border border-[#30342a] bg-[#11130f] px-3 text-sm text-[#eef1e8]"><option value="">No background music</option>{tracks.map((track) => <option key={track.id} value={track.id}>{track.title} · {track.artist} · {track.mood}</option>)}</select>{trackId && <audio controls preload="metadata" src={`/api/music/${trackId}/stream`} className="w-full" />}<div className="flex gap-2"><Button size="sm" onClick={() => void update("POST")} disabled={!trackId || loading}>{loading ? "Saving…" : currentTrackId ? "Change" : "Assign"}</Button>{currentTrackId && <Button size="sm" variant="secondary" onClick={() => void update("DELETE")} disabled={loading}>Clear</Button>}</div>{error && <p className="text-[10px] text-red-300">{error}</p>}</div>;
}

export function SceneEditor({ videoId, scene }: { videoId: string; scene: { sceneIndex: number; motion?: string | null; transition?: string | null; narration: string; narrationOverride?: string | null } }) {
  const router = useRouter(); const { push } = useToast(); const [motion, setMotion] = useState(scene.motion ?? ""); const [transition, setTransition] = useState(scene.transition ?? ""); const [narration, setNarration] = useState(scene.narrationOverride ?? ""); const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  async function save() { setLoading(true); setError(""); try { const response = await fetch(`/api/videos/${videoId}/scenes/${scene.sceneIndex}/edit`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motion: motion || null, transition: transition || null, narration }) }); const body = await readResponseBody(response); if (!response.ok) { const message = responseError(body, "Scene update failed"); setError(message); push("error", message); } else { push("success", "Scene updated"); router.refresh(); } } catch (error) { const message = transportError(error, "Scene update could not reach the server."); setError(message); push("error", message); } finally { setLoading(false); } }
  return <div className="mt-5 grid gap-3 border-t border-[#252820] pt-4"><div className="grid gap-2 sm:grid-cols-2"><select value={motion} onChange={(event) => setMotion(event.target.value)} className="h-9 rounded-lg border border-[#30342a] bg-[#11130f] px-2 text-xs"><option value="">Default motion</option><option value="zoom-in">Zoom in</option><option value="zoom-out">Zoom out</option><option value="pan-left">Pan left</option><option value="pan-right">Pan right</option></select><select value={transition} onChange={(event) => setTransition(event.target.value)} className="h-9 rounded-lg border border-[#30342a] bg-[#11130f] px-2 text-xs"><option value="">Default transition</option><option value="fade">Fade</option><option value="smoothleft">Smooth left</option><option value="dissolve">Dissolve</option></select></div><textarea value={narration} maxLength={4000} placeholder="Override narration (blank uses original)" onChange={(event) => setNarration(event.target.value)} className="min-h-20 rounded-lg border border-[#30342a] bg-[#11130f] p-3 text-xs" /><Button size="sm" className="w-fit" onClick={() => void save()} disabled={loading}>{loading ? "Saving…" : "Update scene"}</Button>{error && <p className="text-[10px] text-red-300">{error}</p>}</div>;
}
