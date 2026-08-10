export default function VideoDetailLoading() {
  return <div className="animate-pulse">
    <header className="border-b border-[#20231c] pb-7"><div className="h-3 w-24 rounded bg-[#1c2018]" /><div className="mt-5 flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between"><div><div className="flex items-center gap-3"><span className="h-5 w-24 rounded-full bg-[#1c2018]" /><span className="h-3 w-40 rounded bg-[#1c2018]" /></div><div className="mt-4 h-12 w-full max-w-lg rounded bg-[#1c2018]" /></div><div className="flex gap-2"><div className="h-9 w-24 rounded-lg bg-[#1c2018]" /><div className="h-9 w-32 rounded-lg bg-[#1c2018]" /></div></div></header>
    <div className="mt-7 grid gap-6 xl:grid-cols-[1fr_320px]"><div className="space-y-6">{[0, 1, 2].map((i) => <div key={i} className="panel h-48 p-6 sm:p-8" />)}</div><div className="space-y-6"><div className="panel h-72 p-6" /><div className="panel h-72 p-6" /></div></div>
  </div>;
}