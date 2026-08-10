import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, Film, Layers3, Sparkles } from "lucide-react";
import { db } from "@faceless/db";
import { requireUser } from "../../../lib/auth";
import { Button } from "../../../components/ui/button";
import { VideosLiveRefresh } from "../../../components/video-generation-controls";
import { OAuthOutcomeNotice } from "../../../components/oauth-outcome-notice";

const inProgress = new Set(["GENERATING", "GENERATING_TOPIC", "GENERATING_SCRIPT", "GENERATING_SCENES", "GENERATING_VISUALS", "GENERATING_VOICE", "GENERATING_SUBTITLES", "RENDER_QUEUED", "RENDERING", "PUBLISHING"]);

function statusStyle(status: string) {
  if (["SCRIPT_READY", "VISUALS_READY", "VOICE_READY", "SUBTITLES_READY", "READY", "PUBLISHED"].includes(status)) return "bg-[#d7ff62]/10 text-[#d7ff62]";
  if (status === "FAILED") return "bg-red-500/10 text-red-300";
  return "bg-sky-500/10 text-sky-300";
}

export default async function VideosPage({ searchParams }: { searchParams: Promise<{ oauth?: string; message?: string }> }) {
  const { oauth, message } = await searchParams;
  const user = await requireUser("/videos");
  const videos = await db.videoProject.findMany({
    where: { series: { userId: user.id } },
    include: {
      series: { select: { name: true, targetDuration: true } },
      assets: { where: { type: "scene-image", active: true, lineageKey: "scene:0:image" }, orderBy: [{ revision: "desc" }, { version: "desc" }], take: 1 },
    },
    orderBy: { updatedAt: "desc" },
  });
  return <>
    <OAuthOutcomeNotice outcome={oauth} message={message} />
    <VideosLiveRefresh active={videos.some((video) => inProgress.has(video.status))} />
    <header className="flex flex-col gap-5 border-b border-[#20231c] pb-7 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#d7ff62]">Production desk</p><h1 className="display mt-3 text-4xl font-extrabold sm:text-5xl">Videos</h1><p className="mt-3 text-sm text-[#8d9386]">Topics, scripts, and portrait visual sets across every series.</p></div><Button asChild size="lg"><Link href="/series"><Sparkles size={16} />Generate from Series</Link></Button></header>
    {videos.length ? <div className="mt-7 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{videos.map((video) => {
      const thumbnail = video.assets[0];
      const active = inProgress.has(video.status);
      return <Link key={video.id} href={`/videos/${video.id}`} className={`panel group overflow-hidden transition hover:-translate-y-0.5 hover:border-[#465037]${active ? " ring-1 ring-[#d7ff62]/40" : ""}`}>
        <div className="relative aspect-[16/9] overflow-hidden bg-[#1c2018]">{thumbnail ? <Image src={`/api/assets/${thumbnail.id}`} alt="" fill unoptimized sizes="(max-width: 768px) 100vw, 33vw" className="object-cover transition duration-500 group-hover:scale-[1.03]" /> : <div className="absolute inset-0 grid place-items-center text-[#596052]"><Film size={28} /></div>}<span className={`absolute right-4 top-4 rounded-full px-2.5 py-1 text-[9px] font-bold tracking-wider backdrop-blur ${statusStyle(video.status)}`}>{video.status.replaceAll("_", " ")}</span>{active && <span className="absolute left-4 top-4 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-[9px] font-bold tracking-wider text-[#d7ff62] backdrop-blur"><span className="pulse-dot size-1.5 rounded-full bg-[#d7ff62]" />Working</span>}</div>
        <div className="p-6"><h2 className="display line-clamp-2 text-xl font-bold group-hover:text-[#d7ff62]">{video.title}</h2><p className="mt-2 text-xs text-[#777d71]">{video.series.name}</p><div className="mt-6 flex items-center gap-3 border-t border-[#252820] pt-4 text-[10px] text-[#73796c]"><span>{video.series.targetDuration}s</span><span>·</span><span>{video.progress}%</span><span>·</span><span>Revision {video.revision}</span><ArrowUpRight size={14} className="ml-auto text-[#4f554b] group-hover:text-[#d7ff62]" /></div></div>
      </Link>;
    })}</div> : <section className="panel mt-7 px-6 py-20 text-center"><div className="mx-auto grid size-14 place-items-center rounded-2xl bg-[#1c2018] text-[#d7ff62]"><Film size={24} /></div><h2 className="display mt-5 text-2xl font-bold">No videos in production yet.</h2><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-[#777d71]">Open a Series and generate its first topic, narration, scene plan, and visual set.</p><Button asChild className="mt-6"><Link href="/series"><Layers3 size={16} />Choose a Series</Link></Button></section>}
  </>;
}
