import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { SeriesForm } from "../../../../components/series-form";

export default function NewSeriesPage() {
  return <><header className="border-b border-[#20231c] pb-7"><Link href="/series" className="inline-flex items-center gap-2 text-xs font-semibold text-[#8d9386] hover:text-[#d7ff62]"><ArrowLeft size={14} />All series</Link><p className="mt-5 text-[11px] font-bold uppercase tracking-[.22em] text-[#d7ff62]">New content system</p><h1 className="display mt-3 text-4xl font-extrabold sm:text-5xl">Create a Series</h1><p className="mt-3 max-w-xl text-sm text-[#8d9386]">Define the creative defaults your future videos will inherit.</p></header><div className="mt-7"><SeriesForm /></div></>;
}

