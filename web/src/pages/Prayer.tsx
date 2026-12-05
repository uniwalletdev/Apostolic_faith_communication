import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { Empty, fmtDateTime, Page, Status } from "../ui";

interface Req { id: string; request: string; status: string; created_at: string; member_name: string | null; phone_e164: string | null; location_name: string | null }

export default function PrayerPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("new");
  const list = useQuery({ queryKey: ["prayer", status], queryFn: () => api<Req[]>(`/api/prayer-requests${status ? `?status=${status}` : ""}`) });
  const update = useMutation({ mutationFn: (v: { id: string; status: string }) => api(`/api/prayer-requests/${v.id}`, { method: "PATCH", body: { status: v.status } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["prayer"] }); qc.invalidateQueries({ queryKey: ["dashboard"] }); } });

  return (
    <Page title="Prayer requests" subtitle={<span className="flex items-center gap-1"><Lock size={14} />Private: only pastors and admins of each location see these. Members send PRAY followed by their request on WhatsApp.</span>}>
      <div className="flex gap-2">{[["new", "New"], ["prayed", "Prayed"], ["closed", "Closed"], ["", "All"]].map(([k, l]) => (
        <button key={k} onClick={() => setStatus(k)} className={`chip px-3 py-1.5 text-sm ${status === k ? "bg-plum-500 text-white" : ""}`}>{l}</button>))}</div>
      {list.data?.length === 0 && <div className="card"><Empty>No prayer requests here.</Empty></div>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {list.data?.map((r) => (
          <div key={r.id} className="card flex flex-col gap-2">
            <div className="flex justify-between items-center"><span className="text-sm text-muted">{fmtDateTime(r.created_at)} · {r.location_name ?? "No location"}</span><Status value={r.status} /></div>
            <p className="font-serif text-lg">{r.request}</p>
            <div className="text-sm"><b>{r.member_name ?? "Member"}</b>{r.phone_e164 && <span className="text-muted"> · +{r.phone_e164}</span>}</div>
            <div className="flex gap-2 mt-1">
              {r.status !== "prayed" && <button className="btn-green px-3 py-1" onClick={() => update.mutate({ id: r.id, status: "prayed" })}>Mark as prayed for</button>}
              {r.status !== "closed" && <button className="btn-outline px-3 py-1" onClick={() => update.mutate({ id: r.id, status: "closed" })}>Close</button>}
            </div>
          </div>
        ))}
      </div>
    </Page>
  );
}
