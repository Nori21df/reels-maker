"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { Button } from "./ui/button";
import { useToast } from "./toast-provider";
import { readResponseBody, responseError, transportError } from "../lib/client-request";

export function GenerateVideoButton({ seriesId, disabled = false }: { seriesId: string; disabled?: boolean }) {
  const router = useRouter();
  const { push } = useToast();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function generate() {
    setLoading(true); setError("");
    const timeout = window.setTimeout(() => { const message = "Still waiting for the queue. Confirm Redis and `pnpm worker` are running."; setError(message); push("error", message); }, 10_000);
    try {
      const response = await fetch(`/api/series/${seriesId}/generate`, { method: "POST" });
      const body = await readResponseBody(response);
      if (!response.ok) { const message = responseError(body, "Could not start generation"); setError(message); push("error", message); return; }
      const video = body.video as { id?: string } | undefined;
      if (!video?.id) { const message = "Generation response was incomplete. Please try again."; setError(message); push("error", message); return; }
      push("success", "Video queued — it will start generating shortly.");
      router.push(`/videos/${video.id}`);
    } catch (error) { const message = transportError(error, "Could not reach the server."); setError(message); push("error", message); }
    finally { window.clearTimeout(timeout); setLoading(false); }
  }
  return <div className="grid gap-2"><Button onClick={generate} disabled={disabled || loading}><Sparkles size={15} />{loading ? "Queuing…" : "Generate Video"}</Button>{error && <p className="max-w-52 text-right text-[10px] text-red-300">{error}</p>}</div>;
}
