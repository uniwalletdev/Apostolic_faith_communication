import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, ImagePlus, Plus, Send, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, can, fileToBase64 } from "../api";
import { locName, useApp, useEditableLocations } from "../App";
import { TEMPLATES } from "../templates";
import { Checkboxes, Empty, ErrorNote, Field, fmtDateTime, FoldButton, Modal, Page, Status, channelName } from "../ui";

interface PostRow {
  id: string; location_id: string | null; title: string; body: string; status: string; publish_at: string | null; created_at?: string; channels: string[];
  source: string; image_id: string | null; link_url?: string | null; audience_lists?: string[]; expires_at?: string | null;
  deliveries: { channel: string; status: string; detail: string | null; external_url: string | null }[];
}

const TABS = [
  ["", "All"], ["pending_approval", "Waiting for approval"], ["scheduled", "Scheduled"], ["draft", "Drafts"], ["published,partly_failed,failed", "Sent"],
] as const;

export const POST_CHANNELS = [
  { key: "whatsapp", label: "WhatsApp" }, { key: "website", label: "Website" }, { key: "facebook", label: "Facebook" },
  { key: "instagram", label: "Instagram" }, { key: "telegram", label: "Telegram" }, { key: "email", label: "Email" },
  { key: "youtube", label: "YouTube" }, { key: "tiktok", label: "TikTok" }, { key: "x", label: "X" },
];

const SOURCE: Record<string, string> = { manual: "", event_reminder: "Reminder", memory_verse: "Memory verse", live_alert: "Live alert" };

const RECENT_DAYS = 7, OLDER_STEP = 20;

/** Current posts first. Anything waiting for a person is never folded away, however old it is. */
export function splitPosts<T extends { status: string; publish_at: string | null; created_at?: string }>(posts: T[], now = Date.now()) {
  const out = { waiting: [] as T[], coming: [] as T[], recent: [] as T[], older: [] as T[] };
  const time = (p: T) => new Date(p.publish_at ?? p.created_at ?? 0).getTime();
  for (const p of posts) {
    if (p.status === "pending_approval" || p.status === "draft") out.waiting.push(p);
    else if (p.status === "scheduled" || p.status === "publishing") out.coming.push(p);
    else if (p.status !== "cancelled" && time(p) >= now - RECENT_DAYS * 86_400_000) out.recent.push(p);
    else out.older.push(p);
  }
  out.coming.sort((a, b) => time(a) - time(b)); // the next one first
  return out;
}

