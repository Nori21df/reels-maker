export default function VideosLoading() {
  return <div className="animate-pulse">
    <header className="flex flex-col gap-5 border-b border-[#20231c] pb-7 sm:flex-row sm:items-end sm:justify-between"><div><div className="h-3 w-28 rounded bg-[#1c2018]" /><div className="mt-4 h-10 w-44 rounded bg-[#1c2018]" /><div className="mt-4 h-4 w-96 max-w-full rounded bg-[#1c2018]" /></div><div className="h-12 w-44 rounded-xl bg-[#1c2018]" /></header>
    <div className="mt-7 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="panel overflow-hidden"><div className="aspect-[16/9] bg-[#1c2018]" /><div className="p-6 space-y-3"><div className="h-5 w-4/5 rounded bg-[#1c2018]" /><div className="h-3 w-2/5 rounded bg-[#1c2018]" /><div className="h-3 w-full rounded bg-[#1c2018]" /></div></div>)}</div>
  </div>;
}