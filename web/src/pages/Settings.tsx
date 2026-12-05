import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Checkboxes, ErrorNote, Field, fmtDateTime, Page } from "../ui";
import { POST_CHANNELS } from "./Posts";

const SERIES = ["Bible Study", "Answer", "Search", "Primary Pals", "Elementary"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default function SettingsPage() {
  const verse = useQuery({ queryKey: ["setting", "memory_verse"], queryFn: () => api<any>("/api/settings/memory_verse") });
  const live = useQuery({ queryKey: ["setting", "live_alerts"], queryFn: () => api<any>("/api/settings/live_alerts") });
  const clipsQ = useQuery({ queryKey: ["setting", "sermon_clips"], queryFn: () => api<any>("/api/settings/sermon_clips") });
  const [sc, setSc] = useState<any>(null);
  useEffect(() => { if (clipsQ.data && !sc) setSc(clipsQ.data); }, [clipsQ.data, sc]);
  const saveSc = useMutation({ mutationFn: () => api("/api/settings/sermon_clips", { method: "PUT", body: sc }) });
  const audit = useQuery({ queryKey: ["audit"], queryFn: () => api<any[]>("/api/audit") });
  const [v, setV] = useState<any>(null);
  const [l, setL] = useState<any>(null);
  useEffect(() => { if (verse.data && !v) setV(verse.data); }, [verse.data, v]);
  useEffect(() => { if (live.data && !l) setL(live.data); }, [live.data, l]);
  const saveV = useMutation({ mutationFn: () => api("/api/settings/memory_verse", { method: "PUT", body: v }) });
  const saveL = useMutation({ mutationFn: () => api("/api/settings/live_alerts", { method: "PUT", body: l }) });

  return (
    <Page title="Settings" subtitle="National settings for the memory verse and “We're live” alerts, plus the activity log.">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {v && (
          <div className="card flex flex-col gap-3">
            <h3 className="font-bold text-lg text-plum">Memory verse</h3>
            <Field label="Take the Key Verse from" hint="The Sunday School series published weekly on apostolicfaith.org.uk"><select className="input" value={v.series} onChange={(e) => setV({ ...v, series: e.target.value })}>{SERIES.map((s) => <option key={s}>{s}</option>)}</select></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Post on"><select className="input" value={v.post_weekday} onChange={(e) => setV({ ...v, post_weekday: Number(e.target.value) })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>
              <Field label="At (UK time)"><input className="input" type="time" value={v.post_time} onChange={(e) => setV({ ...v, post_time: e.target.value })} /></Field>
            </div>
            <div><span className="label">Post to</span><Checkboxes options={POST_CHANNELS} value={v.channels ?? []} onChange={(c) => setV({ ...v, channels: c })} /></div>
            <ErrorNote error={saveV.error} />
            <button className="btn-primary self-start" onClick={() => saveV.mutate()}>{saveV.isSuccess ? "Saved ✓" : "Save"}</button>
          </div>
        )}
        {l && (
          <div className="card flex flex-col gap-3">
            <h3 className="font-bold text-lg text-plum">“We're live” alerts</h3>
            <p className="text-sm text-muted">AFM Connect watches the website's live-stream status. When the webcast starts, it sends this message with the YouTube link.</p>
            <Field label="Message"><input className="input" value={l.message} onChange={(e) => setL({ ...l, message: e.target.value })} /></Field>
            <div><span className="label">Send to</span><Checkboxes options={POST_CHANNELS.filter((c) => ["whatsapp", "facebook", "telegram", "email"].includes(c.key))} value={l.channels ?? []} onChange={(c) => setL({ ...l, channels: c })} /></div>
            <ErrorNote error={saveL.error} />
            <button className="btn-primary self-start" onClick={() => saveL.mutate()}>{saveL.isSuccess ? "Saved ✓" : "Save"}</button>
          </div>
        )}
      </div>
      {sc && (
        <div className="card flex flex-col gap-3">
          <h3 className="font-bold text-lg text-plum">Sermon clips</h3>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Field label="Clips per sermon"><input className="input" type="number" min={1} max={10} value={sc.clips_per_sermon} onChange={(e) => setSc({ ...sc, clips_per_sermon: Number(e.target.value) })} /></Field>
            <Field label="Shortest (seconds)"><input className="input" type="number" min={10} max={120} value={sc.min_seconds} onChange={(e) => setSc({ ...sc, min_seconds: Number(e.target.value) })} /></Field>
            <Field label="Longest (seconds)"><input className="input" type="number" min={15} max={180} value={sc.max_seconds} onChange={(e) => setSc({ ...sc, max_seconds: Number(e.target.value) })} /></Field>
            <Field label="Post approved clips at"><input className="input" type="time" value={sc.post_time} onChange={(e) => setSc({ ...sc, post_time: e.target.value })} /></Field>
            <Field label="Picture"><select className="input" value={sc.style} onChange={(e) => setSc({ ...sc, style: e.target.value })}><option value="blur">Blurred background</option><option value="crop">Crop to fill</option></select></Field>
          </div>
          <div><span className="label">Post clips to</span><Checkboxes options={POST_CHANNELS} value={sc.channels ?? []} onChange={(c) => setSc({ ...sc, channels: c })} /></div>
          <p className="text-xs text-muted">Approved clips go out one a day at this time. YouTube Shorts and TikTok appear in the Outbox for a volunteer until the platforms approve automatic posting.</p>
          <ErrorNote error={saveSc.error} />
          <button className="btn-primary self-start" onClick={() => saveSc.mutate()}>{saveSc.isSuccess ? "Saved ✓" : "Save"}</button>
        </div>
      )}
      <div className="card overflow-x-auto">
        <h3 className="font-bold text-lg text-plum mb-2">Activity log</h3>
        <table className="w-full"><tbody>
          {audit.data?.map((a) => (
            <tr key={a.id}><td className="td w-44 whitespace-nowrap">{fmtDateTime(a.created_at)}</td><td className="td">{a.email ?? "system"}</td><td className="td"><b>{a.action}</b> {a.entity}</td><td className="td text-xs text-muted truncate max-w-md">{a.detail ? JSON.stringify(a.detail) : ""}</td></tr>
          ))}
        </tbody></table>
      </div>
    </Page>
  );
}
