import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Checkboxes, ErrorNote, Field, fmtDateTime, Page } from "../ui";
import { POST_CHANNELS } from "./Posts";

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
          <div className="card flex flex-col gap-3 xl:col-span-2">
            <h3 className="font-bold text-lg text-plum">Memory verse by age group</h3>
            <p className="text-sm text-muted">Each group's Key Verse comes from this week's Sunday School lesson on apostolicfaith.org.uk. Turn on <b>Auto</b> to schedule it without waiting for approval (useful for testing).</p>
            <Field label="Check the website every (hours)"><input className="input w-32" type="number" min={1} max={168} value={v.check_every_hours} onChange={(e) => setV({ ...v, check_every_hours: Number(e.target.value) })} /></Field>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead><tr><th className="th">On</th><th className="th">Age group</th><th className="th">Post on</th><th className="th">At</th><th className="th">Auto</th><th className="th">Who (WhatsApp)</th><th className="th">Channels</th></tr></thead>
                <tbody>
                  {v.groups.map((g: any, i: number) => {
                    const upd = (patch: any) => setV({ ...v, groups: v.groups.map((x: any, j: number) => (j === i ? { ...x, ...patch } : x)) });
                    return (
                      <tr key={g.key} className={g.enabled ? "" : "opacity-60"}>
                        <td className="td"><input type="checkbox" checked={g.enabled} onChange={(e) => upd({ enabled: e.target.checked })} aria-label={`${g.name} on`} /></td>
                        <td className="td"><b>{g.name}</b><div className="text-xs text-muted">{g.ages}</div></td>
                        <td className="td"><select className="input min-w-[130px]" value={g.post_weekday} onChange={(e) => upd({ post_weekday: Number(e.target.value) })}>{DAYS.map((d, k) => <option key={d} value={k}>{d}</option>)}</select></td>
                        <td className="td"><input className="input min-w-[120px]" type="time" value={g.post_time} onChange={(e) => upd({ post_time: e.target.value })} /></td>
                        <td className="td"><input type="checkbox" checked={g.auto_approve} onChange={(e) => upd({ auto_approve: e.target.checked })} aria-label={`${g.name} auto-approve`} /></td>
                        <td className="td"><select className="input min-w-[160px]" value={g.lists[0] ?? "everyone"} onChange={(e) => upd({ lists: [e.target.value] })}>
                          {["everyone", "sunday_school", "youth", "workers", "women", "men", "choir", "young_at_heart", "welfare"].map((k) => <option key={k} value={k}>{k.replace(/_/g, " ")}</option>)}</select></td>
                        <td className="td min-w-[320px]"><Checkboxes options={POST_CHANNELS} value={g.channels} onChange={(c) => upd({ channels: c })} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted">Elementary (2–5) and Primary Pals share a lesson, as do Search Junior and Senior, so one of each pair is off by default to avoid posting the same verse twice.</p>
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
