import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Clock3, Edit3, Film, Languages, Music2, Palette, Ratio, Sparkles, Volume2 } from "lucide-react";
import { seriesService } from "@faceless/db";
import { SeriesNotFoundError } from "@faceless/shared";
import { requireUser } from "../../../../lib/auth";
import { Button } from "../../../../components/ui/button";
import { SeriesActions } from "../../../../components/series-actions";
import { GenerateVideoButton } from "../../../../components/generate-video-button";
import { SeriesSchedule } from "../../../../components/series-schedule";

export default async function SeriesDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(`/series/${id}`);
  let series;
  try { series = await seriesService.get(user.id, id); }
  catch (error) { if (error instanceof SeriesNotFoundError) notFound(); throw error; }
  const details = [
    { label: "Niche", value: series.niche, icon: Sparkles },
    { label: "Language", value: series.language, icon: Languages },
    { label: "Duration", value: `${series.targetDuration} seconds`, icon: Clock3 },
    { label: "Aspect ratio", value: series.aspectRatio, icon: Ratio },
    { label: "Visual style", value: series.visualStyle, icon: Palette },
    { label: "Voice", value: series.voiceId.replaceAll("-", " "), icon: Volume2 },
    { label: "Music", value: series.musicMode, icon: Music2 },
    { label: "Videos", value: String(series.videoCount), icon: Film },
  ];
  return <>
    <header className="border-b border-[#20231c] pb-7"><Link href="/series" className="inline-flex items-center gap-2 text-xs font-semibold text-[#8d9386] hover:text-[#d7ff62]"><ArrowLeft size={14} />All series</Link><div className="mt-5 flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between"><div><div className="flex items-center gap-3"><span className={`rounded-full px-2.5 py-1 text-[9px] font-bold tracking-wider ${series.status === "PAUSED" ? "bg-amber-500/10 text-amber-300" : "bg-[#d7ff62]/10 text-[#d7ff62]"}`}>{series.status}</span><span className="text-[10px] text-[#676d62]">Updated {series.updatedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span></div><h1 className="display mt-4 text-4xl font-extrabold sm:text-5xl">{series.name}</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-[#8d9386]">{series.description}</p></div><div className="flex flex-wrap gap-3"><Button variant="secondary" asChild><Link href={`/series/${series.id}/edit`}><Edit3 size={15} />Edit settings</Link></Button><GenerateVideoButton seriesId={series.id} disabled={series.status === "PAUSED"} /></div></div></header>
    <div className="mt-7 grid gap-6 xl:grid-cols-[1fr_340px]">
      <section className="panel p-6 sm:p-8"><h2 className="display text-xl font-bold">Series configuration</h2><div className="mt-6 grid gap-px overflow-hidden rounded-xl border border-[#272a22] bg-[#272a22] sm:grid-cols-2">{details.map(({ label, value, icon: Icon }) => <div key={label} className="flex items-start gap-3 bg-[#11130f] p-4"><div className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#1c2018] text-[#aeb69b]"><Icon size={15} /></div><div><p className="text-[10px] uppercase tracking-wider text-[#62685e]">{label}</p><p className="mt-1 text-xs font-semibold capitalize text-[#d8dcd1]">{value}</p></div></div>)}</div></section>
      <aside className="space-y-6"><section className="panel p-6"><h2 className="display text-lg font-bold">Series controls</h2><p className="mt-2 text-xs leading-5 text-[#747a6e]">Pausing preserves every setting and prevents future scheduled generation.</p><div className="mt-5"><SeriesActions id={series.id} paused={series.status === "PAUSED"} /></div></section><SeriesSchedule id={series.id} enabled={series.automationEnabled ?? false} frequency={series.generationFrequency ?? "manual"} nextAt={series.nextGenerationAt} /><section className="rounded-2xl border border-[#d7ff62]/20 bg-[#d7ff62]/5 p-6"><p className="text-[10px] font-bold uppercase tracking-[.2em] text-[#d7ff62]">Phase 8 ready</p><p className="display mt-3 text-xl font-bold">Automatic generation</p><p className="mt-2 text-xs leading-5 text-[#89907f]">Daily or weekly schedule creates the next video through the existing generation pipeline.</p></section></aside>
    </div>
  </>;
}
