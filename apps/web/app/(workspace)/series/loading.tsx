export default function SeriesLoading() {
  return <div className="animate-pulse">
    <header className="flex flex-col gap-5 border-b border-[#20231c] pb-7 sm:flex-row sm:items-end sm:justify-between"><div><div className="h-3 w-28 rounded bg-[#1c2018]" /><div className="mt-4 h-10 w-52 rounded bg-[#1c2018]" /><div className="mt-4 h-4 w-80 max-w-full rounded bg-[#1c2018]" /></div><div className="h-12 w-36 rounded-xl bg-[#1c2018]" /></header>
    <div className="mt-7 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="panel h-56" />)}</div>
  </div>;
}