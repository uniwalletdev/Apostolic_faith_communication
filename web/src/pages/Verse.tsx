import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check, Download, RefreshCw, Send, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { Checkboxes, Empty, ErrorNote, Field, fmtDate, fmtDateTime, FoldButton, Modal, Page, Status, channelName } from "../ui";
import { describeDays } from "../days";

interface Verse { id: string; week_of: string; series: string; reference: string; verse_text: string; lesson_title: string | null; source_url: string | null; status: string; image_id: string | null; publish_at?: string | null; send_times?: string[]; sent_channels?: string[] }
interface Group { key: string; name: string; ages: string; enabled: boolean; theme: string; channels: string[]; post_weekday: number; post_days?: number[]; post_time: string; auto_approve: boolean; verse: Verse | null }
interface ThisWeek { week: string; check_every_hours: number; last_checked: string | null; connected?: string[]; groups: Group[]; other: Verse[] }
interface ImportResult { group: string; status: string; reference?: string; detail?: string }

const THEME_BG: Record<string, string> = { adults: "bg-plum", youth: "bg-[#0B8A8F]", juniors: "bg-[#2D7FE0]", children: "bg-gold" };
const RESULT_TEXT: Record<string, string> = {
  imported: "new verse, waiting for approval", scheduled: "new verse, scheduled automatically", already_have: "already have this week's verse",
  no_lesson: "no lesson found on the website", no_key_verse: "lesson has no Key Verse", error: "could not read the website",
};

