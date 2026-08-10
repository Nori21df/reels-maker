"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, LoaderCircle, Plus, RefreshCw, Trash2, Youtube } from "lucide-react";
import { Button } from "./ui/button";
import { useToast } from "./toast-provider";
import { readJson, readResponseBody, responseError, transportError, type ErrorPayload } from "../lib/client-request";

export type ConnectedAccount = { id: string; platform: string; externalAccountId: string; providerMetadata: { channelTitle?: string; channelId?: string } | null; updatedAt: string };
export type PublishJobView = { id: string; platform: string; status: string; externalPostId: string | null; publishedAt: string | null; updatedAt: string; errorCode: string | null; errorMessage: string | null };
const activeJobStatuses = new Set(["PENDING", "QUEUED", "RUNNING"]);

function statusTone(status: string) {
  if (status === "READY" || status === "PUBLISHED") return "bg-[#d7ff62]/10 text-[#d7ff62]";
  if (status === "FAILED" || status === "REAUTH_REQUIRED") return "bg-red-500/10 text-red-300";
  if (status === "PENDING" || status === "QUEUED" || status === "RUNNING") return "bg-sky-500/10 text-sky-300";
  return "bg-[#1c2018] text-[#747a6e]";
}

export function PublishControls({ videoId, canPublish, initialAccounts, initialJobs }: { videoId: string; canPublish: boolean; initialAccounts: ConnectedAccount[]; initialJobs: PublishJobView[] }) {
  const { push } = useToast();
  const [accounts, setAccounts] = useState(initialAccounts);
  const [jobs, setJobs] = useState(initialJobs);
  const [selected, setSelected] = useState(initialAccounts[0]?.id ?? "");
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [pendingJobId, setPendingJobId] = useState<string | null>(null);
  const effectiveSelected = accounts.some((account) => account.id === selected) ? selected : accounts[0]?.id ?? "";

  const refresh = useCallback(async (quiet = false) => {
    setRefreshing(true); setError("");
    try {
      const [accountResponse, jobResponse] = await Promise.all([
        fetch("/api/social/accounts"),
        fetch(`/api/videos/${videoId}/publish`),
      ]);
      const accountBody = await readJson<{ accounts: ConnectedAccount[] }>(accountResponse, { accounts: [] });
      const jobBody = await readJson<{ jobs: PublishJobView[] }>(jobResponse, { jobs: [] });
      if (!accountResponse.ok || !jobResponse.ok) { if (!quiet) { const message = "Could not refresh publishing state"; setError(message); push("error", message); } return; }
      setAccounts(accountBody.accounts);
      setJobs((current) => {
        if (!pendingJobId || jobBody.jobs.some((job) => job.id === pendingJobId)) return jobBody.jobs;
        const optimistic = current.find((job) => job.id === pendingJobId);
        return optimistic ? [optimistic, ...jobBody.jobs] : jobBody.jobs;
      });
      const pending = pendingJobId ? jobBody.jobs.find((job) => job.id === pendingJobId) : undefined;
      if (pending && !activeJobStatuses.has(pending.status)) setPendingJobId(null);
    } catch (refreshError) { if (!quiet) { const message = transportError(refreshError, "Publishing state could not be refreshed."); setError(message); push("error", message); } }
    finally { setRefreshing(false); }
  }, [pendingJobId, push, videoId]);

  const hasActiveJob = jobs.some((job) => activeJobStatuses.has(job.status));
  useEffect(() => {
    if (!pendingJobId && !hasActiveJob) return;
    const initial = window.setTimeout(() => void refresh(true), 250);
    const id = window.setInterval(() => void refresh(true), 2500);
    return () => { window.clearTimeout(initial); window.clearInterval(id); };
  }, [hasActiveJob, pendingJobId, refresh]);

  async function connect() {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/social/oauth/start");
      const body = await readJson<ErrorPayload & { authorizeUrl?: string }>(response, {});
      if (!response.ok) { const message = responseError(body, "Could not start the YouTube connection"); setError(message); push("error", message); return; }
      if (!body.authorizeUrl) { const message = "The connection could not build an authorization URL"; setError(message); push("error", message); return; }
      window.location.href = body.authorizeUrl;
    } catch (connectError) { const message = transportError(connectError, "The connection could not reach the server."); setError(message); push("error", message); }
    finally { setLoading(false); }
  }

  async function publish() {
    if (!effectiveSelected) return;
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/videos/${videoId}/publish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ socialAccountId: effectiveSelected }) });
      const body = await readJson<ErrorPayload & { jobId?: string }>(response, {});
      if (!response.ok) { const message = responseError(body, "Publish failed"); setError(message); push("error", message); return; }
      const account = accounts.find((item) => item.id === effectiveSelected);
      if (body.jobId) {
        const now = new Date().toISOString();
        setPendingJobId(body.jobId);
        setJobs((current) => current.some((job) => job.id === body.jobId) ? current : [{ id: body.jobId!, platform: account?.platform ?? "youtube", status: "QUEUED", externalPostId: null, publishedAt: null, updatedAt: now, errorCode: null, errorMessage: null }, ...current]);
      }
      push("success", "YouTube upload queued. Status will update automatically.");
    } catch (publishError) { const message = transportError(publishError, "Publish could not reach the server."); setError(message); push("error", message); }
    finally { setLoading(false); }
  }

  async function disconnect(id: string) {
    if (!window.confirm("Disconnect this YouTube channel? Connected videos keep their publish records.")) return;
    setError("");
    try {
      const response = await fetch(`/api/social/accounts/${id}`, { method: "DELETE" });
      const body = await readResponseBody(response);
      if (!response.ok) { const message = responseError(body, "Could not disconnect the channel"); setError(message); push("error", message); return; }
      push("success", "Channel disconnected");
      await refresh();
    } catch (disconnectError) { const message = transportError(disconnectError, "Disconnect could not reach the server."); setError(message); push("error", message); }
  }

  return (
    <div className="mt-5 space-y-4">
      {accounts.length === 0
        ? <Button size="sm" onClick={() => void connect()} disabled={loading}><Youtube size={14} />{loading ? <LoaderCircle size={13} className="animate-spin" /> : <Plus size={13} />}{loading ? "Starting…" : "Connect YouTube channel"}</Button>
        : <div className="space-y-3">
          {accounts.map((account) => (
            <div key={account.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#272a22] bg-[#11130f] p-4">
              <div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-lg bg-[#d7ff62]/10 text-[#d7ff62]"><Youtube size={16} /></div><div><p className="text-sm font-bold text-[#eef1e8]">{account.providerMetadata?.channelTitle ?? `YouTube channel ${account.externalAccountId}`}</p><p className="text-[10px] uppercase tracking-wider text-[#747a6e]">{account.platform} · {account.externalAccountId}</p></div></div>
              <Button type="button" size="sm" variant="danger" onClick={() => void disconnect(account.id)}><Trash2 size={13} />Disconnect</Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[10px] uppercase tracking-wider text-[#747a6e]">Publish to</label>
            <select value={effectiveSelected} onChange={(event) => setSelected(event.target.value)} className="h-9 rounded-lg border border-[#30342a] bg-[#11130f] px-2 text-sm text-[#eef1e8]">{accounts.map((account) => <option key={account.id} value={account.id}>{account.providerMetadata?.channelTitle ?? account.platform}</option>)}</select>
            {canPublish && <Button size="sm" onClick={() => void publish()} disabled={loading || Boolean(pendingJobId)} aria-busy={loading}><Youtube size={13} />{loading ? "Queueing…" : pendingJobId ? "Upload queued" : "Publish now"}</Button>}
            {!canPublish && <span className="text-[10px] text-[#747a6e]">Render the video to READY before publishing.</span>}
          </div>
        </div>}
      {jobs.length > 0 && <div className="space-y-2">
        <div className="flex items-center justify-between"><div><p className="text-[10px] uppercase tracking-wider text-[#747a6e]">Publish history</p>{(pendingJobId || hasActiveJob) && <p className="mt-1 text-[10px] text-sky-300">Auto-refreshing while YouTube processes the upload.</p>}</div><button type="button" onClick={() => void refresh()} disabled={refreshing} className="inline-flex items-center gap-1 text-[10px] text-[#8d9386] hover:text-[#d7ff62]"><RefreshCw size={11} className={refreshing ? "animate-spin" : ""} />Refresh</button></div>
        {jobs.map((job) => (
          <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#272a22] bg-[#11130f] px-4 py-3">
            <div className="flex items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-[9px] font-bold tracking-wider ${statusTone(job.status)}`}>{job.status.replaceAll("_", " ")}</span><span className="text-xs font-semibold text-[#eef1e8] capitalize">{job.platform}</span>{job.errorMessage && <span className="text-[10px] text-red-300">{job.errorCode}: {job.errorMessage}</span>}</div>
            <div className="flex items-center gap-3 text-[10px] text-[#676d62]">{job.externalPostId && <a href={`https://www.youtube.com/watch?v=${job.externalPostId}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#d7ff62] hover:underline">{job.externalPostId}<ExternalLink size={11} /></a>}{job.publishedAt && <span>{new Date(job.publishedAt).toLocaleString()}</span>}</div>
          </div>
        ))}
      </div>}
      {error && <p className="text-[10px] text-red-300">{error}</p>}
    </div>
  );
}
