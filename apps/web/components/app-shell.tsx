import Link from "next/link";
import { LogOut, Sparkles } from "lucide-react";
import { signOut } from "../auth";
import { AppNav } from "./app-nav";
import { ThemeToggle } from "./theme-toggle";

export function AppShell({ user, children }: { user: { name?: string | null; email?: string | null }; children: React.ReactNode }) {
  const initials = (user.name || user.email || "CW").split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  async function logout() { "use server"; await signOut({ redirectTo: "/login" }); }
  return (
    <main className="min-h-screen grid-bg">
      <div className="mx-auto grid min-h-screen max-w-[1600px] grid-cols-1 lg:grid-cols-[244px_1fr]">
        <aside className="border-b border-[#22241e] bg-[#090a08]/95 px-4 py-4 lg:flex lg:min-h-screen lg:flex-col lg:border-b-0 lg:border-r lg:px-5 lg:py-7">
          <div className="mb-4 flex items-center gap-2 px-2 lg:mb-10"><Link href="/dashboard" className="flex min-w-0 flex-1 items-center gap-3"><div className="grid size-9 place-items-center rounded-xl bg-[#d7ff62] text-[#10120d]"><Sparkles size={18} strokeWidth={2.5} /></div><span className="display text-xl font-extrabold">faceless</span><span className="rounded bg-[#272a22] px-1.5 py-0.5 text-[9px] font-bold tracking-widest text-[#adb3a3]">ALPHA</span></Link><ThemeToggle className="lg:hidden" /></div>
          <AppNav />
          <div className="mt-4 hidden rounded-2xl border border-[#292c24] bg-[#12140f] p-4 lg:mt-auto lg:block">
            <div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-full border border-[#363a31] bg-[#1c1f19] text-xs font-bold">{initials}</div><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{user.name || "Creator"}</p><p className="truncate text-[10px] text-[#73796d]">{user.email}</p></div></div>
            <ThemeToggle showLabel className="mt-4 w-full" />
            <form action={logout}><button className="mt-3 flex w-full items-center gap-2 border-t border-[#292d24] pt-4 text-xs text-[#858b7d] hover:text-white"><LogOut size={14} />Sign out</button></form>
          </div>
        </aside>
        <section className="min-w-0 px-5 py-6 sm:px-8 lg:px-12 lg:py-8">{children}</section>
      </div>
    </main>
  );
}
