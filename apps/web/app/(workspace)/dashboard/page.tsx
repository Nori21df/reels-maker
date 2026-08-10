import Link from "next/link";
import { ArrowUpRight, CheckCircle2, CircleAlert, Film, Layers3, Plus, Sparkles } from "lucide-react";
import { seriesService } from "@faceless/db";
import { requireUser } from "../../../lib/auth";
import { Button } from "../../../components/ui/button";

export default async function DashboardPage() {
  const user = await requireUser("/dashboard");
  const [counts, series] = await Promise.all([seriesService.dashboardCounts(user.id), seriesService.list(user.id)]);
  const stats = [
    { label: "Series", value: counts.series, detail: counts.series ? "Reusable content systems" : "Create your first system", icon: Layers3, href: "/series" },
    { label: "Videos", value: counts.videos, detail: "Generated across all series", icon: Film, href: "/videos" },
    { label: "Ready", value: counts.ready, detail: "Approved for publishing", icon: CheckCircle2, href: "/videos" },
    { label: "Failed", value: counts.failed, detail: counts.failed ? "Needs attention" : "Everything looks clean", icon: CircleAlert, href: "/videos" },
  ];
  return <>
    <header className="flex flex-col gap-6 border-b border-[#20231c] pb-7 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#d7ff62]">Creator overview</p><h1 className="display mt-3 text-4xl font-extrabold sm:text-5xl">Good to see you, {user.name?.split(" ")[0] || "Creator"}.</h1><p className="mt-3 max-w-xl text-sm text-[#8d9386]">Turn each Series into a structured script and cohesive portrait visual set.</p></div>
      <Button asChild size="lg"><Link href="/series/new"><Plus size={17} />Create Series</Link></Button>
    </header>

    <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{stats.map(({ label, value, detail, icon: Icon, href }) => <Link key={label} href={href} className="panel group p-5 transition hover:border-[#3b4032]"><div className="flex items-start justify-between"><span className="text-xs text-[#8a9083]">{label}</span><Icon size={16} className="text-[#596052] group-hover:text-[#d7ff62]" /></div><p className="display mt-7 text-4xl font-bold">{value}</p><p className="mt-2 text-[11px] text-[#666c61]">{detail}</p></Link>)}</div>

    <div className="mt-6 grid gap-6 xl:grid-cols-[1.35fr_.65fr]">
      <section className="panel p-6 sm:p-7"><div className="flex items-center justify-between"><div><h2 className="display text-xl font-bold">Your Series</h2><p className="mt-1 text-xs text-[#747a6e]">Recently updated content systems</p></div>{series.length > 0 && <Link href="/series" className="flex items-center gap-1 text-xs font-semibold text-[#a8af9e] hover:text-[#d7ff62]">View all <ArrowUpRight size={14} /></Link>}</div>
        {series.length ? <div className="mt-6 divide-y divide-[#24271f]">{series.slice(0, 4).map((item) => <Link key={item.id} href={`/series/${item.id}`} className="group flex items-center gap-4 py-4 first:pt-0 last:pb-0"><div className="grid size-11 place-items-center rounded-xl bg-[#1c2018] text-[#d7ff62]"><Layers3 size={18} /></div><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold group-hover:text-[#d7ff62]">{item.name}</p><p className="mt-1 truncate text-[11px] text-[#6d7368]">{item.niche} · {item.targetDuration}s · {item.language}</p></div><span className={`rounded-full px-2.5 py-1 text-[9px] font-bold tracking-wider ${item.status === "PAUSED" ? "bg-amber-500/10 text-amber-300" : "bg-[#d7ff62]/10 text-[#d7ff62]"}`}>{item.status}</span></Link>)}</div>
        : <div className="mt-6 rounded-2xl border border-dashed border-[#30342a] bg-[#0c0e0b] px-6 py-12 text-center"><Sparkles size={24} className="mx-auto text-[#d7ff62]" /><h3 className="mt-4 text-sm font-semibold">Start with one clear idea</h3><p className="mx-auto mt-2 max-w-sm text-xs leading-5 text-[#71776b]">A Series stores the creative settings that every future video will reuse.</p><Button asChild size="sm" className="mt-5"><Link href="/series/new"><Plus size={14} />Create your first Series</Link></Button></div>}
      </section>
      <aside className="panel p-6 sm:p-7"><p className="text-[10px] font-bold uppercase tracking-[.2em] text-[#8a927e]">Phase 3</p><h2 className="display mt-3 text-2xl font-bold">From shot list to visual world.</h2><p className="mt-3 text-sm leading-6 text-[#858b7e]">Generate a consistent 9:16 image set, replace individual scenes, and preserve every asset version.</p><div className="mt-7 space-y-3">{["Cohesive style prefix", "Portrait WebP assets", "Per-scene regeneration", "Validated replacement uploads"].map((item) => <div key={item} className="flex items-center gap-3 text-xs text-[#adb3a5]"><CheckCircle2 size={15} className="text-[#d7ff62]" />{item}</div>)}</div></aside>
    </div>
  </>;
}
