import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Film, Link2, Plus, Sparkles, Upload } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { locName, useApp, useEditableLocations } from "../App";
import { Empty, ErrorNote, Field, fmtDate, Modal, Page, Status } from "../ui";

export interface Capabilities { ai: boolean; ai_model: string; transcription: boolean; storage: string }
interface SermonRow { id: string; location_id: string | null; title: string; preacher: string | null; preached_on: string | null; status: string; error: string | null; clip_count: number; to_review: number; thumb_id: string | null }

export const SERMON_STATUS: Record<string, string> = {
  queued: "Waiting", fetching: "Downloading video", transcribing: "Writing transcript", needs_transcript: "Needs captions",
  suggesting: "Finding moments", ready: "Ready", failed: "Problem",
};

export default function SermonsPage() {
  const { lookups, location } = useApp();
  const [adding, setAdding] = useState(false);
  const caps = useQuery({ queryKey: ["sermon-caps"], queryFn: () => api<Capabilities>("/api/sermons/capabilities") });
  const list = useQuery({
    queryKey: ["sermons", location],
    queryFn: () => api<SermonRow[]>(`/api/sermons${location ? `?location=${location}` : ""}`),
    refetchInterval: (q) => (q.state.data?.some((s) => !["ready", "failed", "needs_transcript"].includes(s.status)) ? 4000 : false),
  });

  return (
    <Page title="Sermon clips" subtitle="Upload a sermon. AFM Connect finds the strongest moments, cuts vertical clips with captions, and posts them after a pastor approves, each pointing to the full sermon."
      actions={<button className="btn-primary" onClick={() => setAdding(true)}><Plus size={16} />New sermon</button>}>
      {caps.data && (
        <div className="flex flex-wrap gap-2 text-sm">
          <span className={`chip px-3 py-1 ${caps.data.ai ? "bg-leaf-soft text-leaf" : ""}`}><Sparkles size={12} />{caps.data.ai ? "AI picks the moments" : "Moments picked by keywords (add an Anthropic key for AI)"}</span>
          <span className={`chip px-3 py-1 ${caps.data.transcription ? "bg-leaf-soft text-leaf" : ""}`}>{caps.data.transcription ? "Automatic transcript" : "Transcript from YouTube captions file"}</span>
        </div>
      )}
      {list.data?.length === 0 && <div className="card"><Empty>No sermons yet. Click “New sermon” and upload last Sunday's message.</Empty></div>}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {list.data?.map((s) => (
          <Link key={s.id} to={`/sermons/${s.id}`} className="card flex gap-4 hover:ring-2 hover:ring-gold">
            <div className="w-24 h-40 rounded-xl bg-plum flex items-center justify-center shrink-0 overflow-hidden">
              {s.thumb_id ? <img src={`/media/${s.thumb_id}`} alt="" className="w-full h-full object-cover" /> : <Film className="text-gold" />}
            </div>
            <div className="min-w-0 flex flex-col gap-1">
              <div className="font-serif font-bold text-lg text-plum leading-tight">{s.title}</div>
              <div className="text-sm text-muted">{[s.preacher, fmtDate(s.preached_on)].filter((x) => x && x !== "–").join(" · ")}</div>
              <div className="text-xs text-muted">{locName(lookups, s.location_id)}</div>
              <div className="flex flex-wrap gap-1 mt-1">
                <span className={`chip ${s.status === "ready" ? "bg-leaf-soft text-leaf" : s.status === "failed" ? "bg-rose-soft text-rose" : "bg-gold-soft text-gold-dark"}`}>{SERMON_STATUS[s.status] ?? s.status}</span>
                {s.clip_count > 0 && <span className="chip">{s.clip_count} clips</span>}
                {s.to_review > 0 && <span className="chip bg-plum-500 text-white">{s.to_review} to review</span>}
              </div>
              {s.error && <div className="text-xs text-rose line-clamp-2">{s.error}</div>}
            </div>
          </Link>
        ))}
      </div>
      {adding && <NewSermon onClose={() => setAdding(false)} transcription={!!caps.data?.transcription} />}
    </Page>
  );
}

/** Uploads a sermon video and returns its file id. */
export async function uploadVideo(file: File, onProgress: (p: number) => void): Promise<string> {
  const up = await api<{ file_id: string; upload_url: string; headers: Record<string, string> }>("/api/uploads", { body: { filename: file.name, content_type: file.type || "video/mp4" } });
  onProgress(0);
  await uploadWithProgress(up.upload_url, file, up.headers, onProgress);
  await api(`/api/files/${up.file_id}/complete`, { body: {} });
  return up.file_id;
}

/** "YouTube" etc. when a link is a video's web page rather than a downloadable file. */
export function pageSite(url: string): string | null {
  try {
    const h = new URL(url).hostname.replace(/^(www|m)\./, "");
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(h)) return "YouTube";
    if (/(^|\.)(facebook\.com|fb\.watch)$/.test(h)) return "Facebook";
    if (/(^|\.)vimeo\.com$/.test(h)) return "Vimeo";
    if (h === "drive.google.com") return "Google Drive";
  } catch { /* not a full address yet */ }
  return null;
}

function uploadWithProgress(url: string, file: File, headers: Record<string, string>, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(`Upload failed (${x.status}): ${x.responseText.slice(0, 200)}`)));
    x.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    x.send(file);
  });
}

