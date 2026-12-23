import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Checkboxes, ErrorNote, Field, fmtDateTime, Page, Tabs } from "../ui";
import { POST_CHANNELS } from "./Posts";
import { DayPicker } from "../days";


const TABS = [["verse", "Memory verse"], ["clips", "Sermon clips"], ["live", "“We're live” alerts"], ["log", "Activity log"]] as const;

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
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") ?? "verse") as (typeof TABS)[number][0];

  return (
    <Page title="Settings" subtitle="When things go out automatically, for the whole church.">
      <Tabs tabs={TABS} value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} />
        {tab === "verse" && v && (
          <div className="card flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p className="text-sm text-muted max-w-2xl">Each group's Key Verse comes from this week's Sunday School lesson on apostolicfaith.org.uk. Pick the days it goes out: the first post introduces the verse, the others are short reminders.</p>
              <Field label="Check the website every (hours)"><input className="input w-24" type="number" min={1} max={168} value={v.check_every_hours} onChange={(e) => setV({ ...v, check_every_hours: Number(e.target.value) })} /></Field>
              <label className="flex items-start gap-2 text-sm max-w-md"><input type="checkbox" className="mt-1" checked={!!v.all_connected} onChange={(e) => setV({ ...v, all_connected: e.target.checked })} />
                <span><b>Send verses to every connected channel</b><br /><span className="text-muted">Includes channels you connect later, for every age group.</span></span></label>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {v.groups.map((g: any, i: number) => {
                const upd = (patch: any) => setV({ ...v, groups: v.groups.map((x: any, j: number) => (j === i ? { ...x, ...patch } : x)) });
                return (
                  <div key={g.key} className={`rounded-lg border border-plum-100 p-3 flex flex-col gap-2 ${g.enabled ? "" : "opacity-70 self-start"}`}>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={g.enabled} onChange={(e) => upd({ enabled: e.target.checked })} />
                      <b className="text-plum">{g.name}</b><span className="text-xs text-muted">{g.ages}</span>
                      {!g.enabled && <span className="chip text-[10px] ml-auto">Off · tick to use</span>}
                    </label>
                    {g.enabled && <>
                    <div className="flex flex-wrap items-end gap-3">
                      <div><span className="label">Post on</span><DayPicker value={g.post_days ?? [g.post_weekday]} onChange={(d) => upd({ post_days: d, post_weekday: d[0] })} /></div>
                      <Field label="At (UK time)"><input className="input w-32" type="time" value={g.post_time} onChange={(e) => upd({ post_time: e.target.value })} /></Field>
                    </div>
                    <div className="flex flex-wrap items-end gap-3">
                      <Field label="Who (WhatsApp list)"><select className="input min-w-[160px]" value={g.lists[0] ?? "everyone"} onChange={(e) => upd({ lists: [e.target.value] })}>
                        {["everyone", "sunday_school", "youth", "workers", "women", "men", "choir", "young_at_heart", "welfare"].map((k) => <option key={k} value={k}>{k.replace(/_/g, " ")}</option>)}</select></Field>
                      <label className="flex items-center gap-2 text-sm pb-2"><input type="checkbox" checked={g.auto_approve} onChange={(e) => upd({ auto_approve: e.target.checked })} />Send without waiting for approval</label>
                    </div>
                    <div><span className="label">Channels</span><Checkboxes options={POST_CHANNELS} value={g.channels} onChange={(c) => upd({ channels: c })} /></div>
                    </>}
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted">Elementary (2–5) and Primary Pals share a lesson, as do Search Junior and Senior, so one of each pair is off by default to avoid posting the same verse twice.</p>
            <ErrorNote error={saveV.error} />
            <button className="btn-primary self-start" onClick={() => saveV.mutate()}>{saveV.isSuccess ? "Saved ✓" : "Save"}</button>
          </div>
        )}
        {tab === "live" && l && (
          <div className="card flex flex-col gap-3 max-w-2xl">
            <p className="text-sm text-muted">AFM Connect watches the website's live-stream status. When the webcast starts, it sends this message with the YouTube link.</p>
            <Field label="Message"><input className="input" value={l.message} onChange={(e) => setL({ ...l, message: e.target.value })} /></Field>
            <div><span className="label">Send to</span><Checkboxes options={POST_CHANNELS.filter((c) => ["whatsapp", "facebook", "telegram", "email"].includes(c.key))} value={l.channels ?? []} onChange={(c) => setL({ ...l, channels: c })} /></div>
            <ErrorNote error={saveL.error} />
            <button className="btn-primary self-start" onClick={() => saveL.mutate()}>{saveL.isSuccess ? "Saved ✓" : "Save"}</button>
          </div>
        )}
      {tab === "clips" && sc && (
        <div className="card flex flex-col gap-3">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <Field label="Clips per sermon"><input className="input" type="number" min={1} max={10} value={sc.clips_per_sermon} onChange={(e) => setSc({ ...sc, clips_per_sermon: Number(e.target.value) })} /></Field>
            <Field label="Shortest (seconds)"><input className="input" type="number" min={10} max={120} value={sc.min_seconds} onChange={(e) => setSc({ ...sc, min_seconds: Number(e.target.value) })} /></Field>
            <Field label="Longest (seconds)"><input className="input" type="number" min={15} max={180} value={sc.max_seconds} onChange={(e) => setSc({ ...sc, max_seconds: Number(e.target.value) })} /></Field>
            <Field label="Post approved clips at"><input className="input" type="time" value={sc.post_time} onChange={(e) => setSc({ ...sc, post_time: e.target.value })} /></Field>
            <Field label="Picture"><select className="input" value={sc.style} onChange={(e) => setSc({ ...sc, style: e.target.value })}><option value="blur">Blurred background</option><option value="crop">Crop to fill</option></select></Field>
          </div>
          <div><span className="label">Post clips to</span><Checkboxes options={POST_CHANNELS} value={sc.channels ?? []} onChange={(c) => setSc({ ...sc, channels: c })} /></div>
          <p className="text-xs text-muted">Approved clips go out one a day at this time. YouTube and TikTok post automatically once connected on the Connections page; until then they wait in the Outbox for a volunteer.</p>
          <ErrorNote error={saveSc.error} />
          <button className="btn-primary self-start" onClick={() => saveSc.mutate()}>{saveSc.isSuccess ? "Saved ✓" : "Save"}</button>
        </div>
      )}
      {tab === "log" && <div className="card overflow-x-auto">
        <table className="w-full"><tbody>
          {audit.data?.map((a) => (
            <tr key={a.id}><td className="td w-44 whitespace-nowrap">{fmtDateTime(a.created_at)}</td><td className="td">{a.email ?? "system"}</td><td className="td"><b>{a.action}</b> {a.entity}</td><td className="td text-xs text-muted truncate max-w-md">{a.detail ? JSON.stringify(a.detail) : ""}</td></tr>
          ))}
        </tbody></table>
      </div>}
    </Page>
  );
}