export default function VersePage() {
  const qc = useQueryClient();
  const week = useQuery({ queryKey: ["verses-week"], queryFn: () => api<ThisWeek>("/api/verses/this-week") });
  const history = useQuery({ queryKey: ["verses"], queryFn: () => api<Verse[]>("/api/verses") });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["verses-week"] }); qc.invalidateQueries({ queryKey: ["verses"] }); qc.invalidateQueries({ queryKey: ["dashboard"] }); };
  const importNow = useMutation({ mutationFn: () => api<{ results: ImportResult[] }>("/api/verses/import", { body: {} }), onSuccess: refresh });
  const approve = useMutation({ mutationFn: (id: string) => api(`/api/verses/${id}/approve`, { body: {} }), onSuccess: refresh });
  const reject = useMutation({ mutationFn: (id: string) => api(`/api/verses/${id}/reject`, { body: {} }), onSuccess: refresh });
  const postNow = useMutation({
    mutationFn: (p: { id: string; channels: string[] }) => api<{ result: string; deliveries: { channel: string; status: string; detail: string | null }[] }>(`/api/verses/${p.id}/post-now`, { body: { channels: p.channels } }),
    onSuccess: () => { setSending(null); refresh(); },
  });
  const [sending, setSending] = useState<Group | null>(null);
  const [manual, setManual] = useState({ reference: "", verse_text: "", series: "Bible Study" });
  const add = useMutation({ mutationFn: () => api("/api/verses", { body: manual }), onSuccess: () => { setManual({ ...manual, reference: "", verse_text: "" }); refresh(); } });
  const w = week.data;
  const earlier = (history.data ?? []).filter((v) => v.week_of.slice(0, 10) !== w?.week).slice(0, 40);
  const [showEarlier, setShowEarlier] = useState(false);

  return (
    <Page title="Memory verse"
      subtitle={<>Each age group's Key Verse is read from this week's Sunday School lesson on apostolicfaith.org.uk{w && <> · checked every {w.check_every_hours} hours{w.last_checked && <>, last {fmtDateTime(w.last_checked)}</>}</>}.</>}
      actions={<button className="btn-outline" onClick={() => importNow.mutate()} disabled={importNow.isPending}><RefreshCw size={16} className={importNow.isPending ? "animate-spin" : ""} />{importNow.isPending ? "Checking the website…" : "Check the website now"}</button>}>
      {importNow.data && (
        <div className="card py-3 text-sm flex flex-wrap gap-x-6 gap-y-1">
          {importNow.data.results.length === 0 ? "No age groups are switched on (Settings)." : importNow.data.results.map((r) => (
            <span key={r.group}><b>{r.group}:</b> {RESULT_TEXT[r.status] ?? r.status}{r.reference ? ` (${r.reference})` : ""}</span>
          ))}
        </div>
      )}
      {postNow.data && (
        <div className="card py-3 text-sm">
          <b>Sent now ({postNow.data.result}).</b>{" "}
          {postNow.data.deliveries.map((d) => <span key={d.channel} className="mr-3">{d.channel}: <Status value={d.status} /> {d.status !== "sent" && <span className="text-muted">{d.detail}</span>}</span>)}
        </div>
      )}
      <ErrorNote error={importNow.error ?? approve.error ?? reject.error ?? postNow.error} />

      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
        {w?.groups.filter((g) => g.enabled || g.verse).map((g) => (
          <div key={g.key} className="card p-0 overflow-hidden flex flex-col">
            <div className={`${THEME_BG[g.theme] ?? "bg-plum"} ${g.theme === "children" ? "text-plum" : "text-white"} px-4 py-2.5 flex justify-between items-center`}>
              <b className="font-serif text-lg">{g.name}</b><span className="text-sm opacity-90">{g.ages}</span>
            </div>
            <div className="p-4 flex flex-col gap-3 flex-1">
              {!g.verse ? <Empty>No verse yet this week. Click “Check the website now”.</Empty> : (
                <>
                  <div className="flex gap-3">
                    {g.verse.image_id && <img src={`/media/${g.verse.image_id}`} alt={`Memory verse card for ${g.name}: ${g.verse.reference}`} className="w-24 h-24 sm:w-32 sm:h-32 rounded-xl shadow-card shrink-0" />}
                    <div className="min-w-0">
                      <div className="font-serif font-bold text-plum">{g.verse.reference}</div>
                      <p className="text-sm line-clamp-4">“{g.verse.verse_text}”</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Status value={g.verse.status} />
                    {!!g.verse.sent_channels?.length && <span>sent to {g.verse.sent_channels.map(channelName).join(", ")}</span>}
                    {g.verse.status === "approved" && (g.verse.send_times?.length ? <span>goes out {g.verse.send_times.map((t) => fmtDateTime(t)).join(" · ")}</span> : g.verse.publish_at && <span>goes out {fmtDateTime(g.verse.publish_at)}</span>)}
                    {g.verse.status === "suggested" && <span>{g.auto_approve ? "sends without approval" : "waiting for approval"}</span>}
                    {g.verse.source_url && <a className="text-plum-500 font-bold" href={g.verse.source_url} target="_blank" rel="noreferrer">{g.verse.lesson_title ?? "lesson"}</a>}
                  </div>
                  <div className="text-xs text-muted">{describeDays(g.post_days ?? [g.post_weekday])} at {g.post_time} · to {g.channels.map(channelName).join(", ")} · <Link className="text-plum-500 font-bold" to="/settings">change</Link></div>
                  <div className="flex flex-wrap gap-2 mt-auto">
                    {["suggested", "rejected"].includes(g.verse.status) && <button className="btn-green px-3 py-1" onClick={() => approve.mutate(g.verse!.id)}><Check size={14} />Approve</button>}
                    <button className="btn-outline px-3 py-1" title="Choose where to send it now" onClick={() => setSending(g)}><Send size={14} />{g.verse.sent_channels?.length ? "Send to more" : "Post now"}</button>
                    {g.verse.status !== "rejected" && g.verse.status !== "posted" && <button className="btn-danger px-3 py-1" onClick={() => reject.mutate(g.verse!.id)}><X size={14} /></button>}
                    {g.verse.image_id && <a className="btn-outline px-3 py-1" href={`/media/${g.verse.image_id}`} download={`memory-verse-${g.key}-${g.verse.week_of}.png`}><Download size={14} /></a>}
                  </div>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      {sending?.verse && <SendVerse group={sending} connected={w?.connected ?? []} pending={postNow.isPending} error={postNow.error} onClose={() => setSending(null)} onSend={(channels) => postNow.mutate({ id: sending.verse!.id, channels })} />}

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_1.4fr] gap-4">
        <div className="card flex flex-col gap-3">
          <h3 className="font-bold text-lg text-plum flex items-center gap-2"><BookOpen size={18} />Add a verse by hand</h3>
          <p className="text-sm text-muted">For special weeks (Camp Meeting, Easter, Christmas), or to replace this week's verse for one age group.</p>
          <Field label="Age group"><select className="input" value={manual.series} onChange={(e) => setManual({ ...manual, series: e.target.value })}>
            {w?.groups.map((g) => <option key={g.key} value={g.name}>{g.name} ({g.ages})</option>)}<option value="Manual">Everyone (special)</option></select></Field>
          <Field label="Reference"><input className="input" value={manual.reference} onChange={(e) => setManual({ ...manual, reference: e.target.value })} placeholder="e.g. Psalm 91:1" /></Field>
          <Field label="Verse (KJV)"><textarea className="input" rows={3} value={manual.verse_text} onChange={(e) => setManual({ ...manual, verse_text: e.target.value })} /></Field>
          <ErrorNote error={add.error} />
          <button className="btn-primary" onClick={() => add.mutate()} disabled={add.isPending || !manual.reference || !manual.verse_text}>Make the card</button>
        </div>
        <div className="card overflow-x-auto">
          <h3 className="font-bold text-lg text-plum mb-2">Previous weeks</h3>
          {showEarlier && <table className="w-full"><tbody>
            {earlier.map((v) => (
              <tr key={v.id}><td className="td w-36">{fmtDate(v.week_of)}</td><td className="td">{v.series}</td><td className="td font-bold">{v.reference}</td><td className="td"><Status value={v.status} /></td></tr>
            ))}
          </tbody></table>}
          {earlier.length > 0 && <FoldButton open={showEarlier} onToggle={() => setShowEarlier(!showEarlier)} label="earlier verses" count={earlier.length} />}
          {history.data && earlier.length === 0 && <Empty>Earlier weeks' verses will be listed here.</Empty>}
        </div>
      </div>
    </Page>
  );
}

/** Pick where a verse goes now. Channels that already have it start unticked, so nothing is posted twice by accident. */
function SendVerse({ group, connected, pending, error, onClose, onSend }: { group: Group; connected: string[]; pending: boolean; error: unknown; onClose: () => void; onSend: (channels: string[]) => void }) {
  const sent = group.verse?.sent_channels ?? [];
  const [channels, setChannels] = useState(connected.filter((c) => !sent.includes(c)));
  return (
    <Modal title={`Send the ${group.name} verse now`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-sm">{group.verse!.reference}: “{group.verse!.verse_text}”</p>
        {connected.length === 0 ? <Empty>No channels are connected yet. <Link className="text-plum-500 font-bold" to="/connections">Connect one</Link></Empty>
          : <Checkboxes options={connected.map((c) => ({ key: c, label: channelName(c) + (sent.includes(c) ? " (already sent)" : "") }))} value={channels} onChange={setChannels} />}
        <p className="text-xs text-muted">Only connected channels are shown.</p>
        <ErrorNote error={error} />
        <button className="btn-primary" disabled={!channels.length || pending} onClick={() => onSend(channels)}><Send size={16} />{pending ? "Sending…" : "Send now"}</button>
      </div>
    </Modal>
  );
}
