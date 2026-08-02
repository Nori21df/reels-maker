"use client";

import { useActionState } from "react";
import { ArrowRight, LockKeyhole } from "lucide-react";
import { loginAction } from "./actions";

export function LoginForm({ callbackUrl }: { callbackUrl: string }) {
  const [state, action, pending] = useActionState(loginAction, {});
  return (
    <form action={action} className="mt-8 space-y-5">
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      <label className="field-label">Name<input className="field-input" name="name" placeholder="Creator name" minLength={2} required autoComplete="name" /></label>
      <label className="field-label">Email<input className="field-input" name="email" type="email" placeholder="creator@example.com" required autoComplete="email" /></label>
      <label className="field-label">Development password<input className="field-input" name="password" type="password" placeholder="••••••••" required autoComplete="current-password" /></label>
      {state.error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">{state.error}</p>}
      <button disabled={pending} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#d7ff62] text-sm font-bold text-[#11130d] disabled:opacity-60">
        <LockKeyhole size={16} />{pending ? "Signing in…" : "Enter workspace"}<ArrowRight size={16} />
      </button>
    </form>
  );
}

