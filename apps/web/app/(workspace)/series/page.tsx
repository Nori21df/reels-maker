import Link from "next/link";
import { ArrowUpRight, Layers3, Plus, Video } from "lucide-react";
import { seriesService } from "@faceless/db";
import { requireUser } from "../../../lib/auth";
import { Button } from "../../../components/ui/button";

export default async function SeriesPage() {
  const user = await requireUser("/series"); const series = await seriesService.list(user.id);
  return <>
    <header className="flex flex-col gap-5 border-b border-[#20231c] pb-7 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#d7ff62]">Content systems</p><h1 className="display mt-3 text-4xl font-extrabold sm:text-5xl">Series</h1><p className="mt-3 text-sm text-[#8d9386]">One creative brief, ready to produce again and again.</p></div><Button asChild size="lg"><Link href="/series/new"><Plus size={17} />New Series</Link></Button></header>
    {series.length ? <div className="mt-7 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{series.map((item) => <Link key={item.id} href={`/series/${item.id}`} className="panel group p-6 transition hover:-translate-y-0.5 hover:border-[#465037]"><div className="flex items-start justify-between"><div className="grid size-11 place-items-center rounded-xl bg-[#1c2018] text-[#d7ff62]"><Layers3 size={19} /></div><span className={`rounded-full px-2.5 py-1 text-[9px] font-bold tracking-wider ${item.status === "PAUSED" ? "bg-amber-500/10 text-amber-300" : "bg-[#d7ff62]/10 text-[#d7ff62]"}`}>{item.status}</span></div><h2 className="display mt-6 text-xl font-bold group-hover:text-[#d7ff62]">{item.name}</h2><p className="mt-2 line-clamp-2 min-h-10 text-xs leading-5 text-[#777d71]">{item.description}</p><div className="mt-6 flex items-center gap-3 border-t border-[#252820] pt-4 text-[10px] text-[#73796c]"><span>{item.targetDuration}s</span><span>·</span><span>{item.language}</span><span>·</span><span className="flex items-center gap-1"><Video size={12} />{item.videoCount}</span><ArrowUpRight size={14} className="ml-auto text-[#4f554b] group-hover:text-[#d7ff62]" /></div></Link>)}</div>
      : <section className="panel mt-7 px-6 py-20 text-center"><div className="mx-auto grid size-14 place-items-center rounded-2xl bg-[#1c2018] text-[#d7ff62]"><Layers3 size={24} /></div><h2 className="display mt-5 text-2xl font-bold">Your first format starts here.</h2><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-[#777d71]">Set the topic, pacing, visual world, and narrator once. The production pipeline will reuse it later.</p><Button asChild className="mt-6"><Link href="/series/new"><Plus size={16} />Create Series</Link></Button></section>}
  </>;
}

