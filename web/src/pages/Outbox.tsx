import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download } from "lucide-react";
import { api } from "../api";
import { Empty, ErrorNote, Page, Status, copy } from "../ui";

interface Item { id: string; post_id: string; channel: string; status: string; detail: string | null; last_error: string | null; title: string; body: string; link_url: string | null; image_id: string | null; video_file_id: string | null }

const OPEN: Record<string, string> = {
  tiktok: "https://www.tiktok.com/upload", youtube: "https://studio.youtube.com", instagram: "https://www.instagram.com/",
  facebook: "https://business.facebook.com/latest/composer", x: "https://x.com/compose/post", website: "https://apostolicfaith.org.uk/wp-admin/post-new.php",
  whatsapp: "https://web.whatsapp.com", telegram: "https://web.telegram.org", email: "https://outlook.office.com/mail/",
};

export default function OutboxPage() {
  const qc = useQueryClient();
  const items = useQuery({ queryKey: ["outbox"], queryFn: () => api<Item[]>("/api/outbox") });
  const done = useMutation({ mutationFn: (id: string) => api(`/api/deliveries/${id}/mark-posted`, { body: {} }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["outbox"] }); qc.invalidateQueries({ queryKey: ["dashboard"] }); } });

  return (
    <Page title="Outbox" subtitle="Posts a volunteer needs to put up by hand (platforms not yet connected or approved), and anything that failed.">
      <ErrorNote error={done.error} />
      {items.data?.length === 0 && <div className="card"><Empty>All clear. Nothing waiting. 🙏</Empty></div>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {items.data?.map((i) => {
          const text = [i.title, i.body, i.channel === "instagram" || i.channel === "tiktok" ? (i.link_url ? "Full details: link in bio" : "") : i.link_url ?? ""].filter(Boolean).join("\n\n");
          return (
            <div key={i.id} className="card flex flex-col sm:flex-row gap-4">
              {i.image_id && <img src={`/media/${i.image_id}`} alt="" className="w-full sm:w-28 h-40 sm:h-28 rounded-xl object-cover shrink-0" />}
              <div className="flex-1 min-w-0 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2"><span className="chip bg-plum-500 text-white uppercase">{i.channel}</span><Status value={i.status} /></div>
                <div className="font-bold">{i.title}</div>
                <div className="text-xs text-muted">{i.status === "failed" ? i.last_error ?? i.detail : i.detail}</div>
                <div className="flex flex-wrap gap-2 mt-auto">
                  <button className="btn-outline px-3 py-1" onClick={() => copy(text)}><Copy size={14} />Copy caption</button>
                  {i.video_file_id && <a className="btn-outline px-3 py-1" href={`/files/${i.video_file_id}.mp4`} download><Download size={14} />Video</a>}
                  {i.image_id && !i.video_file_id && <a className="btn-outline px-3 py-1" href={`/media/${i.image_id}`} download><Download size={14} />Image</a>}
                  {OPEN[i.channel] && <a className="btn-outline px-3 py-1" href={OPEN[i.channel]} target="_blank" rel="noreferrer">Open {i.channel}</a>}
                  {i.status === "manual" && <button className="btn-green px-3 py-1" onClick={() => done.mutate(i.id)}><Check size={14} />Mark as posted</button>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Page>
  );
}
