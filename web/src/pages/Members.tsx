import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, FileSpreadsheet, Lock, Plus, Search, Trash2, Upload, UserX } from "lucide-react";
import { useMemo, useState } from "react";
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
  const [importing, setImporting] = useState(false);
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
    <Page title="Members" subtitle="People who joined on WhatsApp. Active = wrote or tapped in the last 24 hours. Others are reached only if “Reach everyone” is on (Connections › WhatsApp)."
      actions={<>
        <button className="btn-outline" onClick={() => copy(joinUrl)} title={joinUrl}><Copy size={16} />Copy JOIN link for {loc.name}</button>
        <button className="btn-outline" onClick={() => setImporting(true)}><Upload size={16} />Import from Excel / CSV</button>
        <button className="btn-primary" onClick={() => setAdding(true)}><Plus size={16} />Add member</button>
      </>}>
      <div className="flex flex-wrap items-center gap-2">
        {[["", "All"], ["active", `Active (${counts("active")})`], ["lapsed", `Lapsed (${counts("lapsed")})`], ["opted_out", "Opted out"]].map(([k, label]) => (
          <button key={k} onClick={() => setStatus(k)} className={`chip px-3 py-1.5 text-sm ${status === k ? "bg-plum-500 text-white" : ""}`}>{label}</button>
        ))}
        <div className="relative w-full sm:w-auto sm:ml-auto"><Search size={16} className="absolute left-3 top-2.5 text-muted" />
          <input className="input pl-9 w-full sm:w-64" placeholder="Search name or number" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <div className="card overflow-x-auto">
        <ErrorNote error={members.error ?? erase.error} />
        {members.data?.length === 0 ? <Empty>No members yet. Share the JOIN link in your WhatsApp groups and on a Sunday slide.</Empty> : (
          <>
          <div className="md:hidden flex flex-col divide-y divide-plum-50">
            {members.data?.map((m) => (
              <div key={m.id} className="py-3 flex flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><div className="font-bold">{m.name ?? "–"}</div><div className="font-mono text-xs text-muted">+{m.phone_e164}</div></div>
                  <Status value={m.state} />
                </div>
                <div className="text-sm text-muted">{m.location_name ?? "–"} · consent {fmtDate(m.consent_at)}</div>
                <div className="flex flex-wrap gap-1">{m.lists.map((l) => <span key={l} className="chip">{lookups.lists.find((x) => x.key === l)?.name ?? l}</span>)}</div>
                <div className="flex gap-2 mt-1">
                  {m.state !== "opted_out" && <button className="btn-outline px-3 py-1" onClick={() => optOut.mutate(m.id)}><UserX size={14} />Stop messages</button>}
                  <button className="btn-danger px-3 py-1" onClick={() => confirm(`Permanently erase ${m.name ?? "+" + m.phone_e164} and their prayer requests? This cannot be undone.`) && erase.mutate(m.id)}><Trash2 size={14} />Erase</button>
                </div>
              </div>
            ))}
          </div>
          <table className="w-full hidden md:table">
            <thead><tr><th className="th">Name</th><th className="th">Number</th><th className="th">Location</th><th className="th">Lists</th><th className="th">WhatsApp</th><th className="th">Consent</th><th className="th"></th></tr></thead>
            <tbody>
              {members.data?.map((m) => (
                <tr key={m.id}>
                  <td className="td font-bold">{m.name ?? "–"}</td>
                  <td className="td font-mono text-xs">+{m.phone_e164}</td>
                  <td className="td">{m.location_name ?? "–"}</td>
                  <td className="td"><div className="flex flex-wrap gap-1">{m.lists.map((l) => <span key={l} className="chip">{lookups.lists.find((x) => x.key === l)?.name ?? l}</span>)}</div></td>
                  <td className="td"><Status value={m.state} />{m.state === "active" && <div className="text-[11px] text-muted">until {fmtDateTime(m.window_closes_at)}</div>}</td>
                  <td className="td text-xs text-muted">{fmtDate(m.consent_at)}<br />{m.consent_source?.replace("_", " ")}</td>
                  <td className="td whitespace-nowrap">
                    {m.state !== "opted_out" && <button className="btn-outline px-2 py-1 mr-1" title="Stop messages" onClick={() => optOut.mutate(m.id)}><UserX size={14} /></button>}
                    <button className="btn-danger px-2 py-1" title="Erase all data (GDPR)" onClick={() => confirm(`Permanently erase ${m.name ?? "+" + m.phone_e164} and their prayer requests? This cannot be undone.`) && erase.mutate(m.id)}><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </>
        )}
        <div className="flex items-center gap-2 mt-4 rounded-xl bg-plum-50 p-3 text-sm"><Lock size={16} className="text-plum-500" />
          Only admins and pastors of each location can see these details. Faith is special-category data under UK GDPR: never download or share this list.</div>
      </div>
      {importing && <ImportMembers onClose={() => { setImporting(false); refresh(); }} />}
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

// ---- import a contact list ---------------------------------------------------

interface Guess { hasHeader: boolean; name: number; first: number; last: number; phone: number; email: number }
interface ImportResult { added: number; updated: number; opted_out: number; duplicates: number; invalid: { row: number; phone: string; reason: string }[] }

const ACCEPT = ".xlsx,.xlsm,.csv,.tsv,.txt,.vcf,.xls";

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("Couldn't open that file"));
    r.readAsDataURL(file);
  });
}

