import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Lock, Plus, Search, Trash2, UserX } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { useApp, useEditableLocations } from "../App";
import { Checkboxes, copy, Empty, ErrorNote, Field, fmtDate, fmtDateTime, Modal, Page, Status } from "../ui";

interface Member { id: string; name: string | null; phone_e164: string; lists: string[]; location_name: string | null; location_code: string | null; consent_at: string | null; consent_source: string | null; last_inbound_at: string | null; state: string; window_closes_at: string | null }

export default function MembersPage() {
  const { lookups, location } = useApp();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [adding, setAdding] = useState(false);
  const members = useQuery({
    queryKey: ["members", location, q, status],
    queryFn: () => api<Member[]>(`/api/members?${new URLSearchParams({ ...(location ? { location } : {}), ...(q ? { q } : {}), ...(status ? { status } : {}) })}`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["members"] });
  const optOut = useMutation({ mutationFn: (id: string) => api(`/api/members/${id}/opt-out`, { body: {} }), onSuccess: refresh });
  const erase = useMutation({ mutationFn: (id: string) => api(`/api/members/${id}`, { method: "DELETE" }), onSuccess: refresh });
  const loc = lookups.locations.find((l) => l.id === location) ?? lookups.locations.find((l) => l.kind === "hq")!;
  const joinUrl = `${lookups.publicBaseUrl}/join/${loc.code}`;
  const counts = (s: string) => members.data?.filter((m) => m.state === s).length ?? 0;

  return (
    <Page title="Members" subtitle="People who joined on WhatsApp. Active = tapped in the last 24 hours, so today's message reaches them free."
      actions={<>
        <button className="btn-outline" onClick={() => copy(joinUrl)} title={joinUrl}><Copy size={16} />Copy JOIN link for {loc.name}</button>
        <button className="btn-primary" onClick={() => setAdding(true)}><Plus size={16} />Add member</button>
      </>}>
      <div className="flex flex-wrap items-center gap-2">
        {[["", "All"], ["active", `Active (${counts("active")})`], ["lapsed", `Lapsed (${counts("lapsed")})`], ["opted_out", "Opted out"]].map(([k, label]) => (
          <button key={k} onClick={() => setStatus(k)} className={`chip px-3 py-1.5 text-sm ${status === k ? "bg-plum-500 text-white" : ""}`}>{label}</button>
        ))}
        <div className="relative ml-auto"><Search size={16} className="absolute left-3 top-2.5 text-muted" />
          <input className="input pl-9 w-64" placeholder="Search name or number" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <div className="card overflow-x-auto">
        <ErrorNote error={members.error ?? erase.error} />
        {members.data?.length === 0 ? <Empty>No members yet. Share the JOIN link in your WhatsApp groups and on a Sunday slide.</Empty> : (
          <table className="w-full">
            <thead><tr><th className="th">Name</th><th className="th">Number</th><th className="th">Location</th><th className="th">Lists</th><th className="th">WhatsApp</th><th className="th">Consent</th><th className="th"></th></tr></thead>
            <tbody>
              {members.data?.map((m) => (
                <tr key={m.id}>
                  <td className="td font-bold">{m.name ?? "–"}</td>
                  <td className="td font-mono text-xs">+{m.phone_e164}</td>
                  <td className="td">{m.location_name ?? "–"}</td>
                  <td className="td"><div className="flex flex-wrap gap-1">{m.lists.map((l) => <span key={l} className="chip">{lookups.lists.find((x) => x.key === l)?.name ?? l}</span>)}</div></td>
                  <td className="td"><Status value={m.state} />{m.state === "active" && <div className="text-[11px] text-muted">free until {fmtDateTime(m.window_closes_at)}</div>}</td>
                  <td className="td text-xs text-muted">{fmtDate(m.consent_at)}<br />{m.consent_source?.replace("_", " ")}</td>
                  <td className="td whitespace-nowrap">
                    {m.state !== "opted_out" && <button className="btn-outline px-2 py-1 mr-1" title="Stop messages" onClick={() => optOut.mutate(m.id)}><UserX size={14} /></button>}
                    <button className="btn-danger px-2 py-1" title="Erase all data (GDPR)" onClick={() => confirm(`Permanently erase ${m.name ?? "+" + m.phone_e164} and their prayer requests? This cannot be undone.`) && erase.mutate(m.id)}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="flex items-center gap-2 mt-4 rounded-xl bg-plum-50 p-3 text-sm"><Lock size={16} className="text-plum-500" />
          Only admins and pastors of each location can see these details. Faith is special-category data under UK GDPR: never download or share this list.</div>
      </div>
      {adding && <AddMember onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} />}
    </Page>
  );
}

function AddMember({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { lookups, location } = useApp();
  const locs = useEditableLocations("members").filter((l) => l.id);
  const [f, setF] = useState({ name: "", phone: "", location_id: locs.find((l) => l.id === location)?.id ?? locs[0]?.id ?? null, lists: ["everyone"], consent_confirmed: false });
  const save = useMutation({ mutationFn: () => api("/api/members", { body: f }), onSuccess: onSaved });
  return (
    <Modal title="Add a member" onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <p className="text-sm text-muted">Best practice: ask people to send <b>JOIN</b> themselves; it records their consent automatically. Use this form only when someone has agreed in person.</p>
        <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="WhatsApp number"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="07700 900123" required /></Field>
        <Field label="Location"><select className="input" value={f.location_id ?? ""} onChange={(e) => setF({ ...f, location_id: e.target.value })}>{locs.map((l) => <option key={l.id} value={l.id!}>{l.name}</option>)}</select></Field>
        <div><span className="label">Lists</span><Checkboxes options={lookups.lists.map((l) => ({ key: l.key, label: l.name }))} value={f.lists} onChange={(v) => setF({ ...f, lists: v })} /></div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={f.consent_confirmed} onChange={(e) => setF({ ...f, consent_confirmed: e.target.checked })} />
          This person has agreed to receive messages from Apostolic Faith Mission UK and knows they can reply STOP at any time.</label>
        <ErrorNote error={save.error} />
        <button className="btn-primary" disabled={!f.consent_confirmed || save.isPending}>Add member</button>
      </form>
    </Modal>
  );
}
