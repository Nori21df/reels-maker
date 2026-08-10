"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, LoaderCircle } from "lucide-react";
import type { SeriesInput } from "@faceless/shared";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { useToast } from "./toast-provider";
import { readResponseBody, responseError, transportError } from "../lib/client-request";

const defaults: SeriesInput = { name: "", description: "", niche: "", language: "English", targetDuration: 45, aspectRatio: "9:16", visualStyle: "Dark cinematic illustration", voiceId: "narrator-male-warm", musicMode: "cinematic" };

export function SeriesForm({ seriesId, initial = defaults }: { seriesId?: string; initial?: SeriesInput }) {
  const router = useRouter(); const { push } = useToast(); const [pending, setPending] = useState(false); const [error, setError] = useState<string>();
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setError(undefined);
    const data = new FormData(event.currentTarget);
    const payload = { name: data.get("name"), description: data.get("description"), niche: data.get("niche"), language: data.get("language"), targetDuration: Number(data.get("targetDuration")), aspectRatio: "9:16", visualStyle: data.get("visualStyle"), voiceId: data.get("voiceId"), musicMode: data.get("musicMode") };
    try {
      const response = await fetch(seriesId ? `/api/series/${seriesId}` : "/api/series", { method: seriesId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await readResponseBody(response);
      if (!response.ok) { const first = result.fields && Object.values(result.fields).flat()[0]; const message = String(first || responseError(result, "Unable to save this Series")); setError(message); push("error", message); return; }
      const series = result.series as { id?: string } | undefined;
      if (!series?.id) { const message = "Series response was incomplete. Please try again."; setError(message); push("error", message); return; }
      push("success", seriesId ? "Series updated" : "Series created");
      router.push(`/series/${series.id}`); router.refresh();
    } catch (reason) { const message = transportError(reason, "Unable to save this Series."); setError(message); push("error", message); }
    finally { setPending(false); }
  }
  return <form onSubmit={submit} className="grid gap-6 xl:grid-cols-[1fr_360px]">
    <section className="panel space-y-6 p-6 sm:p-8">
      <div><h2 className="display text-xl font-bold">Creative brief</h2><p className="mt-1 text-xs text-[#777d71]">The reusable direction behind every video in this Series.</p></div>
      <div className="grid gap-5 sm:grid-cols-2"><label className="field-label sm:col-span-2">Series name<Input name="name" defaultValue={initial.name} placeholder="Dark Korean History" minLength={2} maxLength={80} required /></label><label className="field-label">Niche<Input name="niche" defaultValue={initial.niche} placeholder="Historical mysteries" required /></label><label className="field-label">Language<select name="language" defaultValue={initial.language} className="field-input"><option>English</option><option>Korean</option><option>Vietnamese</option><option>Spanish</option><option>Japanese</option></select></label><label className="field-label sm:col-span-2">Description<Textarea name="description" defaultValue={initial.description} placeholder="Short cinematic stories about strange events in Korean history." minLength={10} maxLength={500} required /></label></div>
      <div><span className="field-label">Target duration</span><div className="mt-2 grid grid-cols-3 gap-3">{[30,45,60].map((duration) => <label key={duration} className="cursor-pointer"><input className="peer sr-only" type="radio" name="targetDuration" value={duration} defaultChecked={initial.targetDuration === duration} /><span className="flex h-14 items-center justify-center rounded-xl border border-[#30342a] bg-[#12140f] text-sm font-semibold text-[#81877b] transition peer-checked:border-[#d7ff62] peer-checked:bg-[#d7ff62]/10 peer-checked:text-[#d7ff62]">{duration} sec</span></label>)}</div></div>
    </section>
    <aside className="space-y-6">
      <section className="panel space-y-5 p-6"><div><h2 className="display text-lg font-bold">Production style</h2><p className="mt-1 text-xs text-[#777d71]">Defaults can be refined per video later.</p></div><label className="field-label">Visual style<select name="visualStyle" defaultValue={initial.visualStyle} className="field-input"><option>Dark cinematic illustration</option><option>Editorial collage</option><option>Minimal 3D</option><option>Documentary photography</option><option>Anime noir</option></select></label><label className="field-label">Narrator<select name="voiceId" defaultValue={initial.voiceId} className="field-input"><option value="narrator-male-warm">Male · Warm narrator</option><option value="narrator-female-clear">Female · Clear documentary</option><option value="narrator-male-deep">Male · Deep cinematic</option></select></label><label className="field-label">Music<select name="musicMode" defaultValue={initial.musicMode} className="field-input"><option value="cinematic">Cinematic underscore</option><option value="ambient">Ambient texture</option><option value="upbeat">Upbeat rhythm</option><option value="none">No music</option></select></label><label className="field-label">Aspect ratio<Input value="9:16 · Vertical" readOnly disabled /></label></section>
      {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">{error}</p>}
      <div className="flex gap-3"><Button type="button" variant="secondary" className="flex-1" onClick={() => router.back()}><ArrowLeft size={15} />Cancel</Button><Button disabled={pending} className="flex-1">{pending ? <LoaderCircle size={16} className="animate-spin" /> : <Check size={16} />}{seriesId ? "Save changes" : "Create Series"}</Button></div>
    </aside>
  </form>;
}

