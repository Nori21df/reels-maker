"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pause, Play, Trash2 } from "lucide-react";
import { Button } from "./ui/button";

export function SeriesActions({ id, paused }: { id: string; paused: boolean }) {
  const router = useRouter(); const [pending, setPending] = useState(false); const [error, setError] = useState<string>();
  async function toggle() { setPending(true); setError(undefined); const response = await fetch(`/api/series/${id}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused: !paused }) }); if (!response.ok) { setError("Unable to update status"); setPending(false); return; } router.refresh(); }
  async function remove() { if (!window.confirm("Delete this Series? This cannot be undone.")) return; setPending(true); const response = await fetch(`/api/series/${id}`, { method: "DELETE" }); if (!response.ok) { setError("Unable to delete Series"); setPending(false); return; } router.push("/series"); router.refresh(); }
  return <div><div className="flex flex-wrap gap-3"><Button variant="secondary" onClick={toggle} disabled={pending}>{paused ? <Play size={15} /> : <Pause size={15} />}{paused ? "Resume Series" : "Pause Series"}</Button><Button variant="danger" onClick={remove} disabled={pending}><Trash2 size={15} />Delete</Button></div>{error && <p className="mt-2 text-xs text-red-300">{error}</p>}</div>;
}

