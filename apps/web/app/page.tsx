import { Activity, ArrowUpRight, Boxes, CalendarDays, ChartNoAxesCombined, CircleGauge, Clock3, Database, Film, Layers3, Plus, Radio, Settings2, Sparkles, Waypoints } from "lucide-react";

const nav = [
  [CircleGauge, "Overview", true], [Layers3, "Series", false], [Film, "Videos", false],
  [CalendarDays, "Calendar", false], [ChartNoAxesCombined, "Analytics", false], [Settings2, "Settings", false],
] as const;
const stages = ["Topic", "Script", "Scenes", "Visuals", "Voice", "Subtitles", "Render", "Ready"];
const services = [
  { name: "PostgreSQL", detail: "Durable state", icon: Database, state: "Configured" },
  { name: "Redis + BullMQ", detail: "4 queues · 4 DLQs", icon: Waypoints, state: "Configured" },
  { name: "Object storage", detail: "Local adapter", icon: Boxes, state: "Ready" },
  { name: "Realtime events", detail: "Postgres → SSE", icon: Radio, state: "Ready" },
];

export default function Home() {
  return (
    <main className="min-h-screen grid-bg">
      <div className="mx-auto grid min-h-screen max-w-[1600px] grid-cols-1 lg:grid-cols-[244px_1fr]">
        <aside className="hidden border-r border-[#22241e] bg-[#090a08]/95 px-5 py-7 lg:flex lg:flex-col">
          <div className="mb-10 flex items-center gap-3 px-2">
            <div className="grid size-9 place-items-center rounded-xl bg-[#d7ff62] text-[#10120d]"><Sparkles size={18} strokeWidth={2.5} /></div>
            <span className="display text-xl font-extrabold">faceless</span><span className="rounded bg-[#272a22] px-1.5 py-0.5 text-[9px] font-bold tracking-widest text-[#adb3a3]">ALPHA</span>
          </div>
          <nav className="space-y-1">
            {nav.map(([Icon, label, active]) => <a key={label} href="#" className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm transition ${active ? "bg-[#1a1c16] text-white" : "text-[#858b7d] hover:bg-[#131510] hover:text-white"}`}><Icon size={18} />{label}{active && <span className="ml-auto size-1.5 rounded-full bg-[#d7ff62]" />}</a>)}
          </nav>
          <div className="mt-auto rounded-2xl border border-[#292c24] bg-[#12140f] p-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold"><span className="pulse-dot size-2 rounded-full bg-[#d7ff62]" />Phase 0 foundation</div>
            <p className="text-xs leading-5 text-[#7f8578]">Core boundaries are in place. Series creation unlocks in Phase 1.</p>
            <div className="mt-4 h-1 overflow-hidden rounded-full bg-[#292d22]"><div className="h-full w-[16%] rounded-full bg-[#d7ff62]" /></div>
          </div>
        </aside>

        <section className="relative overflow-hidden px-5 py-5 sm:px-8 lg:px-12 lg:py-8">
          <header className="flex items-center justify-between border-b border-[#20231c] pb-5">
            <div className="flex items-center gap-3 lg:hidden"><div className="grid size-9 place-items-center rounded-xl bg-[#d7ff62] text-black"><Sparkles size={18} /></div><span className="display text-xl font-bold">faceless</span></div>
            <div className="hidden items-center gap-2 text-xs text-[#858b7d] lg:flex"><Activity size={14} className="text-[#d7ff62]" />System workspace <span className="text-[#3b3e36]">/</span> Overview</div>
            <div className="flex items-center gap-3"><div className="hidden text-right sm:block"><div className="text-xs font-semibold">Creator workspace</div><div className="text-[11px] text-[#73796d]">Mock mode enabled</div></div><div className="grid size-9 place-items-center rounded-full border border-[#363a31] bg-[#1c1f19] text-xs font-bold">CW</div></div>
          </header>

          <div className="pb-16 pt-10">
            <div className="mb-12 grid gap-7 xl:grid-cols-[1fr_auto] xl:items-end">
              <div><div className="mb-4 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.22em] text-[#d7ff62]"><span className="h-px w-8 bg-[#d7ff62]" />Your automated studio</div><h1 className="display max-w-3xl text-4xl font-extrabold leading-[1.03] sm:text-6xl">From idea to feed,<br /><span className="text-[#7c8176]">on repeat.</span></h1><p className="mt-5 max-w-xl text-sm leading-6 text-[#979d90]">Build reusable content systems that generate, render, and publish short-form video—without losing control of the details.</p></div>
              <button disabled className="flex h-12 items-center justify-center gap-2 rounded-xl bg-[#d7ff62] px-5 text-sm font-bold text-[#11130d] opacity-80 shadow-[0_12px_40px_rgba(215,255,98,.12)]"><Plus size={17} />Create your first series</button>
            </div>

            <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[['Series','0','Ready for Phase 1'],['Videos','0','No jobs started'],['Ready','0','Awaiting renders'],['Monthly usage','$0.00','Budget protected']].map(([label,value,detail], index) => <article key={label} className="group rounded-2xl border border-[#252820] bg-[#10120e]/90 p-5 transition hover:border-[#3a3f30]"><div className="flex items-start justify-between"><span className="text-xs font-medium text-[#878d80]">{label}</span><ArrowUpRight size={15} className="text-[#454a3e] transition group-hover:text-[#d7ff62]" /></div><div className="display mt-7 text-3xl font-bold">{value}</div><div className="mt-2 flex items-center gap-2 text-[11px] text-[#646a5f]"><span className={`size-1.5 rounded-full ${index === 3 ? 'bg-[#d7ff62]' : 'bg-[#444a3d]'}`} />{detail}</div></article>)}
            </div>

            <div className="grid gap-6 xl:grid-cols-[1.35fr_.65fr]">
              <article className="rounded-2xl border border-[#252820] bg-[#10120e]/95 p-6 sm:p-7">
                <div className="mb-8 flex items-start justify-between"><div><h2 className="display text-lg font-bold">The production line</h2><p className="mt-1 text-xs text-[#767c70]">Every stage is durable, retryable, and revision-aware.</p></div><span className="rounded-full border border-[#30342a] px-2.5 py-1 text-[10px] font-semibold text-[#899080]">IDLE</span></div>
                <div className="relative grid grid-cols-4 gap-y-8 sm:grid-cols-8">
                  <div className="absolute left-[5%] right-[5%] top-3 hidden h-px bg-[#2a2e25] sm:block" />
                  {stages.map((stage, index) => <div key={stage} className="relative z-10 flex flex-col items-center gap-3"><div className={`grid size-6 place-items-center rounded-full border text-[9px] font-bold ${index === 0 ? 'border-[#d7ff62] bg-[#1c2114] text-[#d7ff62]' : 'border-[#363a31] bg-[#151713] text-[#6d7367]'}`}>{index + 1}</div><span className="text-[10px] font-medium text-[#7b8174]">{stage}</span></div>)}
                </div>
                <div className="mt-8 flex items-center gap-3 rounded-xl border border-[#252920] bg-[#0b0d0a] p-4"><div className="grid size-9 place-items-center rounded-lg bg-[#1c2018] text-[#d7ff62]"><Clock3 size={17} /></div><div><div className="text-xs font-semibold">Waiting for a Series</div><div className="mt-0.5 text-[11px] text-[#6f7569]">Generation starts only after explicit project configuration.</div></div></div>
              </article>

              <article className="rounded-2xl border border-[#252820] bg-[#10120e]/95 p-6 sm:p-7">
                <div className="mb-6"><h2 className="display text-lg font-bold">Infrastructure</h2><p className="mt-1 text-xs text-[#767c70]">Phase 0 service boundaries</p></div>
                <div className="space-y-1">{services.map(({name,detail,icon:Icon,state}) => <div key={name} className="flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-[#151811]"><div className="grid size-9 place-items-center rounded-lg border border-[#2b2f26] bg-[#171a14] text-[#a4aa9b]"><Icon size={16} /></div><div className="min-w-0 flex-1"><div className="text-xs font-semibold">{name}</div><div className="mt-0.5 text-[10px] text-[#696f64]">{detail}</div></div><span className="text-[9px] font-bold uppercase tracking-wider text-[#9fab7b]">{state}</span></div>)}</div>
                <a href="/api/health" className="mt-5 flex items-center justify-between border-t border-[#24271f] pt-5 text-xs font-semibold text-[#8e9487] hover:text-[#d7ff62]">Open live health check <ArrowUpRight size={14} /></a>
              </article>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
