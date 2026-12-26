import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Download, Loader2, Pencil, Plus, Scissors, Sparkles, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, can } from "../api";
import { useApp } from "../App";
import { Empty, ErrorNote, Field, fmtDateTime, Modal, Page, Status } from "../ui";
import { SERMON_STATUS, uploadVideo, type Capabilities } from "./Sermons";

interface Seg { start: number; end: number; text: string }
interface Clip { id: string; start_seconds: string; end_seconds: string; hook: string; caption: string; reason: string | null; score: number | null; style: "blur" | "crop"; suggested_by: string; status: string; video_file_id: string | null; thumb_id: string | null; error: string | null; post_id: string | null }
interface Sermon {
  id: string; location_id: string | null; title: string; preacher: string | null; preached_on: string | null; full_sermon_url: string | null;
  status: string; error: string | null; duration_seconds: string | null; transcript: Seg[] | null; transcript_source: string | null;
  clips: Clip[]; jobs: { kind: string; status: string; last_error: string | null }[]; video_url: string | null; source_url: string | null;
  transcript_parts: { done: number; total: number } | null;
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function SermonDetailPage() {
  const { id } = useParams();
  const { me } = useApp();
  const qc = useQueryClient();
  const nav = useNavigate();
  const player = useRef<HTMLVideoElement>(null);
  const [editing, setEditing] = useState<Partial<Clip> | null>(null);
  const [scheduled, setScheduled] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["sermon", id],
    queryFn: () => api<Sermon>(`/api/sermons/${id}`),
    refetchInterval: (query) => {
      const s = query.state.data;
      return s && (s.jobs.some((j) => j.status !== "failed") || s.clips.some((c) => c.status === "rendering") || ["queued", "fetching", "transcribing", "suggesting"].includes(s.status)) ? 4000 : false;
    },
  });
  const s = q.data;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["sermon", id] }); qc.invalidateQueries({ queryKey: ["sermons"] }); };
  const approve = useMutation({ mutationFn: (cid: string) => api<{ scheduled_for: string }>(`/api/clips/${cid}/approve`, { body: {} }), onSuccess: (r) => { setScheduled(r.scheduled_for); refresh(); } });
  const reject = useMutation({ mutationFn: (cid: string) => api(`/api/clips/${cid}/reject`, { body: {} }), onSuccess: refresh });
  const resuggest = useMutation({ mutationFn: () => api(`/api/sermons/${id}/suggest`, { body: {} }), onSuccess: refresh });
  const caps = useQuery({ queryKey: ["sermon-caps"], queryFn: () => api<Capabilities>("/api/sermons/capabilities") });
  const transcribe = useMutation({ mutationFn: () => api(`/api/sermons/${id}/transcribe`, { body: {} }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api(`/api/sermons/${id}`, { method: "DELETE" }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["sermons"] }); nav("/sermons"); } });
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const video = useMutation({
    mutationFn: async (file: File) => api(`/api/sermons/${id}/video`, { body: { file_id: await uploadVideo(file, setVideoProgress) } }),
    onSuccess: refresh, onSettled: () => setVideoProgress(null),
  });
  const captions = useMutation({ mutationFn: async (file: File) => api(`/api/sermons/${id}/captions`, { body: { captions: await file.text() } }), onSuccess: refresh });

  if (!s) return <div className="text-muted">Loading…</div>;
  const canEdit = can(me, "edit_content", s.location_id);
  const canApprove = can(me, "approve", s.location_id);
  const working = ["queued", "fetching", "transcribing", "suggesting"].includes(s.status);
  const seek = (t: number) => { if (player.current) { player.current.currentTime = t; player.current.play().catch(() => {}); } };
  const now = () => player.current?.currentTime ?? 0;
  const visible = s.clips.filter((c) => c.status !== "rejected");

  return (
    <Page title={s.title} subtitle={<span><Link to="/sermons" className="text-plum-500 font-bold inline-flex items-center gap-1"><ArrowLeft size={14} />Sermon clips</Link> · {[s.preacher, s.preached_on && new Date(s.preached_on).toLocaleDateString("en-GB")].filter(Boolean).join(" · ")}</span>}
      actions={canEdit && <>
        {s.transcript?.length ? <button className="btn-outline" onClick={() => resuggest.mutate()} disabled={working}><Sparkles size={16} />Find more moments</button> : null}
        <button className="btn-outline" onClick={() => setEditing({ start_seconds: String(Math.floor(now())), end_seconds: String(Math.floor(now()) + 45), hook: "", caption: "", style: "blur" })}><Plus size={16} />Add a clip by hand</button>
        <button className="btn-danger" onClick={() => confirm("Delete this sermon, its video and clips that were not posted?") && remove.mutate()}><Trash2 size={16} /></button>
      </>}>
      {working && <div className="rounded-xl bg-plum-100 px-4 py-3 text-sm flex items-center gap-2"><Loader2 size={16} className="animate-spin" /><span>{SERMON_STATUS[s.status]}{s.status === "transcribing" && s.transcript_parts ? ` (part ${s.transcript_parts.done} of ${s.transcript_parts.total} done)` : ""}… {s.jobs.some((j) => j.status === "queued" && j.last_error?.startsWith("Waiting for")) ? "waiting for the speech service's usage limit. It carries on by itself, which can take a few hours on a free account." : "this can take a few minutes."} You can leave this page.</span></div>}
      {s.status === "failed" && <ErrorNote error={new Error(s.error ?? "Something went wrong")} />}
      {scheduled && <div className="rounded-xl bg-leaf-soft text-leaf px-4 py-3 text-sm font-bold">Approved. Scheduled for {fmtDateTime(scheduled)} (one clip a day). See it under Posts.</div>}
      <ErrorNote error={approve.error ?? reject.error ?? captions.error ?? transcribe.error ?? resuggest.error} />
      {(s.status === "needs_transcript" || (s.status === "failed" && s.video_url && !s.transcript?.length)) && canEdit && (
        <div className="card bg-gold-soft flex flex-wrap items-center gap-4">
          <div className="flex-1 min-w-0 sm:min-w-64">
            {caps.data?.transcription
              ? <><b>Let AFM Connect listen to this sermon.</b><div className="text-sm">It writes the transcript, picks the strongest moments and cuts the clips by itself. This can take several minutes. You can leave the page.</div></>
              : <><b>Automatic transcripts are switched off.</b><div className="text-sm">An administrator needs to add a speech-to-text key (TRANSCRIBE_API_KEY) to the server's settings. Until then, upload a captions file, or play the video below and add clips by hand.</div></>}
          </div>
          {caps.data?.transcription && <button className="btn-primary" onClick={() => transcribe.mutate()} disabled={transcribe.isPending}><Sparkles size={16} />{transcribe.isPending ? "Starting…" : "Find moments automatically"}</button>}
          <label className={`${caps.data?.transcription ? "btn-outline" : "btn-primary"} cursor-pointer`}>{captions.isPending ? "Reading…" : "Upload captions file"}<input type="file" accept=".srt,.vtt" className="hidden" onChange={(e) => e.target.files?.[0] && captions.mutate(e.target.files[0])} /></label>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_1.35fr] gap-4 items-start">
        <div className="card flex flex-col gap-3 xl:sticky xl:top-4">
          {s.video_url ? <video ref={player} src={s.video_url} controls preload="metadata" className="w-full rounded-xl bg-ink aspect-video" />
            : ["queued", "fetching"].includes(s.status) && s.source_url ? <Empty>The video is downloading…</Empty>
            : (
              <div className="rounded-xl bg-plum-50 p-4 text-sm flex flex-col gap-2">
                <b>No video yet.</b>
                <span>Upload the sermon video. From YouTube: <a className="underline font-bold text-plum-500" href="https://studio.youtube.com" target="_blank" rel="noreferrer">YouTube Studio</a> → Content → ⋮ next to the sermon → Download.</span>
                {canEdit && <label className="btn-primary cursor-pointer self-start">{video.isPending ? "Uploading…" : "Upload the video"}<input type="file" accept="video/*" className="hidden" disabled={video.isPending} onChange={(e) => e.target.files?.[0] && video.mutate(e.target.files[0])} /></label>}
                {videoProgress !== null && <div><div className="h-3 rounded-full bg-white overflow-hidden"><div className="h-full bg-leaf transition-all" style={{ width: `${Math.round(videoProgress * 100)}%` }} /></div><div className="text-xs text-muted mt-1">Uploading… {Math.round(videoProgress * 100)}%. Keep this page open.</div></div>}
                <ErrorNote error={video.error} />
              </div>
            )}
          {s.full_sermon_url && <a href={s.full_sermon_url} target="_blank" rel="noreferrer" className="text-sm text-plum-500 font-bold">Full sermon link: {s.full_sermon_url}</a>}
          <div className="label mt-1">Transcript {s.transcript_source && `(${s.transcript_source === "ai" ? "automatic" : "from captions"})`}</div>
          <div className="max-h-[420px] overflow-y-auto pr-1 text-sm">
            {s.transcript?.length ? s.transcript.map((g, i) => {
              const inClip = visible.some((c) => g.start < Number(c.end_seconds) && g.end > Number(c.start_seconds));
              return (
                <button key={i} onClick={() => seek(g.start)} className={`w-full text-left flex gap-2 py-1 px-2 rounded-lg hover:bg-plum-50 ${inClip ? "bg-gold-soft/60" : ""}`}>
                  <span className="font-mono text-xs text-plum-500 w-12 shrink-0 pt-0.5">{clock(g.start)}</span><span>{g.text}</span>
                </button>
              );
            }) : <Empty>No transcript yet.</Empty>}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <h2 className="text-xl font-bold text-plum flex items-center gap-2"><Scissors size={20} />Clips {visible.length > 0 && <span className="chip">{visible.length}</span>}</h2>
          {visible.length === 0 && !working && <div className="card"><Empty>No clips yet.</Empty></div>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visible.map((c) => (
              <div key={c.id} className="card p-3 flex flex-col gap-2">
                <div className="rounded-xl bg-ink aspect-[9/16] overflow-hidden flex items-center justify-center">
                  {c.status === "rendering" ? <div className="text-plum-100 text-sm flex flex-col items-center gap-2"><Loader2 className="animate-spin" />Cutting the clip…</div>
                    : c.video_file_id ? <video src={`/files/${c.video_file_id}.mp4`} poster={c.thumb_id ? `/media/${c.thumb_id}` : undefined} controls preload="none" className="w-full h-full object-contain" />
                    : <div className="text-rose text-sm p-4 text-center">{c.error ?? "Not rendered"}</div>}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <button className="text-xs font-mono text-plum-500 font-bold" onClick={() => seek(Number(c.start_seconds))}>{clock(Number(c.start_seconds))}–{clock(Number(c.end_seconds))} · {Math.round(Number(c.end_seconds) - Number(c.start_seconds))}s</button>
                  <Status value={c.status === "rendered" ? "suggested" : c.status} />
                </div>
                <div className="font-serif font-bold text-plum leading-tight">{c.hook}</div>
                <div className="text-sm text-muted line-clamp-3">{c.caption}</div>
                {c.reason && <div className="text-xs text-muted italic flex gap-1"><Sparkles size={12} className="shrink-0 mt-0.5" />{c.reason}{c.score !== null && ` (${c.score})`}</div>}
                <div className="flex flex-wrap gap-2 mt-auto">
                  {c.status === "rendered" && canApprove && <button className="btn-green px-3 py-1" onClick={() => approve.mutate(c.id)} disabled={approve.isPending}><Check size={14} />Approve</button>}
                  {!["approved", "posted"].includes(c.status) && canEdit && <button className="btn-outline px-3 py-1" onClick={() => setEditing(c)}><Pencil size={14} />Edit</button>}
                  {c.status === "rendered" && canApprove && <button className="btn-danger px-3 py-1" onClick={() => reject.mutate(c.id)}><X size={14} /></button>}
                  {c.video_file_id && <a className="btn-outline px-3 py-1" href={`/files/${c.video_file_id}.mp4`} download><Download size={14} /></a>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {editing && <ClipEditor sermonId={s.id} clip={editing} now={now} duration={Number(s.duration_seconds ?? 0)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
    </Page>
  );
}

function ClipEditor({ sermonId, clip, now, duration, onClose, onSaved }: { sermonId: string; clip: Partial<Clip>; now: () => number; duration: number; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ start: Number(clip.start_seconds ?? 0), end: Number(clip.end_seconds ?? 45), hook: clip.hook ?? "", caption: clip.caption ?? "", style: clip.style ?? "blur" });
  const save = useMutation({
    mutationFn: () => api(clip.id ? `/api/clips/${clip.id}` : `/api/sermons/${sermonId}/clips`, {
      method: clip.id ? "PUT" : "POST",
      body: { start_seconds: f.start, end_seconds: f.end, hook: f.hook, caption: f.caption, style: f.style },
    }),
    onSuccess: onSaved,
  });
  const len = Math.round(f.end - f.start);
  return (
    <Modal title={clip.id ? "Edit clip" : "Add a clip"} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <p className="text-sm text-muted">Play the sermon on the page, then use the buttons to take the start and end from the player.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start (seconds)"><div className="flex gap-1"><input className="input" type="number" step="0.5" min={0} value={f.start} onChange={(e) => setF({ ...f, start: Number(e.target.value) })} />
            <button type="button" className="btn-outline px-2" onClick={() => setF({ ...f, start: Math.floor(now()) })}>Now</button></div></Field>
          <Field label="End (seconds)"><div className="flex gap-1"><input className="input" type="number" step="0.5" min={0} max={duration || undefined} value={f.end} onChange={(e) => setF({ ...f, end: Number(e.target.value) })} />
            <button type="button" className="btn-outline px-2" onClick={() => setF({ ...f, end: Math.ceil(now()) })}>Now</button></div></Field>
        </div>
        <div className={`text-sm ${len < 15 || len > 90 ? "text-rose" : "text-muted"}`}>{clock(f.start)} to {clock(f.end)}: {len} seconds (30–60 works best)</div>
        <Field label="Title on the clip" hint="3–9 words, faithful to what was said"><input className="input font-bold" value={f.hook} maxLength={90} onChange={(e) => setF({ ...f, hook: e.target.value })} required /></Field>
        <Field label="Caption for social media"><textarea className="input" rows={3} value={f.caption} onChange={(e) => setF({ ...f, caption: e.target.value })} /></Field>
        <Field label="Picture"><select className="input" value={f.style} onChange={(e) => setF({ ...f, style: e.target.value as "blur" | "crop" })}>
          <option value="blur">Whole picture with blurred background (wide shots)</option><option value="crop">Fill the screen, crop the sides (close-ups)</option></select></Field>
        <ErrorNote error={save.error} />
        <button className="btn-primary" disabled={save.isPending}>{clip.id ? "Save and re-cut" : "Cut this clip"}</button>
      </form>
    </Modal>
  );
}