export default function PostsPage() {
  const { me, lookups, location } = useApp();
  const qc = useQueryClient();
  const [tab, setTab] = useState("");
  const [showOlder, setShowOlder] = useState(false);
  const [olderCount, setOlderCount] = useState(OLDER_STEP);
  const [editing, setEditing] = useState<Partial<PostRow> | null>(null);
  const posts = useQuery({
    queryKey: ["posts", location, tab],
    queryFn: () => api<PostRow[]>(`/api/posts?${new URLSearchParams({ ...(location ? { location } : {}), ...(tab ? { status: tab } : {}) })}`),
  });
  const approve = useMutation({ mutationFn: (id: string) => api(`/api/posts/${id}/approve`, { body: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: ["posts"] }) });

  const { waiting, coming, recent, older } = splitPosts(posts.data ?? []);
  const current = [{ title: "Needs you", items: waiting }, { title: "Coming up", items: coming }, { title: `Last ${RECENT_DAYS} days`, items: recent }].filter((x) => x.items.length);
  const shown = [...current, ...(showOlder ? [{ title: "Older", items: older.slice(0, olderCount) }] : [])];

  const card = (p: PostRow) => (
    <button key={p.id} className="py-3 flex gap-3 text-left" onClick={() => setEditing(p)}>
      {p.image_id && <img src={`/media/${p.image_id}`} alt="" loading="lazy" className="w-14 h-14 rounded-lg object-cover shrink-0" />}
      <div className="min-w-0 flex-1 flex flex-col gap-1">
        <div className="flex items-start justify-between gap-2"><b className="leading-tight">{p.title}</b><Status value={p.status} /></div>
        <div className="text-xs text-muted">{fmtDateTime(p.publish_at)} · {locName(lookups, p.location_id)}</div>
        <div className="flex flex-wrap gap-1">{p.channels.map((c) => <span key={c} className="chip text-[10px]">{channelName(c)}</span>)}</div>
        {p.status === "pending_approval" && can(me, "approve", p.location_id) &&
          <span className="btn-green px-3 py-1 self-start" onClick={(e) => { e.stopPropagation(); approve.mutate(p.id); }}><Check size={14} />Approve</span>}
      </div>
    </button>
  );
  const row = (p: PostRow) => (
    <tr key={p.id} className="hover:bg-plum-50/50 cursor-pointer" onClick={() => setEditing(p)}>
      <td className="td whitespace-nowrap">{fmtDateTime(p.publish_at)}</td>
      <td className="td"><div className="flex items-center gap-3">
        {p.image_id && <img src={`/media/${p.image_id}`} alt="" loading="lazy" className="w-10 h-10 rounded-lg object-cover" />}
        <div><div className="font-bold">{p.title}</div>{SOURCE[p.source] && <span className="chip text-[10px]">{SOURCE[p.source]}</span>}</div></div></td>
      <td className="td text-muted">{locName(lookups, p.location_id)}</td>
      <td className="td"><div className="flex flex-wrap gap-1">{p.channels.map((c) => {
        const d = p.deliveries.find((x) => x.channel === c);
        return <span key={c} title={d?.detail ?? ""} className={`chip ${d ? ({ sent: "bg-leaf-soft text-leaf", failed: "bg-rose-soft text-rose", manual: "bg-gold-soft text-gold-dark" } as any)[d.status] ?? "" : ""}`}>{channelName(c)}</span>;
      })}</div></td>
      <td className="td"><Status value={p.status} /></td>
      <td className="td" onClick={(e) => e.stopPropagation()}>
        {p.status === "pending_approval" && can(me, "approve", p.location_id) &&
          <button className="btn-green px-3 py-1" onClick={() => approve.mutate(p.id)}><Check size={14} />Approve</button>}
      </td>
    </tr>
  );

  return (
    <Page title="Posts" subtitle="Write once, choose where it goes: website, WhatsApp and social media."
      actions={<button className="btn-primary" onClick={() => setEditing({})}><Plus size={16} />New post</button>}>
      <div className="flex flex-wrap gap-2">
        {TABS.map(([k, label]) => <button key={k} onClick={() => { setTab(k); setShowOlder(false); }} className={`chip px-3 py-1 text-sm ${tab === k ? "bg-plum-500 text-white" : ""}`}>{label}</button>)}
      </div>
      <div className="card overflow-x-auto">
        <ErrorNote error={posts.error ?? approve.error} />
        {posts.data?.length === 0 ? <Empty>No posts here yet.</Empty> : posts.data && (
          <>
          {current.length === 0 && <Empty>Nothing new in the last {RECENT_DAYS} days.</Empty>}
          <div className="md:hidden flex flex-col">
            {shown.map((sec) => (
              <section key={sec.title}>
                <h3 className="text-[11px] font-bold uppercase tracking-wide text-plum-500 pt-3">{sec.title}</h3>
                <div className="flex flex-col divide-y divide-plum-50">{sec.items.map(card)}</div>
              </section>
            ))}
          </div>
          {shown.length > 0 && <table className="w-full hidden md:table">
            <thead><tr><th className="th">When</th><th className="th">Post</th><th className="th">For</th><th className="th">Channels</th><th className="th">Status</th><th className="th"></th></tr></thead>
            {shown.map((sec) => (
              <tbody key={sec.title}>
                <tr><th colSpan={6} scope="colgroup" className="text-left text-[11px] font-bold uppercase tracking-wide text-plum-500 px-3 pt-4 pb-1">{sec.title}</th></tr>
                {sec.items.map(row)}
              </tbody>
            ))}
          </table>}
          {showOlder && older.length > olderCount && <button className="btn-outline px-3 py-1.5 mx-auto mt-3 flex" onClick={() => setOlderCount(olderCount + OLDER_STEP)}>Show {Math.min(OLDER_STEP, older.length - olderCount)} more</button>}
          {older.length > 0 && <div className="mt-2 border-t border-plum-50 pt-1"><FoldButton open={showOlder} onToggle={() => { setShowOlder(!showOlder); setOlderCount(OLDER_STEP); }} label="older posts" count={older.length} /></div>}
          </>
        )}
      </div>
      {editing && <PostEditor initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); qc.invalidateQueries({ queryKey: ["posts"] }); qc.invalidateQueries({ queryKey: ["dashboard"] }); }} />}
    </Page>
  );
}

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function PostEditor({ initial, onClose, onSaved }: { initial: Partial<PostRow>; onClose: () => void; onSaved: () => void }) {
  const { me, lookups, location } = useApp();
  const locs = useEditableLocations();
  const full = useQuery({ queryKey: ["post", initial.id], queryFn: () => api<PostRow>(`/api/posts/${initial.id}`), enabled: !!initial.id });
  const p = full.data ?? initial;
  const readOnly = !!initial.id && !["draft", "pending_approval", "scheduled"].includes(initial.status ?? "");
  const [f, setF] = useState(() => ({
    location_id: initial.id ? initial.location_id ?? null : (locs.find((l) => l.id === location)?.id ?? locs[0]?.id ?? null),
    title: initial.title ?? "", body: initial.body ?? "", link_url: initial.link_url ?? "", image_id: initial.image_id ?? null as string | null,
    channels: initial.channels ?? ["whatsapp", "facebook", "website"], audience_lists: initial.audience_lists ?? ["everyone"],
    when: initial.publish_at && new Date(initial.publish_at) > new Date() ? "later" : "now", publish_at: toLocalInput(initial.publish_at),
    expires_at: initial.expires_at ? toLocalInput(initial.expires_at).slice(0, 10) : "",
  }));
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const canApprove = can(me, "approve", f.location_id);

  const upload = useMutation({
    mutationFn: async (file: File) => api<{ id: string }>("/api/media", { body: { filename: file.name, data_base64: await fileToBase64(file) } }),
    onSuccess: (r) => set("image_id", r.id),
  });
  const save = useMutation({
    mutationFn: (action: string) => api(initial.id ? `/api/posts/${initial.id}` : "/api/posts", {
      method: initial.id ? "PUT" : "POST",
      body: {
        location_id: f.location_id, title: f.title, body: f.body, link_url: f.link_url || null, image_id: f.image_id,
        channels: f.channels, audience_lists: f.audience_lists, action: action === "schedule" && f.when === "now" ? "publish_now" : action,
        publish_at: f.when === "later" && f.publish_at ? new Date(f.publish_at).toISOString() : null,
        expires_at: f.expires_at ? new Date(f.expires_at + "T23:59:00").toISOString() : null,
      },
    }),
    onSuccess: onSaved,
  });
  const cancel = useMutation({ mutationFn: () => api(`/api/posts/${initial.id}/cancel`, { body: {} }), onSuccess: onSaved });
  const useTemplate = (key: string) => {
    const t = TEMPLATES.find((x) => x.key === key);
    if (t) setF((x) => ({ ...x, title: t.title, body: t.body, link_url: t.link ?? "", channels: t.channels, audience_lists: t.lists ?? ["everyone"] }));
  };

  return (
    <Modal title={readOnly ? "Post" : initial.id ? "Edit post" : "New post"} onClose={onClose} wide>
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-6">
        <div className="flex flex-col gap-4">
          {!initial.id && (
            <Field label="Start from a template (optional)">
              <select className="input" defaultValue="" onChange={(e) => useTemplate(e.target.value)}>
                <option value="">Blank post</option>
                {[...new Set(TEMPLATES.map((t) => t.group))].map((g) => (
                  <optgroup key={g} label={g}>{TEMPLATES.filter((t) => t.group === g).map((t) => <option key={t.key} value={t.key}>{t.title}</option>)}</optgroup>
                ))}
              </select>
            </Field>
          )}
          <Field label="Title"><input className="input text-base font-bold" value={f.title} onChange={(e) => set("title", e.target.value)} disabled={readOnly} /></Field>
          <Field label="Message"><textarea className="input" rows={5} value={f.body} onChange={(e) => set("body", e.target.value)} disabled={readOnly} /></Field>
          <Field label="Link (optional)" hint="On Instagram and TikTok links aren't clickable, so captions say “link in bio”.">
            <input className="input" type="url" value={f.link_url} onChange={(e) => set("link_url", e.target.value)} placeholder="https://apostolicfaith.org.uk/…" disabled={readOnly} /></Field>
          <div className="flex items-center gap-3">
            {f.image_id ? <img src={`/media/${f.image_id}`} alt="" className="w-20 h-20 rounded-xl object-cover" /> : <div className="w-20 h-20 rounded-xl bg-plum-50 flex items-center justify-center text-muted"><ImagePlus /></div>}
            {!readOnly && <label className="btn-outline cursor-pointer"><ImagePlus size={16} />{upload.isPending ? "Uploading…" : f.image_id ? "Change image" : "Add image"}
              <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} /></label>}
            {f.image_id && !readOnly && <button className="btn-outline" onClick={() => set("image_id", null)}><Trash2 size={14} /></button>}
          </div>
          <div><span className="label">Publish to</span><Checkboxes options={POST_CHANNELS} value={f.channels} onChange={(v) => !readOnly && set("channels", v)} /></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="For"><select className="input" value={f.location_id ?? ""} onChange={(e) => set("location_id", e.target.value || null)} disabled={readOnly}>
              {locs.map((l) => <option key={l.id ?? "n"} value={l.id ?? ""}>{l.name}</option>)}</select></Field>
            <Field label="Who (WhatsApp)"><select className="input" value={f.audience_lists[0]} onChange={(e) => set("audience_lists", [e.target.value])} disabled={readOnly}>
              {lookups.lists.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}</select></Field>
            <Field label="When">
              <div className="flex gap-2">
                <select className="input w-32" value={f.when} onChange={(e) => set("when", e.target.value)} disabled={readOnly}><option value="now">Now</option><option value="later">Later</option></select>
                {f.when === "later" && <input className="input" type="datetime-local" value={f.publish_at} onChange={(e) => set("publish_at", e.target.value)} disabled={readOnly} />}
              </div>
            </Field>
            <Field label="Take off the website after (optional)"><input className="input" type="date" value={f.expires_at} onChange={(e) => set("expires_at", e.target.value)} disabled={readOnly} /></Field>
          </div>
          <ErrorNote error={save.error ?? upload.error ?? cancel.error} />
          {!readOnly && (
            <div className="flex flex-wrap justify-between gap-2">
              <div className="flex gap-2">
                <button className="btn-outline" onClick={() => save.mutate("draft")} disabled={save.isPending}>Save draft</button>
                {initial.id && <button className="btn-danger" onClick={() => cancel.mutate()}>Cancel post</button>}
              </div>
              {canApprove
                ? <button className="btn-primary" onClick={() => save.mutate("schedule")} disabled={save.isPending}><Send size={16} />{f.when === "now" ? "Publish now" : "Schedule"}</button>
                : <button className="btn-primary" onClick={() => save.mutate("submit")} disabled={save.isPending}><Send size={16} />Send for approval</button>}
            </div>
          )}
          {p.deliveries && p.deliveries.length > 0 && (
            <div className="rounded-xl bg-plum-50 p-3">
              <div className="label">Delivery</div>
              {p.deliveries.map((d) => (
                <div key={d.channel} className="flex items-start justify-between gap-3 py-1.5 text-sm">
                  <span className="font-bold w-24">{d.channel}</span><span className="flex-1 text-muted">{d.detail}</span>
                  <span className="flex items-center gap-2"><Status value={d.status} />{d.external_url && <a href={d.external_url} target="_blank" rel="noreferrer"><ExternalLink size={14} /></a>}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <Preview title={f.title} body={f.body} link={f.link_url} imageId={f.image_id} channels={f.channels} />
      </div>
    </Modal>
  );
}

function Preview({ title, body, link, imageId, channels }: { title: string; body: string; link: string; imageId: string | null; channels: string[] }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="label flex items-center gap-1"><Sparkles size={12} />Preview</div>
      {channels.includes("whatsapp") && (
        <div className="rounded-2xl bg-[#ECE5DD] p-3">
          <div className="rounded-lg bg-[#075E54] text-white text-xs font-bold px-3 py-1.5 mb-2">WhatsApp</div>
          <div className="rounded-xl bg-white p-3 text-sm whitespace-pre-wrap">
            {imageId && <img src={`/media/${imageId}`} alt="" className="rounded-lg mb-2" />}
            <b>{title || "Title"}</b>{body && `\n\n${body}`}{link && <span className="text-[#0B7DBB]">{`\n\n${link}`}</span>}
          </div>
          <div className="rounded-lg bg-white text-center text-xs font-bold text-[#0B7DBB] py-1.5 mt-1">Amen</div>
          <div className="text-[10px] text-muted mt-1">Goes free to members who tapped in the last 24 hours. Tapping “Amen” keeps their daily messages coming.</div>
        </div>
      )}
      {channels.includes("instagram") && (
        <div className="rounded-2xl bg-white border border-plum-100 overflow-hidden">
          <div className="text-xs font-bold px-3 py-2">afm.uk · Instagram</div>
          {imageId ? <img src={`/media/${imageId}`} alt="" className="w-full aspect-square object-cover" /> : <div className="aspect-square bg-plum-50 flex items-center justify-center text-xs text-muted p-4 text-center">Instagram needs an image. Without one, a volunteer posts it.</div>}
          <div className="p-3 text-xs whitespace-pre-wrap"><b>{title}</b>{body && `\n\n${body}`}{link && "\n\nFull details: link in bio"}</div>
        </div>
      )}
      {channels.includes("website") && (
        <div className="rounded-2xl bg-white border border-plum-100 p-3">
          <div className="text-[10px] text-muted mb-1">apostolicfaith.org.uk · News</div>
          <div className="font-serif font-bold text-plum">{title || "Title"}</div>
          <div className="text-xs text-muted line-clamp-3">{body}</div>
        </div>
      )}
    </div>
  );
}
