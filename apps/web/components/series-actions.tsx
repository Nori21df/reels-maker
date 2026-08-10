"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pause, Play, Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { useToast } from "./toast-provider";
import { readResponseBody, responseError, transportError } from "../lib/client-request";

export function SeriesActions({ id, paused }: { id: string; paused: boolean }) {
  const router = useRouter(); const { push } = useToast(); const [pending, setPending] = useState(false); const [error, setError] = useState<string>();
  async function toggle() { setPending(true); setError(undefined); try { const response = await fetch(`/api/series/${id}/status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused: !paused }) }); const body = await readResponseBody(response); if (!response.ok) { const message = responseError(body, "Unable to update status"); setError(message); push("error", message); } else { push("success", paused ? "Series resumed" : "Series paused"); router.refresh(); } } catch (error) { const message = transportError(error, "Status update could not reach the server."); setError(message); push("error", message); } finally { setPending(false); } }
  async function remove() { if (!window.confirm("Delete this Series? This cannot be undone.")) return; setPending(true); setError(undefined); try { const response = await fetch(`/api/series/${id}`, { method: "DELETE" }); const body = await readResponseBody(response); if (!response.ok) { const message = responseError(body, "Unable to delete Series"); setError(message); push("error", message); } else { push("success", "Series deleted"); router.push("/series"); router.refresh(); } } catch (error) { const message = transportError(error, "Delete request could not reach the server."); setError(message); push("error", message); } finally { setPending(false); } }
  return <div><div className="flex flex-wrap gap-3"><Button variant="secondary" onClick={toggle} disabled={pending}>{paused ? <Play size={15} /> : <Pause size={15} />}{paused ? "Resume Series" : "Pause Series"}</Button><Button variant="danger" onClick={remove} disabled={pending}><Trash2 size={15} />Delete</Button></div>{error && <p className="mt-2 text-xs text-red-300">{error}</p>}</div>;
}

