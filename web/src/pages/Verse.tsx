import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check, Download, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { useApp } from "../App";
import { Empty, ErrorNote, Field, fmtDate, Page, Status } from "../ui";

interface Verse { id: string; week_of: string; series: string; reference: string; verse_text: string; lesson_title: string | null; source_url: string | null; status: string; image_id: string | null }

export default function VersePage() {
  const { me } = useApp();
  const qc = useQueryClient();
  const verses = useQuery({ queryKey: ["verses"], queryFn: () => api<Verse[]>("/api/verses") });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["verses"] }); qc.invalidateQueries({ queryKey: ["dashboard"] }); };
  const importNow = useMutation({ mutationFn: () => api<{ imported: boolean }>("/api/verses/import", { body: {} }), onSuccess: refresh });
  const approve = useMutation({ mutationFn: (id: string) => api(`/api/verses/${id}/approve`, { body: {} }), onSuccess: refresh });
  const reject = useMutation({ mutationFn: (id: string) => api(`/api/verses/${id}/reject`, { body: {} }), onSuccess: refresh });
  const [manual, setManual] = useState({ reference: "", verse_text: "" });
  const add = useMutation({ mutationFn: () => api("/api/verses", { body: manual }), onSuccess: () => { setManual({ reference: "", verse_text: "" }); refresh(); } });
  const current = verses.data?.[0];

  return (
    <Page title="Memory verse"
      subtitle="Each week the Key Verse is taken from the Sunday School lesson on apostolicfaith.org.uk, made into a card, and posted everywhere once approved."
      actions={<button className="btn-outline" onClick={() => importNow.mutate()} disabled={importNow.isPending}><RefreshCw size={16} />{importNow.isPending ? "Checking…" : "Check for this week's verse"}</button>}>
      {importNow.data && !importNow.data.imported && <div className="rounded-xl bg-plum-100 px-4 py-3 text-sm">Nothing new found: this week's verse is already here, or the lesson isn't published yet.</div>}
      <ErrorNote error={importNow.error ?? approve.error ?? reject.error} />
      <div className="grid grid-cols-1 xl:grid-cols-[1.3fr_1fr] gap-4">
        <div className="card">
          {!current ? <Empty>No verse yet. Click “Check for this week's verse”, or add one by hand.</Empty> : (
            <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] gap-5 items-start">
              {current.image_id && <img src={`/media/${current.image_id}`} alt={`Memory verse card: ${current.reference}`} className="rounded-2xl w-full shadow-card" />}
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2"><Status value={current.status} /><span className="text-sm text-muted">Week of {fmtDate(current.week_of)} · {current.series}</span></div>
                <div className="font-serif text-2xl font-bold text-plum">{current.reference}</div>
                <p className="font-serif text-lg leading-relaxed">“{current.verse_text}”</p>
                {current.source_url && <a href={current.source_url} target="_blank" rel="noreferrer" className="text-sm text-plum-500 font-bold">From: {current.lesson_title ?? "Sunday School lesson"}</a>}
                <div className="flex flex-wrap gap-2 mt-2">
                  {current.status === "suggested" && <>
                    <button className="btn-green" onClick={() => approve.mutate(current.id)}><Check size={16} />Approve and schedule</button>
                    <button className="btn-danger" onClick={() => reject.mutate(current.id)}><X size={16} />Reject</button>
                  </>}
                  {current.image_id && <a className="btn-outline" href={`/media/${current.image_id}`} download={`memory-verse-${current.week_of}.png`}><Download size={16} />Download card</a>}
                </div>
                {current.status === "suggested" && <p className="text-xs text-muted">Approving schedules the card for the time set in Settings (Monday 7am by default) on WhatsApp, Facebook, Instagram, website and Telegram.</p>}
              </div>
            </div>
          )}
        </div>
        <div className="card flex flex-col gap-3">
          <h3 className="font-bold text-lg text-plum flex items-center gap-2"><BookOpen size={18} />Add a verse by hand</h3>
          <p className="text-sm text-muted">For special weeks (Camp Meeting, Easter, Christmas) or a different series.</p>
          {me && <>
            <Field label="Reference"><input className="input" value={manual.reference} onChange={(e) => setManual({ ...manual, reference: e.target.value })} placeholder="e.g. Psalm 91:1" /></Field>
            <Field label="Verse (KJV)"><textarea className="input" rows={4} value={manual.verse_text} onChange={(e) => setManual({ ...manual, verse_text: e.target.value })} /></Field>
            <ErrorNote error={add.error} />
            <button className="btn-primary" onClick={() => add.mutate()} disabled={add.isPending || !manual.reference || !manual.verse_text}>Make the card</button>
          </>}
        </div>
      </div>
      <div className="card overflow-x-auto">
        <h3 className="font-bold text-lg text-plum mb-2">Previous weeks</h3>
        <table className="w-full"><tbody>
          {verses.data?.slice(1).map((v) => (
            <tr key={v.id}><td className="td w-40">{fmtDate(v.week_of)}</td><td className="td font-bold">{v.reference}</td><td className="td text-muted">{v.verse_text.slice(0, 90)}…</td><td className="td"><Status value={v.status} /></td></tr>
          ))}
        </tbody></table>
      </div>
    </Page>
  );
}