function NewSermon({ onClose, transcription }: { onClose: () => void; transcription: boolean }) {
  const { location } = useApp();
  const locs = useEditableLocations();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState({ title: "", preacher: "", preached_on: new Date().toISOString().slice(0, 10), full_sermon_url: "", location_id: locs.find((l) => l.id === location)?.id ?? locs[0]?.id ?? null, source: "upload", source_url: "" });
  const [file, setFile] = useState<File | null>(null);
  const [captions, setCaptions] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));

  const create = useMutation({
    mutationFn: async () => {
      let file_id: string | undefined;
      if (f.source === "upload") {
        if (!file) throw new Error("Choose the sermon video file");
        file_id = await uploadVideo(file, setProgress);
      } else if (pageSite(f.source_url)) {
        throw new Error(`That is a ${pageSite(f.source_url)} page, not a video file. Upload the video file instead.`);
      }
      return api<{ id: string }>("/api/sermons", {
        body: {
          location_id: f.location_id, title: f.title, preacher: f.preacher || null, preached_on: f.preached_on || null,
          full_sermon_url: f.full_sermon_url || null, file_id, source_url: f.source === "link" ? f.source_url : null,
          captions: captions ? await captions.text() : null,
        },
      });
    },
    onSuccess: (s) => { qc.invalidateQueries({ queryKey: ["sermons"] }); nav(`/sermons/${s.id}`); },
    onError: () => setProgress(null),
  });

  return (
    <Modal title="New sermon" onClose={onClose} wide>
      <form className="grid grid-cols-1 md:grid-cols-2 gap-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div className="md:col-span-2"><Field label="Sermon title"><input className="input text-base font-bold" value={f.title} onChange={(e) => set("title", e.target.value)} required placeholder="e.g. Faith that endures" /></Field></div>
        <Field label="Preacher"><input className="input" value={f.preacher} onChange={(e) => set("preacher", e.target.value)} /></Field>
        <Field label="Date preached"><input className="input" type="date" value={f.preached_on} onChange={(e) => set("preached_on", e.target.value)} /></Field>
        <Field label="For"><select className="input" value={f.location_id ?? ""} onChange={(e) => set("location_id", e.target.value || null)}>{locs.map((l) => <option key={l.id ?? "n"} value={l.id ?? ""}>{l.name}</option>)}</select></Field>
        <Field label="Full sermon link (YouTube)" hint="Every clip points viewers here."><input className="input" type="url" value={f.full_sermon_url} onChange={(e) => set("full_sermon_url", e.target.value)} placeholder="https://www.youtube.com/watch?v=…" /></Field>
        <div className="md:col-span-2">
          <span className="label">Sermon video</span>
          <div className="flex gap-2 mb-2">
            <button type="button" onClick={() => set("source", "upload")} className={`chip px-3 py-1.5 text-sm ${f.source === "upload" ? "bg-plum-500 text-white" : ""}`}><Upload size={12} />Upload the file</button>
            <button type="button" onClick={() => set("source", "link")} className={`chip px-3 py-1.5 text-sm ${f.source === "link" ? "bg-plum-500 text-white" : ""}`}><Link2 size={12} />Direct download link</button>
          </div>
          {f.source === "upload"
            ? <input type="file" accept="video/*" className="input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            : <input className="input" type="url" value={f.source_url} onChange={(e) => set("source_url", e.target.value)} placeholder="https://… (a link that downloads the .mp4 file)" />}
          {f.source === "link" && pageSite(f.source_url) && (
            <div className="mt-2 rounded-xl bg-gold-soft text-gold-dark text-sm p-3">
              <b>That is a {pageSite(f.source_url)} page, not a video file</b>, so AFM Connect can't download it.
              {pageSite(f.source_url) === "YouTube" && <> Download the video from <a className="underline font-bold" href="https://studio.youtube.com" target="_blank" rel="noreferrer">YouTube Studio</a> (Content → ⋮ next to the sermon → Download) and upload it here.</>}
              <div className="mt-2"><button type="button" className="btn-outline px-3 py-1.5" onClick={() => setF((x) => ({ ...x, full_sermon_url: x.full_sermon_url || x.source_url, source_url: "", source: "upload" }))}>Use it as the full sermon link and upload the file instead</button></div>
            </div>
          )}
          <p className="text-xs text-muted mt-1">The recording from the streaming computer, or YouTube Studio → Content → ⋮ → Download. Large files are fine.</p>
        </div>
        <div className="md:col-span-2">
          <Field label={`Captions file (.srt or .vtt)${transcription ? " — optional" : ""}`}
            hint={transcription ? "Leave empty and AFM Connect writes the transcript itself." : "YouTube Studio → Subtitles → the sermon → ⋮ → Download .srt. Without it you can still pick moments by hand."}>
            <input type="file" accept=".srt,.vtt,text/vtt" className="input" onChange={(e) => setCaptions(e.target.files?.[0] ?? null)} />
          </Field>
        </div>
        {progress !== null && (
          <div className="md:col-span-2"><div className="h-3 rounded-full bg-plum-50 overflow-hidden"><div className="h-full bg-leaf transition-all" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            <div className="text-xs text-muted mt-1">Uploading… {Math.round(progress * 100)}%. Keep this window open.</div></div>
        )}
        <div className="md:col-span-2"><ErrorNote error={create.error} /></div>
        <div className="md:col-span-2 flex justify-end"><button className="btn-primary" disabled={create.isPending}>{create.isPending ? "Working…" : "Create and find clips"}</button></div>
      </form>
    </Modal>
  );
}
