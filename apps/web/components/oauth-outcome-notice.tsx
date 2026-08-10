export function OAuthOutcomeNotice({ outcome, message }: { outcome?: string; message?: string }) {
  if (outcome === "connected") return <div role="status" className="mb-5 rounded-xl border border-[#d7ff62]/25 bg-[#d7ff62]/5 px-4 py-3 text-xs font-semibold text-[#d7ff62]">YouTube channel connected and ready to publish.</div>;
  if (outcome === "error") return <div role="alert" className="mb-5 rounded-xl border border-red-500/25 bg-red-500/5 px-4 py-3 text-xs font-semibold text-red-300">{message || "The YouTube connection failed."}</div>;
  return null;
}
