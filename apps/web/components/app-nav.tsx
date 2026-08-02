"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, ChartNoAxesCombined, CircleGauge, Film, Layers3, Settings2 } from "lucide-react";
import { cn } from "../lib/utils";

const navigation = [
  { href: "/dashboard", label: "Overview", icon: CircleGauge, enabled: true },
  { href: "/series", label: "Series", icon: Layers3, enabled: true },
  { href: "/videos", label: "Videos", icon: Film, enabled: false },
  { href: "/calendar", label: "Calendar", icon: CalendarDays, enabled: false },
  { href: "/analytics", label: "Analytics", icon: ChartNoAxesCombined, enabled: false },
  { href: "/settings", label: "Settings", icon: Settings2, enabled: false },
];

export function AppNav() {
  const pathname = usePathname();
  return <nav className="flex gap-1 overflow-x-auto lg:block lg:space-y-1">{navigation.map(({ href, label, icon: Icon, enabled }) => {
    const active = pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));
    return enabled ? <Link key={href} href={href} className={cn("flex shrink-0 items-center gap-3 rounded-xl px-3 py-3 text-sm transition", active ? "bg-[#1a1c16] text-white" : "text-[#858b7d] hover:bg-[#131510] hover:text-white")}><Icon size={18} />{label}{active && <span className="ml-auto size-1.5 rounded-full bg-[#d7ff62]" />}</Link>
      : <span key={href} aria-disabled="true" className="flex shrink-0 cursor-not-allowed items-center gap-3 rounded-xl px-3 py-3 text-sm text-[#4e5349]"><Icon size={18} />{label}<span className="ml-auto hidden text-[8px] font-bold uppercase tracking-wider lg:inline">Soon</span></span>;
  })}</nav>;
}

