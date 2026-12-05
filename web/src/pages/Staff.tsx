import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { useApp } from "../App";
import { ErrorNote, Field, fmtDateTime, Modal, Page } from "../ui";

interface User { id: string; email: string; name: string | null; is_national_admin: boolean; active: boolean; last_login_at: string | null; roles: { location_id: string; role: string }[] }
const ROLE_LABEL: Record<string, string> = { location_admin: "Location admin", pastor: "Pastor / leader", media: "Media volunteer" };
const ROLE_HELP: Record<string, string> = {
  location_admin: "Everything for their location: schedule, posts, members, modules and connections",
  pastor: "Approves posts, sees members and prayer requests",
  media: "Adds events and writes posts (sent for approval). No access to members",
};

export default function StaffPage() {
  const { lookups } = useApp();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<User[]>("/api/users") });
  const [edit, setEdit] = useState<Partial<User> | null>(null);
  const name = (id: string) => lookups.locations.find((l) => l.id === id)?.name ?? "";

  return (
    <Page title="Staff & roles" subtitle="Staff sign in with their @apostolicfaith.org.uk Microsoft account. Give each person only the access they need."
      actions={<button className="btn-primary" onClick={() => setEdit({ roles: [], active: true })}><Plus size={16} />Add person</button>}>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {Object.entries(ROLE_LABEL).map(([k, v]) => <div key={k} className="card py-3"><div className="font-bold">{v}</div><div className="text-sm text-muted">{ROLE_HELP[k]}</div></div>)}
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead><tr><th className="th">Person</th><th className="th">Access</th><th className="th">Last sign-in</th><th className="th"></th></tr></thead>
          <tbody>
            {users.data?.map((u) => (
              <tr key={u.id} className={u.active ? "" : "opacity-50"}>
                <td className="td"><div className="font-bold">{u.name ?? "–"}</div><div className="text-xs text-muted">{u.email}</div></td>
                <td className="td"><div className="flex flex-wrap gap-1">
                  {u.is_national_admin && <span className="chip bg-plum-500 text-white">National admin</span>}
                  {u.roles.map((r, i) => <span key={i} className="chip">{ROLE_LABEL[r.role]} · {name(r.location_id)}</span>)}
                  {!u.active && <span className="chip">Disabled</span>}
                </div></td>
                <td className="td text-sm">{fmtDateTime(u.last_login_at)}</td>
                <td className="td"><button className="btn-outline px-3 py-1" onClick={() => setEdit(u)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <UserEditor initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); qc.invalidateQueries({ queryKey: ["users"] }); }} />}
    </Page>
  );
}

function UserEditor({ initial, onClose, onSaved }: { initial: Partial<User>; onClose: () => void; onSaved: () => void }) {
  const { lookups } = useApp();
  const [f, setF] = useState({ email: initial.email ?? "", name: initial.name ?? "", is_national_admin: initial.is_national_admin ?? false, active: initial.active ?? true, roles: initial.roles ?? [] });
  const save = useMutation({ mutationFn: () => api("/api/users", { body: f }), onSuccess: onSaved });
  return (
    <Modal title={initial.id ? "Edit access" : "Add a person"} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Church email"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} disabled={!!initial.id} placeholder="name@apostolicfaith.org.uk" required /></Field>
        <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_national_admin} onChange={(e) => setF({ ...f, is_national_admin: e.target.checked })} />National admin (everything, every location)</label>
        <div>
          <span className="label">Roles at locations</span>
          {f.roles.map((r, i) => (
            <div key={i} className="flex gap-2 mb-2">
              <select className="input" value={r.location_id} onChange={(e) => setF({ ...f, roles: f.roles.map((x, j) => j === i ? { ...x, location_id: e.target.value } : x) })}>
                {lookups.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
              <select className="input" value={r.role} onChange={(e) => setF({ ...f, roles: f.roles.map((x, j) => j === i ? { ...x, role: e.target.value } : x) })}>
                {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <button type="button" className="btn-danger px-2" onClick={() => setF({ ...f, roles: f.roles.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
            </div>
          ))}
          <button type="button" className="btn-outline px-3 py-1" onClick={() => setF({ ...f, roles: [...f.roles, { location_id: lookups.locations[0].id, role: "media" }] })}><Plus size={14} />Add role</button>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Can sign in (untick when someone leaves)</label>
        <ErrorNote error={save.error} />
        <button className="btn-primary" disabled={save.isPending}>Save</button>
      </form>
    </Modal>
  );
}
