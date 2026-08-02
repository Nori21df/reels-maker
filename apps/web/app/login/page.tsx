import { Sparkles } from "lucide-react";
import { redirect } from "next/navigation";
import { auth } from "../../auth";
import { LoginForm } from "./login-form";
import { ThemeToggle } from "../../components/theme-toggle";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string }> }) {
  const session = await auth();
  if (session?.user?.id) redirect("/dashboard");
  const { callbackUrl = "/dashboard" } = await searchParams;
  return (
    <main className="grid min-h-screen place-items-center px-5 py-12 grid-bg">
      <ThemeToggle className="fixed right-5 top-5" />
      <section className="w-full max-w-md rounded-[28px] border border-[#292c24] bg-[#0d0f0b]/95 p-7 shadow-2xl sm:p-10">
        <div className="flex items-center gap-3"><div className="grid size-10 place-items-center rounded-xl bg-[#d7ff62] text-[#10120d]"><Sparkles size={19} /></div><span className="display text-2xl font-extrabold">faceless</span></div>
        <p className="mt-10 text-[11px] font-bold uppercase tracking-[.22em] text-[#d7ff62]">Creator access</p>
        <h1 className="display mt-3 text-4xl font-extrabold leading-tight">Your studio is<br />ready when you are.</h1>
        <p className="mt-4 text-sm leading-6 text-[#8e9487]">Use the local development identity configured in your environment. Production credentials are disabled by design.</p>
        <LoginForm callbackUrl={callbackUrl.startsWith("/") ? callbackUrl : "/dashboard"} />
      </section>
    </main>
  );
}
