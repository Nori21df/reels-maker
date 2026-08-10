import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, Captions, Check, Clock3, Download, FileText, Film, ImageIcon, Lightbulb, ListVideo, LoaderCircle, Mic2, Youtube } from "lucide-react";
import { db } from "@faceless/db";
import { createConfiguredStorage, ensureDefaultMusicLibrary } from "@faceless/pipeline";
import { requireUser } from "../../../../lib/auth";
import { GenerateVisualsButton, MusicControls, RenderVideoButton, SceneEditor, SceneRegenerateButton, SceneVisualControls, SubtitleGenerationButton, VideoLiveRefresh, VideoRegenerateActions, VoiceGenerationButton } from "../../../../components/video-generation-controls";
import { PublishControls, type ConnectedAccount } from "../../../../components/publish-controls";

const generating = new Set(["GENERATING", "GENERATING_TOPIC", "GENERATING_SCRIPT", "GENERATING_SCENES", "GENERATING_VISUALS", "GENERATING_VOICE", "GENERATING_SUBTITLES", "RENDER_QUEUED", "RENDERING", "PUBLISHING"]);

function StatusPill({ status }: { status: string }) {
  const color = status === "FAILED" ? "bg-red-500/10 text-red-300" : ["SCRIPT_READY", "VISUALS_READY", "VOICE_READY", "SUBTITLES_READY", "READY"].includes(status) ? "bg-[#d7ff62]/10 text-[#d7ff62]" : "bg-sky-500/10 text-sky-300";
  return <span className={`rounded-full px-2.5 py-1 text-[9px] font-bold tracking-wider ${color}`}>{status.replaceAll("_", " ")}</span>;
}

