"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { Button } from "./ui/button";
import { readResponseBody, responseError, transportError } from "../lib/client-request";

export function GenerateVideoButton({ seriesId, disabled = false }: { seriesId: string; disabled?: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function generate() {
    setLoading(true); setError("");
    const timeout = window.setTimeout(() => setError("Still waiting for the queue. Confirm Redis and `pnpm worker` are running."), 10_000);
    try {
      const response = await fetch(`/api/series/${seriesId}/generate`, { method: "POST" });
      const body = await readResponseBody(response);
      if (!response.ok) { setError(responseError(body, "Could not start generation")); return; }
      const video = body.video as { id?: string } | undefined;
      if (!video?.id) { setError("Generation response was incomplete. Please try again."); return; }
      router.push(`/videos/${video.id}`);
    } catch (error) { setError(transportError(error, "Could not reach the server.")); }
    finally { window.clearTimeout(timeout); setLoading(false); }
  }
  return <div className="grid gap-2"><Button onClick={generate} disabled={disabled || loading}><Sparkles size={15} />{loading ? "Queuing…" : "Generate Video"}</Button>{error && <p className="max-w-52 text-right text-[10px] text-red-300">{error}</p>}</div>;
}
