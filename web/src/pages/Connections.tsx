import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, KeyRound, Plug, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, type ChannelInfo } from "../api";
import { useApp, useEditableLocations } from "../App";
import { copy, ErrorNote, Field, fmtDateTime, Modal, Page, Status } from "../ui";

interface Conn { id: string; location_id: string | null; channel: string; label: string | null; config: Record<string, string>; secrets: Record<string, string>; status: string; last_checked_at: string | null; last_error: string | null }

export default function ConnectionsPage() {
  const { lookups, location } = useApp();
  const qc = useQueryClient();
  const scopes = useEditableLocations("manage");
  const [scope, setScope] = useState<string | null>(scopes.find((s) => s.id === location)?.id ?? scopes[0]?.id ?? null);
  const conns = useQuery({ queryKey: ["connections"], queryFn: () => api<Conn[]>("/api/connections") });
  const [editing, setEditing] = useState<ChannelInfo | null>(null);
  const [testMsg, setTestMsg] = useState<Record<string, { ok: boolean; message: string }>>({});
  const test = useMutation({ mutationFn: (id: string) => api<{ ok: boolean; message: string }>(`/api/connections/${id}/test`, { body: {} }), onSuccess: (r, id) => { setTestMsg({ ...testMsg, [id]: r }); qc.invalidateQueries({ queryKey: ["connections"] }); } });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/connections/${id}`, { method: "DELETE" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["connections"] }) });
  const inScope = (ch: string) => conns.data?.find((c) => c.channel === ch && c.location_id === scope);
  const national = (ch: string) => conns.data?.find((c) => c.channel === ch && c.location_id === null);

  return (
    <Page title="Connections" subtitle="Link each account once. Secrets are encrypted and never shown again; the church owns every account.">
      <div className="flex items-center gap-3">
        <span className="label mb-0">Accounts for</span>
        <select className="input w-80" value={scope ?? ""} onChange={(e) => setScope(e.target.value || null)}>
          {scopes.map((s) => <option key={s.id ?? "n"} value={s.id ?? ""}>{s.id ? s.name : "National / shared (used by every location without its own)"}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {lookups.channels.map((ch) => {
          const c = inScope(ch.key);
          const inherited = !c && scope !== null ? national(ch.key) : undefined;
          return (
            <div key={ch.key} className="card flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="font-bold text-lg flex items-center gap-2"><Plug size={18} className="text-plum-500" />{ch.label}</div>
                {ch.assisted ? <span className="chip bg-gold-soft text-gold-dark">Volunteer posts</span> : c ? <Status value={c.status} /> : inherited ? <span className="chip bg-leaf-soft text-leaf">Uses national</span> : <Status value="not_connected" />}
              </div>
              {c && Object.entries(c.config).map(([k, v]) => <div key={k} className="text-xs text-muted"><b>{ch.configFields.find((f) => f.key === k)?.label ?? k}:</b> {v}</div>)}
              {c && Object.entries(c.secrets).map(([k, v]) => <div key={k} className="text-xs text-muted flex items-center gap-1"><KeyRound size={11} />{ch.secretFields.find((f) => f.key === k)?.label ?? k}: {v}</div>)}
              {c?.last_error && <div className="text-xs text-rose">{c.last_error}</div>}
              {c && testMsg[c.id] && <div className={`text-xs font-bold ${testMsg[c.id].ok ? "text-leaf" : "text-rose"}`}>{testMsg[c.id].message}</div>}
              {ch.assisted && <p className="text-sm text-muted">{ch.howToConnect}</p>}
              {!ch.assisted && (
                <div className="flex flex-wrap gap-2 mt-auto">
                  <button className="btn-primary px-3 py-1" onClick={() => setEditing(ch)}>{c ? "Update" : "Connect"}</button>
                  {c && <button className="btn-outline px-3 py-1" onClick={() => test.mutate(c.id)} disabled={test.isPending}><CheckCircle2 size={14} />Test</button>}
                  {c && <button className="btn-danger px-3 py-1" onClick={() => confirm(`Disconnect ${ch.label}?`) && remove.mutate(c.id)}><Trash2 size={14} /></button>}
                </div>
              )}
              {c?.last_checked_at && <div className="text-[11px] text-muted">Checked {fmtDateTime(c.last_checked_at)}</div>}
            </div>
          );
        })}
      </div>
      {editing && <ConnectionForm channel={editing} scope={scope} existing={inScope(editing.key)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); qc.invalidateQueries({ queryKey: ["connections"] }); }} />}
    </Page>
  );
}

function ConnectionForm({ channel, scope, existing, onClose, onSaved }: { channel: ChannelInfo; scope: string | null; existing?: Conn; onClose: () => void; onSaved: () => void }) {
  const { lookups } = useApp();
  const [config, setConfig] = useState<Record<string, string>>(existing?.config ?? {});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const save = useMutation({ mutationFn: () => api("/api/connections", { method: "PUT", body: { location_id: scope, channel: channel.key, config, secrets } }), onSuccess: onSaved });
  const webhook = `${lookups.apiBaseUrl}/webhooks/whatsapp`;
  return (
    <Modal title={`Connect ${channel.label}`} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <p className="text-sm bg-plum-50 rounded-xl p-3">{channel.howToConnect}</p>
        {channel.key === "whatsapp" && (
          <div className="text-sm rounded-xl bg-gold-soft p-3">Webhook URL for the Meta app: <code className="font-bold break-all">{webhook}</code>
            <button type="button" className="ml-2 text-plum-500" onClick={() => copy(webhook)}><Copy size={14} /></button>
            <div className="text-xs mt-1">Subscribe the webhook to <b>messages</b>. Use the same verify token you enter below.</div></div>
        )}
        {channel.configFields.map((f) => (
          <Field key={f.key} label={f.label} hint={f.help}><input className="input" value={config[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })} /></Field>
        ))}
        {channel.secretFields.map((f) => (
          <Field key={f.key} label={f.label} hint={existing?.secrets[f.key] ? `Saved (${existing.secrets[f.key]}). Leave blank to keep it.` : undefined}>
            <input className="input font-mono" type="password" autoComplete="off" value={secrets[f.key] ?? ""} onChange={(e) => setSecrets({ ...secrets, [f.key]: e.target.value })} />
          </Field>
        ))}
        <ErrorNote error={save.error} />
        <button className="btn-primary" disabled={save.isPending}>Save connection</button>
      </form>
    </Modal>
  );
}
