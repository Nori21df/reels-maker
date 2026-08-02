"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { Button } from "./ui/button";

export function GenerateVideoButton({ seriesId, disabled = false }: { seriesId: string; disabled?: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function generate() {
    setLoading(true); setError("");
    const response = await fetch(`/api/series/${seriesId}/generate`, { method: "POST" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { setError(body.message ?? "Could not start generation"); setLoading(false); return; }
    router.push(`/videos/${body.video.id}`);
  }
  return <div className="grid gap-2"><Button onClick={generate} disabled={disabled || loading}><Sparkles size={15} />{loading ? "Queuing…" : "Generate Video"}</Button>{error && <p className="max-w-52 text-right text-[10px] text-red-300">{error}</p>}</div>;
}
