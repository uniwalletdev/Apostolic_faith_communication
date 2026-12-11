import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { api, can } from "../api";
import { useApp } from "../App";
import { copy, ErrorNote, Field, KIND_LABEL, Modal, Page } from "../ui";

const GROUP_TITLE: Record<string, string> = { hq: "Headquarters", church: "Churches", group: "UK groups", european_group: "European groups" };

interface Loc { id: string; code: string; name: string; kind: string; address: string | null; email: string | null; phone: string | null; country: string; meeting_note: string | null; timezone: string; active: boolean; member_count: number; modules: string[] }

export default function LocationsPage() {
  const { me, lookups } = useApp();
  const qc = useQueryClient();
  const locs = useQuery({ queryKey: ["locations"], queryFn: () => api<Loc[]>("/api/locations") });
  const [edit, setEdit] = useState<Partial<Loc> | null>(null);
  const [mods, setMods] = useState<Loc | null>(null);
  const [find, setFind] = useState("");
  const groups = ["hq", "church", "group", "european_group"];
  const refresh = () => { qc.invalidateQueries({ queryKey: ["locations"] }); qc.invalidateQueries({ queryKey: ["lookups"] }); };

  return (
    <Page title="Locations" subtitle="Each location switches on the features it is ready for. Copy a JOIN link for posters and pinned messages."
      actions={me.is_national_admin && <button className="btn-primary" onClick={() => setEdit({ kind: "group", country: "United Kingdom", timezone: "Europe/London", active: true })}><Plus size={16} />Add location</button>}>
      <input className="input sm:w-72" placeholder="Find a location…" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a location" />
      {groups.map((g) => {
        const q = find.trim().toLowerCase();
        const rows = locs.data?.filter((l) => l.kind === g && (!q || `${l.name} ${l.code} ${l.address ?? ""}`.toLowerCase().includes(q))) ?? [];
        if (!rows.length) return null;
        return (
          <div key={g} className="card p-0 sm:p-0 overflow-hidden">
            <h2 className="font-bold text-plum px-3.5 sm:px-4 py-2 bg-plum-50/60 border-b border-plum-100 flex items-center gap-2">{GROUP_TITLE[g] ?? KIND_LABEL[g]} <span className="chip bg-white">{rows.length}</span></h2>
            <div className="divide-y divide-plum-50">
              {rows.map((l) => {
                const modNames = l.modules.map((m) => lookups.modules.find((x) => x.key === m)?.name ?? m);
                return (
                  <div key={l.id} className={`px-3.5 sm:px-4 py-2 flex flex-wrap md:flex-nowrap items-center gap-x-4 gap-y-1 ${!l.active ? "opacity-60" : ""}`}>
                    <div className="min-w-0 flex-1 basis-56">
                      <div className="flex items-center gap-2"><b className="truncate">{l.name}</b><span className="text-[10px] font-mono text-muted">{l.code}</span>{!l.active && <span className="chip text-[10px]">Inactive</span>}</div>
                      <div className="text-xs text-muted truncate">{[l.meeting_note, l.address].filter(Boolean).join(" · ")}</div>
                    </div>
                    <span className="text-xs text-muted whitespace-nowrap" title={modNames.join(", ")}>{l.modules.length} of {lookups.modules.length} features</span>
                    <span className="text-xs text-muted whitespace-nowrap w-20">{l.member_count} members</span>
                    <div className="flex gap-1.5 ml-auto">
                      {can(me, "manage", l.id) && <button className="btn-outline px-2.5 py-1" onClick={() => setMods(l)}>Features</button>}
                      {can(me, "manage", l.id) && <button className="btn-outline px-2 py-1" aria-label={`Edit ${l.name}`} title="Edit details" onClick={() => setEdit(l)}><Pencil size={14} /></button>}
                      <button className="btn-outline px-2 py-1" aria-label={`Copy JOIN link for ${l.name}`} title="Copy the JOIN link" onClick={() => copy(`${lookups.publicBaseUrl}/join/${l.code}`)}><Copy size={14} />JOIN</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {edit && <LocationEditor initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
      {mods && <ModulesEditor loc={mods} onClose={() => setMods(null)} onSaved={() => { setMods(null); refresh(); }} />}
    </Page>
  );
}

function LocationEditor({ initial, onClose, onSaved }: { initial: Partial<Loc>; onClose: () => void; onSaved: () => void }) {
  const { me } = useApp();
  const [f, setF] = useState({ code: initial.code ?? "", name: initial.name ?? "", kind: initial.kind ?? "group", address: initial.address ?? "", email: initial.email ?? "", phone: initial.phone ?? "", country: initial.country ?? "United Kingdom", meeting_note: initial.meeting_note ?? "", timezone: initial.timezone ?? "Europe/London", active: initial.active ?? true });
  const save = useMutation({
    mutationFn: () => {
      const body = me.is_national_admin ? f : (({ code, kind, ...rest }) => rest)(f);
      return api(initial.id ? `/api/locations/${initial.id}` : "/api/locations", { method: initial.id ? "PATCH" : "POST", body });
    },
    onSuccess: onSaved,
  });
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Modal title={initial.id ? `Edit ${initial.name}` : "Add location"} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="col-span-2"><Field label="Name"><input className="input" value={f.name} onChange={(e) => set("name", e.target.value)} required /></Field></div>
        <Field label="Code (for JOIN)" hint="Capital letters, e.g. LUTON"><input className="input font-mono" value={f.code} onChange={(e) => set("code", e.target.value.toUpperCase())} disabled={!me.is_national_admin} required /></Field>
        <Field label="Type"><select className="input" value={f.kind} onChange={(e) => set("kind", e.target.value)} disabled={!me.is_national_admin}>
          {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <div className="col-span-2"><Field label="Address"><input className="input" value={f.address} onChange={(e) => set("address", e.target.value)} /></Field></div>
        <Field label="Email"><input className="input" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
        <Field label="Phone"><input className="input" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
        <Field label="Meeting times"><input className="input" value={f.meeting_note} onChange={(e) => set("meeting_note", e.target.value)} placeholder="Sundays 10:30am" /></Field>
        <Field label="Country"><input className="input" value={f.country} onChange={(e) => set("country", e.target.value)} /></Field>
        <Field label="Time zone"><select className="input" value={f.timezone} onChange={(e) => set("timezone", e.target.value)}>
          {["Europe/London", "Europe/Dublin", "Europe/Paris", "Europe/Berlin", "Europe/Madrid"].map((t) => <option key={t}>{t}</option>)}</select></Field>
        <label className="flex items-center gap-2 text-sm mt-6"><input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} />Active</label>
        <div className="col-span-2"><ErrorNote error={save.error} /></div>
        <div className="col-span-2 flex justify-end"><button className="btn-primary" disabled={save.isPending}>Save</button></div>
      </form>
    </Modal>
  );
}

function ModulesEditor({ loc, onClose, onSaved }: { loc: Loc; onClose: () => void; onSaved: () => void }) {
  const { lookups } = useApp();
  const [on, setOn] = useState<Record<string, boolean>>(Object.fromEntries(lookups.modules.map((m) => [m.key, loc.modules.includes(m.key)])));
  const save = useMutation({ mutationFn: () => api(`/api/locations/${loc.id}/modules`, { method: "PUT", body: on }), onSuccess: onSaved });
  return (
    <Modal title={`Features for ${loc.name}`} onClose={onClose} wide>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {lookups.modules.map((m) => (
          <button key={m.key} type="button" onClick={() => setOn({ ...on, [m.key]: !on[m.key] })}
            className={`text-left rounded-xl border-2 p-3 flex items-center justify-between gap-3 ${on[m.key] ? "border-leaf bg-leaf-soft" : "border-plum-100"}`}>
            <div><div className="font-bold">{m.name}</div><div className="text-sm text-muted">{m.description}</div></div>
            <span className={`w-11 h-6 rounded-full relative shrink-0 ${on[m.key] ? "bg-leaf" : "bg-plum-100"}`}><span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${on[m.key] ? "left-5" : "left-0.5"}`} /></span>
          </button>
        ))}
      </div>
      <ErrorNote error={save.error} />
      <div className="flex justify-end mt-4"><button className="btn-primary" onClick={() => save.mutate()}>Save features</button></div>
    </Modal>
  );
}
