import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, CalendarClock, CalendarPlus, Copy, Film, Megaphone, Pencil, Plus, Radio, Users } from "lucide-react";
import { useState } from "react";
import { api, can } from "../api";
import { locName, useApp, useEditableLocations } from "../App";
import { Link } from "react-router-dom";
import { FoldButton, channelName, Checkboxes, copy, Empty, ErrorNote, Field, fmtDateTime, Modal, Page } from "../ui";
import { describeDays } from "../days";

interface EventRow {
  id: string; location_id: string | null; title: string; description: string | null; venue: string | null; join_url: string | null;
  starts_at: string; duration_minutes: number; repeat_rule: string | null; repeat_text: string; next_at: string | null; timezone: string;
  audience_lists: string[]; channels: string[]; reminder_offsets: number[]; status: string;
}

const REPEATS = [
  ["none", "Does not repeat"], ["daily", "Every day"], ["weekdays", "Weekdays (Mon–Fri)"], ["weekly", "Every week"],
  ["fortnightly", "Every 2 weeks"], ["monthly_weekday", "Monthly, same week & day (e.g. first Sunday)"], ["monthly_day", "Monthly, same date"],
  ["quarterly_weekday", "Quarterly, same week & day"], ["yearly", "Every year"], ["custom", "Custom rule…"],
] as const;

const KINDS = {
  meeting: { label: "Meeting", icon: <Users size={14} className="text-leaf" /> },
  memory_verse: { label: "Memory verse", icon: <BookOpen size={14} className="text-plum-500" /> },
  sermon_clip: { label: "Sermon clip", icon: <Film size={14} className="text-rose" /> },
  live_alert: { label: "Live alert", icon: <Radio size={14} className="text-gold-dark" /> },
  manual: { label: "Post", icon: <Megaphone size={14} className="text-muted" /> },
};

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "Europe/London" });
/** Groups a sorted list into [day label, items] pairs, with "Today" and "Tomorrow". */
function byDay<T extends { at: string }>(items: T[]): [string, T[]][] {
  const today = fmtDay(new Date().toISOString()), tomorrow = fmtDay(new Date(Date.now() + 86_400_000).toISOString());
  const out: [string, T[]][] = [];
  for (const it of items) {
    const d = fmtDay(it.at), label = d === today ? `Today · ${d}` : d === tomorrow ? `Tomorrow · ${d}` : d;
    if (out.length && out[out.length - 1][0] === label) out[out.length - 1][1].push(it); else out.push([label, [it]]);
  }
  return out;
}

const REMINDERS = [
  { key: "10080", label: "1 week before" }, { key: "1440", label: "1 day before" }, { key: "120", label: "2 hours before" },
  { key: "60", label: "1 hour before" }, { key: "30", label: "30 min before" }, { key: "15", label: "15 min before" }, { key: "0", label: "At the start" },
];
const EVENT_CHANNELS = [
  { key: "whatsapp", label: "WhatsApp" }, { key: "telegram", label: "Telegram" }, { key: "facebook", label: "Facebook" }, { key: "email", label: "Email" },
];

