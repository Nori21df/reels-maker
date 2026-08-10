import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { notFound } from "next/navigation";
import { seriesService } from "@faceless/db";
import { SeriesNotFoundError, type SeriesInput } from "@faceless/shared";
import { requireUser } from "../../../../../lib/auth";
import { SeriesForm } from "../../../../../components/series-form";

export default async function EditSeriesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const user = await requireUser(`/series/${id}/edit`);
  let series; try { series = await seriesService.get(user.id, id); } catch (error) { if (error instanceof SeriesNotFoundError) notFound(); throw error; }
  const initial: SeriesInput = { name: series.name, description: series.description, niche: series.niche, language: series.language, targetDuration: series.targetDuration, aspectRatio: "9:16", visualStyle: series.visualStyle, voiceId: series.voiceId, musicMode: series.musicMode };
  return <><header className="border-b border-[#20231c] pb-7"><Link href={`/series/${series.id}`} className="inline-flex items-center gap-2 text-xs font-semibold text-[#8d9386] hover:text-[#d7ff62]"><ArrowLeft size={14} />Back to series</Link><p className="mt-5 text-[11px] font-bold uppercase tracking-[.22em] text-[#d7ff62]">Series settings</p><h1 className="display mt-3 text-4xl font-extrabold sm:text-5xl">Edit {series.name}</h1><p className="mt-3 text-sm text-[#8d9386]">Changes affect future videos; generated assets remain revision-safe.</p></header><div className="mt-7"><SeriesForm seriesId={series.id} initial={initial} /></div></>;
}