function ImportMembers({ onClose }: { onClose: () => void }) {
  const { lookups, location } = useApp();
  const locs = useEditableLocations("members").filter((l) => l.id);
  const [file, setFile] = useState<File | null>(null);
  const [grid, setGrid] = useState<string[][] | null>(null);
  const [cols, setCols] = useState<Guess | null>(null);
  const [opts, setOpts] = useState({ location_id: locs.find((l) => l.id === location)?.id ?? locs[0]?.id ?? null, lists: ["everyone"], consent_confirmed: false });

  const read = useMutation({
    mutationFn: async (f: File) => {
      if (f.size > 10 * 1024 * 1024) throw new Error("That file is over 10 MB. Split it into smaller files.");
      return api<{ rows: string[][]; guess: Guess }>("/api/members/import/read", { body: { filename: f.name, data: await toBase64(f) } });
    },
    onSuccess: (d) => { setGrid(d.rows); setCols(d.guess); },
  });

  const width = grid?.[0]?.length ?? 0;
  const header = cols?.hasHeader && grid ? grid[0] : Array.from({ length: width }, (_, i) => `Column ${String.fromCharCode(65 + (i % 26))}`);
  const body = grid ? (cols?.hasHeader ? grid.slice(1) : grid) : [];
  const firstRow = cols?.hasHeader ? 2 : 1;
  const members = useMemo(() => !cols ? [] : body.map((r, i) => ({
    row: i + firstRow,
    name: (cols.name >= 0 ? r[cols.name] : [cols.first >= 0 ? r[cols.first] : "", cols.last >= 0 ? r[cols.last] : ""].join(" ")).trim(),
    phone: cols.phone >= 0 ? r[cols.phone] ?? "" : "",
    email: cols.email >= 0 ? r[cols.email] ?? "" : "",
  })).filter((m) => m.phone || m.name), [body, cols, firstRow]);

  const save = useMutation({ mutationFn: () => api<ImportResult>("/api/members/import", { body: { ...opts, members } }) });
  const pick = (f: File | undefined) => { if (!f) return; setFile(f); setGrid(null); setCols(null); save.reset(); read.mutate(f); };

  const ColumnSelect = ({ k, label, optional }: { k: keyof Omit<Guess, "hasHeader">; label: string; optional?: boolean }) => (
    <Field label={label}>
      <select className="input" value={cols![k]} onChange={(e) => setCols({ ...cols!, [k]: Number(e.target.value) })}>
        <option value={-1}>{optional ? "(none)" : "Choose a column"}</option>
        {header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
      </select>
    </Field>
  );

  if (save.data) {
    const r = save.data;
    return (
      <Modal title="Import finished" onClose={onClose}>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-xl bg-leaf-soft p-3"><div className="text-2xl font-bold text-leaf">{r.added}</div><div className="text-xs">new members</div></div>
            <div className="rounded-xl bg-plum-50 p-3"><div className="text-2xl font-bold text-plum">{r.updated}</div><div className="text-xs">already here, updated</div></div>
          </div>
          {r.opted_out > 0 && <p className="text-sm rounded-xl bg-gold-soft text-gold-dark p-3"><b>{r.opted_out}</b> skipped because they replied STOP before. They can rejoin by sending JOIN.</p>}
          {r.duplicates > 0 && <p className="text-sm text-muted">{r.duplicates} repeated numbers in the file were only added once.</p>}
          {r.invalid.length > 0 && (
            <div className="text-sm rounded-xl bg-rose-soft p-3">
              <b>{r.invalid.length} rows had no usable phone number:</b>
              <ul className="mt-1 max-h-40 overflow-auto">{r.invalid.slice(0, 100).map((x) => <li key={x.row}>Row {x.row}: {x.phone || "(empty)"} – {x.reason}</li>)}</ul>
            </div>
          )}
          <button className="btn-primary" onClick={onClose}>Done</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Import members from a file" onClose={onClose} wide>
      <div className="flex flex-col gap-4">
        <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-plum-100 bg-plum-50 p-6 text-center cursor-pointer hover:border-plum-500"
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
          <FileSpreadsheet size={28} className="text-plum-500" />
          <span className="font-bold">{file ? file.name : "Choose a file or drop it here"}</span>
          <span className="text-xs text-muted">Excel (.xlsx), CSV, tab-separated text, or phone contacts (.vcf). Up to 5,000 people.</span>
          <input type="file" accept={ACCEPT} className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
        </label>
        {read.isPending && <p className="text-sm text-muted">Reading the file…</p>}
        <ErrorNote error={read.error} />

        {grid && cols && (
          <>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cols.hasHeader} onChange={(e) => setCols({ ...cols, hasHeader: e.target.checked })} />The first row has column names</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <ColumnSelect k="phone" label="WhatsApp / mobile number" />
              <ColumnSelect k="name" label="Full name" optional />
              {cols.name < 0 && <><ColumnSelect k="first" label="First name" optional /><ColumnSelect k="last" label="Surname" optional /></>}
              <ColumnSelect k="email" label="Email" optional />
            </div>
            <div className="overflow-x-auto rounded-xl border-2 border-plum-50">
              <table className="w-full text-sm">
                <thead><tr><th className="th">Row</th><th className="th">Name</th><th className="th">Number</th><th className="th">Email</th></tr></thead>
                <tbody>{members.slice(0, 5).map((m) => <tr key={m.row}><td className="td text-muted">{m.row}</td><td className="td">{m.name || "–"}</td><td className="td font-mono text-xs">{m.phone || "–"}</td><td className="td">{m.email || "–"}</td></tr>)}</tbody>
              </table>
              <div className="px-3 py-2 text-xs text-muted">{members.length} people found{members.length > 5 ? "; first 5 shown" : ""}. Numbers without a country code are treated as UK.</div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Add them to location"><select className="input" value={opts.location_id ?? ""} onChange={(e) => setOpts({ ...opts, location_id: e.target.value })}>{locs.map((l) => <option key={l.id} value={l.id!}>{l.name}</option>)}</select></Field>
              <div><span className="label">Lists</span><Checkboxes options={lookups.lists.map((l) => ({ key: l.key, label: l.name }))} value={opts.lists} onChange={(v) => setOpts({ ...opts, lists: v })} /></div>
            </div>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={opts.consent_confirmed} onChange={(e) => setOpts({ ...opts, consent_confirmed: e.target.checked })} />
              Everyone on this list has agreed to receive messages from Apostolic Faith Mission UK and knows they can reply STOP at any time. People who replied STOP before will be skipped.</label>
            <ErrorNote error={save.error} />
            <button className="btn-primary" disabled={!opts.consent_confirmed || cols.phone < 0 || !members.length || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Importing…" : `Import ${members.length} people`}</button>
          </>
        )}
      </div>
    </Modal>
  );
}