export default async function VideoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(`/videos/${id}`);
  const video = await db.videoProject.findFirst({ where: { id, series: { userId: user.id } }, include: { series: true, events: { orderBy: { createdAt: "desc" }, take: 30 } } });
  if (!video) notFound();
  await ensureDefaultMusicLibrary(user.id, createConfiguredStorage());
  const [topic, scenes, assets, voiceTrack, subtitleTrack, finalAsset, renderJob] = await Promise.all([
    db.topicHistory.findUnique({ where: { videoProjectId_revision: { videoProjectId: video.id, revision: video.revision } } }),
    db.scene.findMany({ where: { videoProjectId: video.id, revision: video.revision }, orderBy: { sceneIndex: "asc" } }),
    db.asset.findMany({ where: { videoProjectId: video.id, revision: video.revision, type: "scene-image", active: true }, orderBy: { version: "desc" } }),
    db.voiceTrack.findUnique({ where: { videoProjectId_revision: { videoProjectId: video.id, revision: video.revision } }, include: { asset: true } }),
    db.subtitleTrack.findFirst({ where: { videoProjectId: video.id, revision: video.revision, active: true }, include: { asset: true, cues: { orderBy: { cueIndex: "asc" } } } }),
    video.finalAssetId ? db.asset.findFirst({ where: { id: video.finalAssetId, active: true } }) : null,
    db.renderJob.findFirst({ where: { videoProjectId: video.id, renderManifest: { revision: video.revision }, status: { in: ["QUEUED", "RUNNING"] } } }),
  ]);
  const musicTracks = await db.musicTrack.findMany({ where: { userId: user.id, active: true }, select: { id: true, title: true, artist: true, genre: true, mood: true, durationMs: true }, orderBy: { title: "asc" } });
  const [socialAccounts, publishJobs] = await Promise.all([
    db.socialAccount.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } }),
    db.publishJob.findMany({ where: { videoProjectId: video.id }, orderBy: { updatedAt: "desc" }, take: 10 }),
  ]);
  const isActive = generating.has(video.status);
  const assetByScene = new Map(assets.map((asset) => [asset.sceneId, asset]));
  const visualsReady = scenes.length > 0 && scenes.every((scene) => assetByScene.has(scene.id));
  const canRequestVisuals = Boolean(video.script) && scenes.length > 0 && !visualsReady && !["GENERATING_TOPIC", "GENERATING_SCRIPT", "GENERATING_SCENES"].includes(video.status);
  const pipelineStages = [["Topic", "#topic", Boolean(topic)], ["Script", "#script", Boolean(video.script)], ["Scenes", "#scenes", scenes.length > 0], ["Visuals", "#scenes", visualsReady], ["Voice", "#voice", Boolean(voiceTrack)], ["Subtitles", "#subtitles", Boolean(subtitleTrack)], ["Render", "#render", Boolean(finalAsset)], ["Published", "#publish", video.status === "PUBLISHED"]] as const;
  const nextStageIndex = pipelineStages.findIndex(([, , done]) => !done);

  return <>
    <VideoLiveRefresh videoId={video.id} active={isActive} />
    <header className="border-b border-[#20231c] pb-7">
      <Link href="/videos" className="inline-flex items-center gap-2 text-xs font-semibold text-[#8d9386] hover:text-[#d7ff62]"><ArrowLeft size={14} />All videos</Link>
      <div className="mt-5 flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-3"><StatusPill status={video.status} /><span className="text-[10px] text-[#676d62]">{video.series.name} · revision {video.revision}</span></div><h1 className="display mt-4 text-3xl font-extrabold sm:text-5xl">{video.title}</h1><p className="mt-3 text-sm text-[#8d9386]">Stage {video.currentStage ?? "DRAFT"} · {video.progress}% complete</p></div>
        <div className="flex flex-wrap gap-2"><VideoRegenerateActions videoId={video.id} disabled={isActive} />{canRequestVisuals && <GenerateVisualsButton videoId={video.id} disabled={isActive} label={video.status === "GENERATING_VISUALS" ? "Retry missing visuals" : "Generate visuals"} />}</div>
      </div>
    </header>

    {video.errorMessage && <section className="mt-6 flex gap-3 rounded-2xl border border-red-500/20 bg-red-500/5 p-5 text-red-200"><AlertTriangle className="mt-0.5 shrink-0" size={18} /><div><p className="text-xs font-bold">{video.errorCode ?? "GENERATION FAILED"}</p><p className="mt-1 text-xs leading-5 opacity-80">{video.errorMessage}</p></div></section>}

    <div className="mt-7 grid gap-6 xl:grid-cols-[1fr_320px]">
      <main className="space-y-6">
        <section id="topic" className="panel scroll-mt-24 p-6 sm:p-8">
          <div className="flex items-center justify-between"><div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-lg bg-[#1c2018] text-[#d7ff62]"><Lightbulb size={16} /></div><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#747a6e]">Topic</p><h2 className="display text-xl font-bold">{topic?.title ?? (isActive ? "Generating…" : "Not generated")}</h2></div></div>{topic && <Check size={17} className="text-[#d7ff62]" />}</div>
          {topic && <div className="mt-5 grid gap-4"><div><p className="text-[10px] font-bold uppercase tracking-wider text-[#62685e]">Angle</p><p className="mt-2 text-sm leading-6 text-[#d8dcd1]">{topic.angle}</p></div><div><p className="text-[10px] font-bold uppercase tracking-wider text-[#62685e]">Summary</p><p className="mt-2 text-sm leading-6 text-[#8d9386]">{topic.summary}</p></div></div>}
        </section>

        <section id="script" className="panel scroll-mt-24 p-6 sm:p-8">
          <div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-lg bg-[#1c2018] text-[#d7ff62]"><FileText size={16} /></div><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#747a6e]">Narration</p><h2 className="display text-xl font-bold">Script</h2></div></div>
          {video.hook ? <div className="mt-6"><div className="rounded-xl border border-[#d7ff62]/20 bg-[#d7ff62]/5 p-4"><p className="text-[10px] font-bold uppercase tracking-wider text-[#d7ff62]">Hook</p><p className="mt-2 text-sm font-semibold leading-6">{video.hook}</p></div><p className="mt-5 whitespace-pre-wrap text-sm leading-7 text-[#adb3a5]">{video.script}</p><div className="mt-5 flex items-center gap-2 text-[11px] text-[#747a6e]"><Clock3 size={14} />Estimated {video.duration}s</div></div> : <p className="mt-5 flex items-center gap-2 text-sm text-[#747a6e]">{isActive && <LoaderCircle size={15} className="animate-spin" />}Waiting for script generation.</p>}
        </section>

        <section id="scenes" className="panel scroll-mt-24 p-6 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-lg bg-[#1c2018] text-[#d7ff62]"><ListVideo size={16} /></div><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#747a6e]">Shot list</p><h2 className="display text-xl font-bold">Scenes & visuals</h2></div></div>{canRequestVisuals && <GenerateVisualsButton videoId={video.id} disabled={isActive} label={video.status === "GENERATING_VISUALS" ? "Retry missing visuals" : "Generate visuals"} />}</div>
          {video.visualStylePrefix && <div className="mt-5 rounded-xl border border-[#272a22] bg-[#11130f] p-4"><p className="text-[10px] font-bold uppercase tracking-wider text-[#62685e]">Shared visual direction</p><p className="mt-2 text-xs leading-5 text-[#8d9386]">{video.visualStylePrefix}</p></div>}
          {scenes.length ? <div className="mt-6 space-y-4">{scenes.map((scene) => {
            const asset = assetByScene.get(scene.id);
            return <article key={scene.id} className="overflow-hidden rounded-xl border border-[#272a22] bg-[#11130f]"><div className="grid lg:grid-cols-[240px_1fr]">
              <div className="relative aspect-[9/16] min-h-72 overflow-hidden bg-[#1c2018]">{asset ? <Image src={`/api/assets/${asset.id}`} alt={`Generated visual for scene ${scene.sceneIndex + 1}`} fill unoptimized sizes="(max-width: 1024px) 100vw, 240px" className="object-cover" /> : <div className="absolute inset-0 grid place-items-center text-center text-[#62685e]"><div><ImageIcon size={26} className="mx-auto" /><p className="mt-2 text-[10px] font-bold uppercase tracking-wider">Visual pending</p></div></div>}{asset && <span className="absolute left-3 top-3 rounded-full bg-black/65 px-2 py-1 text-[9px] font-bold text-white backdrop-blur">v{asset.version} · {asset.source}</span>}</div>
              <div className="p-5"><div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#d7ff62]">Scene {scene.sceneIndex + 1} · {Math.round(scene.durationMs / 1000)}s</p><p className="mt-3 text-sm leading-6 text-[#d8dcd1]">{scene.narrationOverride?.trim() || scene.narration}</p></div><SceneRegenerateButton videoId={video.id} sceneIndex={scene.sceneIndex} /></div><div className="mt-4 border-t border-[#252820] pt-4"><p className="text-[10px] font-bold uppercase tracking-wider text-[#62685e]">Visual prompt</p><p className="mt-2 text-xs leading-5 text-[#8d9386]">{scene.visualPrompt}</p></div><SceneEditor videoId={video.id} scene={scene} /><div className="mt-5"><SceneVisualControls videoId={video.id} sceneIndex={scene.sceneIndex} hasAsset={Boolean(asset)} /></div></div>
            </div></article>;
          })}</div> : <p className="mt-5 flex items-center gap-2 text-sm text-[#747a6e]">{isActive && <LoaderCircle size={15} className="animate-spin" />}Waiting for scene decomposition.</p>}
        </section>

        <section id="voice" className="panel scroll-mt-24 p-6 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-lg bg-[#1c2018] text-[#d7ff62]"><Mic2 size={16} /></div><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#747a6e]">Voice track</p><h2 className="display text-xl font-bold">Narration audio</h2></div></div>{voiceTrack ? <VoiceGenerationButton videoId={video.id} regenerate /> : visualsReady && video.status !== "GENERATING_VOICE" ? <VoiceGenerationButton videoId={video.id} /> : null}</div>
          {voiceTrack ? <div className="mt-6 rounded-xl border border-[#272a22] bg-[#11130f] p-5"><audio controls preload="metadata" src={`/api/assets/${voiceTrack.asset.id}`} className="w-full" /><div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[10px] uppercase tracking-wider text-[#747a6e]"><span>v{voiceTrack.version}</span><span>{Math.round(voiceTrack.durationMs / 1_000)}s</span><span>48 kHz mono</span><span>{voiceTrack.provider}</span><span>{voiceTrack.voiceId}</span></div><p className="mt-4 text-[10px] leading-5 text-[#676d62]">This narration uses a synthetic AI-generated voice, not a human recording.</p></div> : video.status === "GENERATING_VOICE" ? <p className="mt-5 flex items-center gap-2 text-sm text-[#747a6e]"><LoaderCircle size={15} className="animate-spin" />Generating and normalizing the full narration…</p> : <p className="mt-5 text-sm leading-6 text-[#747a6e]">{visualsReady ? `Ready to synthesize the full script with ${video.series.voiceId}.` : "Complete all scene visuals before generating narration."}</p>}
        </section>

        <section id="music" className="panel scroll-mt-24 p-6 sm:p-8"><div className="flex items-center gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#747a6e]">Background music</p><h2 className="display text-xl font-bold">Music library</h2></div></div><MusicControls videoId={video.id} currentTrackId={video.musicTrackId} tracks={musicTracks} /></section>

        <section id="subtitles" className="panel scroll-mt-24 p-6 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-lg bg-[#1c2018] text-[#d7ff62]"><Captions size={16} /></div><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#747a6e]">Word timing</p><h2 className="display text-xl font-bold">Subtitles</h2></div></div>{subtitleTrack ? <div className="flex flex-wrap gap-2"><a href={`/api/assets/${subtitleTrack.asset.id}`} download={`${video.id}-subtitles.ass`} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-[#30342a] bg-[#171914] px-3 text-xs font-semibold text-[#eef1e8] transition hover:bg-[#1d2018]"><Download size={13} />Download ASS</a><SubtitleGenerationButton videoId={video.id} regenerate /></div> : voiceTrack && video.status !== "GENERATING_SUBTITLES" ? <SubtitleGenerationButton videoId={video.id} /> : null}</div>
          {subtitleTrack ? <div className="mt-6"><div className="flex flex-wrap gap-x-5 gap-y-2 rounded-xl border border-[#272a22] bg-[#11130f] p-4 text-[10px] uppercase tracking-wider text-[#747a6e]"><span>v{subtitleTrack.version}</span><span>{subtitleTrack.cues.length} cues</span><span>{subtitleTrack.format.toUpperCase()}</span><span>{subtitleTrack.preset}</span><span>{subtitleTrack.provider}</span></div><div className="mt-4 max-h-96 space-y-2 overflow-y-auto pr-1">{subtitleTrack.cues.map((cue) => <div key={cue.id} className="grid gap-2 rounded-lg border border-[#252820] bg-[#11130f] px-4 py-3 sm:grid-cols-[92px_1fr] sm:items-center"><span className="font-mono text-[10px] text-[#d7ff62]">{(cue.startMs / 1_000).toFixed(2)}–{(cue.endMs / 1_000).toFixed(2)}</span><p className="text-sm font-bold leading-5 text-[#eef1e8]">{cue.text}</p></div>)}</div><p className="mt-4 text-[10px] leading-5 text-[#676d62]">Clean Pop uses no more than 4 words or 24 characters, wider safe margins, and a crisp active-word highlight. Subtitles remain a separate render layer.</p></div> : video.status === "GENERATING_SUBTITLES" ? <p className="mt-5 flex items-center gap-2 text-sm text-[#747a6e]"><LoaderCircle size={15} className="animate-spin" />Aligning narration words and building ASS subtitles…</p> : <p className="mt-5 text-sm leading-6 text-[#747a6e]">{voiceTrack ? "Narration is ready for word-level alignment." : "Generate narration audio before subtitles."}</p>}
        </section>

        <section id="render" className="panel scroll-mt-24 p-6 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-lg bg-[#1c2018] text-[#d7ff62]"><Film size={16} /></div><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#747a6e]">Final output</p><h2 className="display text-xl font-bold">Rendered video</h2></div></div>{subtitleTrack && !["RENDER_QUEUED", "RENDERING"].includes(video.status) ? <RenderVideoButton videoId={video.id} force={Boolean(finalAsset)} label={finalAsset ? "Re-render video" : "Render video"} /> : null}</div>
          {finalAsset ? <div className="mt-6"><video controls preload="metadata" playsInline src={`/api/assets/${finalAsset.id}`} className="mx-auto max-h-[720px] w-full rounded-xl bg-black object-contain" /><div className="mt-4 flex flex-wrap items-center justify-between gap-3"><div className="text-[10px] uppercase tracking-wider text-[#747a6e]"><span>1080 × 1920</span><span className="mx-2">·</span><span>H.264 / AAC</span><span className="mx-2">·</span><span>{(Number(finalAsset.sizeBytes) / 1_048_576).toFixed(1)} MB</span></div><a href={`/api/assets/${finalAsset.id}?download=1`} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-[#d7ff62] px-4 text-xs font-bold text-[#11130d] transition hover:bg-[#c7ef54]"><Download size={14} />Download MP4</a></div></div> : ["RENDER_QUEUED", "RENDERING"].includes(video.status) ? <div className="mt-6 rounded-xl border border-[#272a22] bg-[#11130f] p-5"><p className="flex items-center gap-2 text-sm font-semibold"><LoaderCircle size={15} className="animate-spin text-[#d7ff62]" />Rendering scenes and composing the final MP4…</p><div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[#1c2018]"><div className="h-full rounded-full bg-[#d7ff62] transition-all" style={{ width: `${renderJob?.progress ?? video.progress}%` }} /></div><p className="mt-3 text-[10px] text-[#676d62]">{renderJob?.progress ?? video.progress}% · scene cache, motion, transitions, narration, subtitles, and ffprobe validation</p></div> : <p className="mt-5 text-sm leading-6 text-[#747a6e]">{subtitleTrack ? "Ready to render a complete vertical video." : "Generate timed subtitles before rendering."}</p>}
        </section>

        {finalAsset && <section id="publish" className="panel scroll-mt-24 p-6 sm:p-8">
          <div className="flex items-center gap-3"><div className="grid size-9 place-items-center rounded-lg bg-[#1c2018] text-[#d7ff62]"><Youtube size={16} /></div><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#747a6e]">YouTube</p><h2 className="display text-xl font-bold">Publishing</h2></div></div>
          <PublishControls videoId={video.id} canPublish={video.status === "READY"} initialAccounts={socialAccounts.map((account) => ({ id: account.id, platform: account.platform, externalAccountId: account.externalAccountId, providerMetadata: account.providerMetadata as ConnectedAccount["providerMetadata"], updatedAt: account.updatedAt.toISOString() }))} initialJobs={publishJobs.map((job) => ({ id: job.id, platform: job.platform, status: job.status, externalPostId: job.externalPostId, publishedAt: job.publishedAt?.toISOString() ?? null, updatedAt: job.updatedAt.toISOString(), errorCode: job.errorCode, errorMessage: job.errorMessage }))} />
        </section>}
      </main>

      <aside className="space-y-6">
        <section className="panel p-6"><h2 className="display text-lg font-bold">Pipeline</h2><div className="mt-5 space-y-4">{pipelineStages.map(([label, href, done], index) => { const next = index === nextStageIndex && !done; return <a key={String(label)} href={href} className="group flex items-center gap-3"><div className={`grid size-6 place-items-center rounded-full ${done ? "bg-[#d7ff62] text-[#11130d]" : next ? "bg-[#d7ff62]/10 text-[#d7ff62] ring-1 ring-[#d7ff62]/50" : "bg-[#1c2018] text-[#747a6e] group-hover:bg-[#1d2018]"}`}>{done ? <Check size={13} /> : next && isActive ? <LoaderCircle size={13} className="animate-spin" /> : <span className="size-1.5 rounded-full bg-current" />}</div><span className={`text-xs font-semibold transition ${done ? "text-[#d8dcd1]" : next ? "text-[#d7ff62]" : "text-[#747a6e] group-hover:text-[#8d9386]"}`}>{label}</span>{next && <span className="rounded-full bg-[#d7ff62]/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-[#d7ff62]">Next</span>}</a>; })}</div><div className="mt-6 h-1.5 overflow-hidden rounded-full bg-[#1c2018]"><div className="h-full rounded-full bg-[#d7ff62] transition-all" style={{ width: `${video.progress}%` }} /></div><p className="mt-3 text-[10px] leading-5 text-[#676d62]">Click a stage to jump to its section.</p></section>
        <section className="panel p-6"><h2 className="display text-lg font-bold">Activity</h2><div className="mt-5 space-y-4">{video.events.map((event) => <div key={event.id} className="border-l border-[#30342a] pl-3"><p className="text-[10px] font-bold uppercase tracking-wider text-[#aeb69b]">{event.eventType.replaceAll(".", " ")}</p><p className="mt-1 text-[10px] text-[#676d62]">{event.message ?? event.stage} · {event.createdAt.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}</p></div>)}</div></section>
      </aside>
    </div>
  </>;
}
