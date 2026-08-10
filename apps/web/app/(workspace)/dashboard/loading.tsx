export default function DashboardLoading() {
  return <div className="animate-pulse">
    <header className="border-b border-[#20231c] pb-7"><div className="h-3 w-28 rounded bg-[#1c2018]" /><div className="mt-4 h-10 w-72 max-w-full rounded bg-[#1c2018]" /><div className="mt-4 h-4 w-96 max-w-full rounded bg-[#1c2018]" /></header>
    <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="panel h-32" />)}</div>
    <div className="mt-6 grid gap-6 xl:grid-cols-[1.35fr_.65fr]"><div className="panel h-96" /><div className="panel h-96" /></div>
  </div>;
}