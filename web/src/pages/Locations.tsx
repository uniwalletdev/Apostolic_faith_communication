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
  const groups = ["hq", "church", "group", "european_group"];
  const refresh = () => { qc.invalidateQueries({ queryKey: ["locations"] }); qc.invalidateQueries({ queryKey: ["lookups"] }); };

  return (
    <Page title="Locations & modules" subtitle="Bexley HQ, churches, UK groups and European groups. Each location switches on the features it is ready for."
      actions={me.is_national_admin && <button className="btn-primary" onClick={() => setEdit({ kind: "group", country: "United Kingdom", timezone: "Europe/London", active: true })}><Plus size={16} />Add location</button>}>
      {groups.map((g) => {
        const rows = locs.data?.filter((l) => l.kind === g) ?? [];
        if (!rows.length) return null;
        return (
          <div key={g}>
            <h2 className="text-lg font-bold text-plum mb-2">{GROUP_TITLE[g] ?? KIND_LABEL[g]} <span className="chip ml-1">{rows.length}</span></h2>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {rows.map((l) => (
                <div key={l.id} className={`card flex flex-col gap-2 ${g === "hq" ? "bg-plum text-white" : ""} ${!l.active ? "opacity-60" : ""}`}>
                  <div className="flex justify-between items-start gap-2">
                    <div><div className="font-serif font-bold text-lg">{l.name}</div><div className={`text-xs ${g === "hq" ? "text-plum-100" : "text-muted"}`}>{l.address}</div></div>
                    <span className="chip font-mono">{l.code}</span>
                  </div>
                  {l.meeting_note && <div className="text-sm">{l.meeting_note}</div>}
                  <div className="flex flex-wrap gap-1">{l.modules.map((m) => <span key={m} className="chip text-[10px]">{lookups.modules.find((x) => x.key === m)?.name ?? m}</span>)}</div>
                  <div className={`text-xs ${g === "hq" ? "text-plum-100" : "text-muted"}`}>{l.member_count} members</div>
                  <div className="flex flex-wrap gap-2 mt-auto">
                    {can(me, "manage", l.id) && <button className={g === "hq" ? "btn-gold px-3 py-1" : "btn-outline px-3 py-1"} onClick={() => setMods(l)}>Modules</button>}
                    {can(me, "manage", l.id) && <button className={g === "hq" ? "btn-gold px-3 py-1" : "btn-outline px-3 py-1"} onClick={() => setEdit(l)}><Pencil size={14} /></button>}
                    <button className={g === "hq" ? "btn-gold px-3 py-1" : "btn-outline px-3 py-1"} title="Copy the JOIN link for posters and pinned messages" onClick={() => copy(`${lookups.publicBaseUrl}/join/${l.code}`)}><Copy size={14} />JOIN link</button>
                  </div>
                </div>
              ))}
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
    <Modal title={`Modules for ${loc.name}`} onClose={onClose} wide>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {lookups.modules.map((m) => (
          <button key={m.key} type="button" onClick={() => setOn({ ...on, [m.key]: !on[m.key] })}
            className={`text-left rounded-2xl border-2 p-4 flex items-center justify-between gap-3 ${on[m.key] ? "border-leaf bg-leaf-soft" : "border-plum-100"}`}>
            <div><div className="font-bold">{m.name}</div><div className="text-sm text-muted">{m.description}</div></div>
            <span className={`w-11 h-6 rounded-full relative shrink-0 ${on[m.key] ? "bg-leaf" : "bg-plum-100"}`}><span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${on[m.key] ? "left-5" : "left-0.5"}`} /></span>
          </button>
        ))}
      </div>
      <ErrorNote error={save.error} />
      <div className="flex justify-end mt-4"><button className="btn-primary" onClick={() => save.mutate()}>Save modules</button></div>
    </Modal>
  );
}
