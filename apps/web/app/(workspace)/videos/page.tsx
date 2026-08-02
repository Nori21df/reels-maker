import Link from "next/link";
import { ArrowUpRight, Film, Layers3, Sparkles } from "lucide-react";
import { db } from "@faceless/db";
import { requireUser } from "../../../lib/auth";
import { Button } from "../../../components/ui/button";

function statusStyle(status: string) {
  if (status === "SCRIPT_READY") return "bg-[#d7ff62]/10 text-[#d7ff62]";
  if (status === "FAILED") return "bg-red-500/10 text-red-300";
  return "bg-sky-500/10 text-sky-300";
}

export default async function VideosPage() {
  const user = await requireUser("/videos");
  const videos = await db.videoProject.findMany({ where: { series: { userId: user.id } }, include: { series: { select: { name: true } }, _count: { select: { scenes: true } } }, orderBy: { updatedAt: "desc" } });
  return <>
    <header className="flex flex-col gap-5 border-b border-[#20231c] pb-7 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#d7ff62]">Production desk</p><h1 className="display mt-3 text-4xl font-extrabold sm:text-5xl">Videos</h1><p className="mt-3 text-sm text-[#8d9386]">Topics, scripts, and scene plans across every series.</p></div><Button asChild size="lg"><Link href="/series"><Sparkles size={16} />Generate from Series</Link></Button></header>
    {videos.length ? <div className="mt-7 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{videos.map((video) => <Link key={video.id} href={`/videos/${video.id}`} className="panel group p-6 transition hover:-translate-y-0.5 hover:border-[#465037]"><div className="flex items-start justify-between"><div className="grid size-11 place-items-center rounded-xl bg-[#1c2018] text-[#d7ff62]"><Film size={19} /></div><span className={`rounded-full px-2.5 py-1 text-[9px] font-bold tracking-wider ${statusStyle(video.status)}`}>{video.status.replaceAll("_", " ")}</span></div><h2 className="display mt-6 line-clamp-2 text-xl font-bold group-hover:text-[#d7ff62]">{video.title}</h2><p className="mt-2 text-xs text-[#777d71]">{video.series.name}</p><div className="mt-6 flex items-center gap-3 border-t border-[#252820] pt-4 text-[10px] text-[#73796c]"><span>{video.progress}%</span><span>·</span><span>Revision {video.revision}</span><span>·</span><span>{video._count.scenes} scene records</span><ArrowUpRight size={14} className="ml-auto text-[#4f554b] group-hover:text-[#d7ff62]" /></div></Link>)}</div>
      : <section className="panel mt-7 px-6 py-20 text-center"><div className="mx-auto grid size-14 place-items-center rounded-2xl bg-[#1c2018] text-[#d7ff62]"><Film size={24} /></div><h2 className="display mt-5 text-2xl font-bold">No scripts in production yet.</h2><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-[#777d71]">Open a Series and generate its first topic, narration, and scene plan.</p><Button asChild className="mt-6"><Link href="/series"><Layers3 size={16} />Choose a Series</Link></Button></section>}
  </>;
}