function localParts(iso: string, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export default function SchedulePage() {
  const { me, lookups, location } = useApp();
  const qc = useQueryClient();
  const events = useQuery({ queryKey: ["events", location], queryFn: () => api<EventRow[]>(`/api/events${location ? `?location=${location}` : ""}`) });
  const upcoming = useQuery({ queryKey: ["upcoming", location], queryFn: () => api<any[]>(`/api/events/upcoming?days=21${location ? `&location=${location}` : ""}`) });
  const posts = useQuery({ queryKey: ["posts", "scheduled", location], queryFn: () => api<any[]>(`/api/posts?status=scheduled${location ? `&location=${location}` : ""}`) });
  const verseSet = useQuery({ queryKey: ["setting", "memory_verse"], queryFn: () => api<any>("/api/settings/memory_verse") });
  const clipSet = useQuery({ queryKey: ["setting", "sermon_clips"], queryFn: () => api<any>("/api/settings/sermon_clips") });
  const liveSet = useQuery({ queryKey: ["setting", "live_alerts"], queryFn: () => api<any>("/api/settings/live_alerts") });
  const [editing, setEditing] = useState<Partial<EventRow> | null>(null);
  const [weeks, setWeeks] = useState(1);
  const [showPast, setShowPast] = useState(false);
  // One-off events that are over fold away. Paused ones stay in view so they can be resumed.
  const isPast = (e: EventRow) => !e.next_at && e.status !== "paused";
  const past = (events.data ?? []).filter(isPast);
  const listed = [...(events.data ?? []).filter((e) => !isPast(e)).sort((a, b) => (a.next_at ? new Date(a.next_at).getTime() : Infinity) - (b.next_at ? new Date(b.next_at).getTime() : Infinity)), ...(showPast ? past : [])];
  // Everything going out in the next 3 weeks: meetings plus scheduled posts (memory verses, clips, announcements).
  const horizon = Date.now() + 21 * 86_400_000;
  const coming: { at: string; title: string; kind: keyof typeof KINDS }[] = [
    ...(upcoming.data ?? []).map((u) => ({ at: u.start, title: u.title, kind: "meeting" as const })),
    ...(posts.data ?? []).filter((p) => p.publish_at && new Date(p.publish_at).getTime() <= horizon && p.source !== "event_reminder")
      .map((p) => ({ at: p.publish_at, title: p.title ?? "Post", kind: (p.source in KINDS ? p.source : "manual") as keyof typeof KINDS })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const soon = coming.filter((c) => new Date(c.at).getTime() <= Date.now() + weeks * 7 * 86_400_000);
  const loc = lookups.locations.find((l) => l.id === location) ?? lookups.locations.find((l) => l.kind === "hq")!;
  const icsUrl = `${lookups.publicBaseUrl}/calendar/${loc.code}.ics`;

  return (
    <Page title="Schedule" subtitle="Meetings and everything that goes out automatically. National events appear in every location."
      actions={<button className="btn-primary" onClick={() => setEditing({})}><Plus size={16} />New event</button>}>
      <div className="grid grid-cols-1 xl:grid-cols-[1.8fr_1fr] gap-3">
        <div className="card self-start overflow-x-auto">
          {events.data?.length === 0 ? <Empty>No events yet. Add morning prayer, Bible study or Sunday service to get started.</Empty> : (
            <>
            <div className="md:hidden flex flex-col divide-y divide-plum-50">
              {listed.map((e) => (
                <div key={e.id} className={`py-3 flex items-start justify-between gap-3 ${e.status === "paused" ? "opacity-50" : ""}`}>
                  <div className="min-w-0 flex flex-col gap-1">
                    <b>{e.title}</b>
                    <div className="text-sm">{e.repeat_text}</div>
                    <div className="text-xs text-muted">Next: {fmtDateTime(e.next_at)} · {e.location_id ? locName(lookups, e.location_id) : "National"}</div>
                    <div className="flex flex-wrap gap-1">{e.channels.map((c) => <span key={c} className="chip text-[10px]">{channelName(c)}</span>)}</div>
                  </div>
                  {can(me, "edit_content", e.location_id) && <button className="btn-outline px-2 py-1 shrink-0" onClick={() => setEditing(e)} aria-label="Edit"><Pencil size={14} /></button>}
                </div>
              ))}
            </div>
            <table className="w-full hidden md:table">
              <thead><tr><th className="th">Event</th><th className="th">How often</th><th className="th">Next</th><th className="th">Sends to</th><th className="th"></th></tr></thead>
              <tbody>
                {listed.map((e) => (
                  <tr key={e.id} className={e.status === "paused" ? "opacity-50" : ""}>
                    <td className="td"><div className="font-bold">{e.title}{e.status === "paused" && <span className="chip ml-2">Paused</span>}</div>
                      <div className="text-xs text-muted">{e.location_id ? locName(lookups, e.location_id) : "National"}</div></td>
                    <td className="td">{e.repeat_text}</td>
                    <td className="td whitespace-nowrap">{fmtDateTime(e.next_at)}</td>
                    <td className="td text-xs text-muted">{[...e.channels.map(channelName), "Calendar"].join(", ")}</td>
                    <td className="td">{can(me, "edit_content", e.location_id) && <button className="btn-outline px-2 py-1" onClick={() => setEditing(e)} aria-label="Edit"><Pencil size={14} /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {events.data && listed.length === 0 && <Empty>No meetings coming up.</Empty>}
            {past.length > 0 && <FoldButton open={showPast} onToggle={() => setShowPast(!showPast)} label="past events" count={past.length} />}
            </>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <div className="card">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-plum flex items-center gap-2"><CalendarClock size={18} />Goes out automatically</h3>
              {can(me, "manage", null) && <Link to="/settings" className="text-xs font-bold text-plum-500">Change</Link>}
            </div>
            <ul className="mt-1 flex flex-col divide-y divide-plum-50 text-sm">
              {verseSet.data?.groups?.filter((g: any) => g.enabled).map((g: any) => (
                <li key={g.key} className="py-1.5 flex gap-2"><BookOpen size={15} className="text-plum-500 shrink-0 mt-0.5" />
                  <span className="min-w-0"><b>Verse · {g.name}</b> <span className="text-muted text-xs">({g.ages})</span><br /><span className="text-xs text-muted">{describeDays(g.post_days ?? [g.post_weekday])} at {g.post_time}{g.auto_approve ? "" : ", once approved"}</span></span></li>
              ))}
              {clipSet.data?.post_time && <li className="py-1.5 flex gap-2"><Film size={15} className="text-plum-500 shrink-0 mt-0.5" /><span><b>Sermon clips</b><br /><span className="text-xs text-muted">One approved clip a day at {clipSet.data.post_time}</span></span></li>}
              {liveSet.data?.channels?.length > 0 && <li className="py-1.5 flex gap-2"><Radio size={15} className="text-plum-500 shrink-0 mt-0.5" /><span><b>“We're live” alert</b><br /><span className="text-xs text-muted">When the Sunday webcast starts</span></span></li>}
              <li className="py-1.5 flex gap-2"><Users size={15} className="text-plum-500 shrink-0 mt-0.5" /><span><b>Meeting reminders</b><br /><span className="text-xs text-muted">Set on each event</span></span></li>
            </ul>
          </div>
          <div className="card">
            <div className="flex items-center justify-between gap-2 mb-1">
              <h3 className="font-bold text-plum">Coming up</h3>
              <div className="flex rounded-lg bg-plum-50 p-0.5 text-xs font-bold">
                {[1, 3].map((w) => <button key={w} onClick={() => setWeeks(w)} className={`px-2 py-0.5 rounded-md ${weeks === w ? "bg-white text-plum shadow-card" : "text-muted"}`}>{w === 1 ? "This week" : "3 weeks"}</button>)}
              </div>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted mb-1">{Object.values(KINDS).map((k) => <span key={k.label} className="inline-flex items-center gap-1">{k.icon}{k.label}</span>)}</div>
            {byDay(soon.slice(0, 40)).map(([day, items]) => (
              <div key={day} className="py-1.5 border-b border-plum-50 last:border-0">
                <div className="text-[11px] font-bold uppercase tracking-wide text-plum-500">{day}</div>
                {items.map((u, i) => (
                  <div key={i} className="flex gap-2 text-sm items-start">
                    <span className="w-11 shrink-0 font-bold tabular-nums">{fmtTime(u.at)}</span>
                    <span className="shrink-0 pt-0.5" title={KINDS[u.kind].label}>{KINDS[u.kind].icon}</span><span className="min-w-0 truncate">{u.title}</span>
                  </div>
                ))}
              </div>
            ))}
            {soon.length > 40 && <div className="text-xs text-muted pt-1">…and {soon.length - 40} more.</div>}
            {soon.length === 0 && <Empty>Nothing coming up.</Empty>}
          </div>
          <div className="card bg-plum text-white">
            <h3 className="font-bold flex items-center gap-2"><CalendarPlus size={18} className="text-gold shrink-0" />Phone calendar · {loc.name}</h3>
            <p className="text-xs text-plum-100 mt-0.5 mb-2">Members subscribe once; every meeting appears with alerts and the join link.</p>
            <div className="flex flex-wrap gap-2">
              <a className="btn-gold px-3 py-1" href={icsUrl.replace(/^https?:/, "webcal:")}>iPhone</a>
              <a className="btn-gold px-3 py-1" href={`https://calendar.google.com/calendar/render?cid=${encodeURIComponent(icsUrl.replace(/^https?:/, "webcal:"))}`} target="_blank" rel="noreferrer">Android / Google</a>
              <button className="btn bg-plum-600 text-white px-3 py-1" onClick={() => copy(icsUrl)}><Copy size={14} />Copy link</button>
            </div>
          </div>
        </div>
      </div>
      {editing && <EventEditor initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); qc.invalidateQueries({ queryKey: ["events"] }); qc.invalidateQueries({ queryKey: ["upcoming"] }); }} />}
    </Page>
  );
}

function EventEditor({ initial, onClose, onSaved }: { initial: Partial<EventRow>; onClose: () => void; onSaved: () => void }) {
  const { lookups, location } = useApp();
  const locs = useEditableLocations();
  const tz = initial.timezone ?? "Europe/London";
  const start = initial.starts_at ? localParts(initial.starts_at, tz) : { date: new Date().toISOString().slice(0, 10), time: "19:30" };
  const [f, setF] = useState({
    location_id: initial.id ? initial.location_id ?? null : (locs.find((l) => l.id === location)?.id ?? locs[0]?.id ?? null),
    title: initial.title ?? "", description: initial.description ?? "", venue: initial.venue ?? "", join_url: initial.join_url ?? "",
    start_date: start.date, start_time: start.time, duration_minutes: initial.duration_minutes ?? 60,
    repeat_preset: initial.id ? (initial.repeat_rule ? "custom" : "none") : "weekly", repeat_rule: initial.repeat_rule ?? "",
    audience_lists: initial.audience_lists ?? ["everyone"], channels: initial.channels ?? ["whatsapp"],
    reminder_offsets: (initial.reminder_offsets ?? [30]).map(String), status: initial.status ?? "active",
  });
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => api(initial.id ? `/api/events/${initial.id}` : "/api/events", {
      method: initial.id ? "PUT" : "POST",
      body: { ...f, timezone: tz, duration_minutes: Number(f.duration_minutes), reminder_offsets: f.reminder_offsets.map(Number), repeat_rule: f.repeat_preset === "custom" ? f.repeat_rule : null },
    }),
    onSuccess: onSaved,
  });
  const cancel = useMutation({ mutationFn: () => api(`/api/events/${initial.id}`, { method: "DELETE" }), onSuccess: onSaved });

  return (
    <Modal title={initial.id ? "Edit event" : "New event"} onClose={onClose} wide>
      <form className="grid grid-cols-1 md:grid-cols-2 gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Title"><input className="input" value={f.title} onChange={(e) => set("title", e.target.value)} required placeholder="e.g. Morning prayer" /></Field>
        <Field label="For"><select className="input" value={f.location_id ?? ""} onChange={(e) => set("location_id", e.target.value || null)}>
          {locs.map((l) => <option key={l.id ?? "national"} value={l.id ?? ""}>{l.name}</option>)}</select></Field>
        <Field label="Date of first meeting"><input className="input" type="date" value={f.start_date} onChange={(e) => set("start_date", e.target.value)} required /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start time (UK)"><input className="input" type="time" value={f.start_time} onChange={(e) => set("start_time", e.target.value)} required /></Field>
          <Field label="Length (minutes)"><input className="input" type="number" min={5} value={f.duration_minutes} onChange={(e) => set("duration_minutes", e.target.value)} /></Field>
        </div>
        <Field label="Repeats" hint={initial.id && initial.repeat_rule ? `Currently: ${initial.repeat_text}` : "Patterns like “first Sunday” follow the date you pick."}>
          <select className="input" value={f.repeat_preset} onChange={(e) => set("repeat_preset", e.target.value)}>
            {REPEATS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></Field>
        {f.repeat_preset === "custom" ? (
          <Field label="Custom rule" hint="iCalendar format, e.g. FREQ=MONTHLY;BYDAY=+1SU,+3SU (1st and 3rd Sunday)">
            <input className="input font-mono" value={f.repeat_rule} onChange={(e) => set("repeat_rule", e.target.value)} /></Field>
        ) : <div />}
        <Field label="Online join link (Zoom/YouTube)"><input className="input" type="url" value={f.join_url} onChange={(e) => set("join_url", e.target.value)} placeholder="https://tiny.cc/afmchurch" /></Field>
        <Field label="Venue (optional)"><input className="input" value={f.venue} onChange={(e) => set("venue", e.target.value)} placeholder="13 Penhill Road, Bexley" /></Field>
        <div className="md:col-span-2"><Field label="Message details (optional)"><textarea className="input" rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} placeholder="Topic, scripture or anything members should know" /></Field></div>
        <div className="md:col-span-2"><span className="label">Remind members</span><Checkboxes options={REMINDERS} value={f.reminder_offsets} onChange={(v) => set("reminder_offsets", v)} /></div>
        <div><span className="label">Send reminders by</span><Checkboxes options={EVENT_CHANNELS} value={f.channels} onChange={(v) => set("channels", v)} />
          <p className="text-xs text-muted mt-1">The phone calendar always includes it.</p></div>
        <div><span className="label">Who</span><Checkboxes options={lookups.lists.map((l) => ({ key: l.key, label: l.name }))} value={f.audience_lists} onChange={(v) => set("audience_lists", v)} /></div>
        {initial.id && <Field label="Status"><select className="input" value={f.status} onChange={(e) => set("status", e.target.value)}><option value="active">Active</option><option value="paused">Paused</option></select></Field>}
        <div className="md:col-span-2"><ErrorNote error={save.error ?? cancel.error} /></div>
        <div className="md:col-span-2 flex justify-between">
          {initial.id ? <button type="button" className="btn-danger" onClick={() => confirm("Cancel this event and all future meetings?") && cancel.mutate()}>Cancel event</button> : <span />}
          <button className="btn-primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save event"}</button>
        </div>
      </form>
    </Modal>
  );
}
