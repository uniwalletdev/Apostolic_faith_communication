import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, BookOpen, CalendarDays, HandHeart, Inbox, Megaphone, MessageCircle, UserPlus } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { locName, useApp } from "../App";
import { Empty, fmtDateTime, Page, Status } from "../ui";

interface Dash {
  members: { total: number; active: number; newThisWeek: number };
  pendingApprovals: number; manualTasks: number; failedDeliveries: number; newPrayerRequests: number;
  upcoming: { event_id: string; title: string; location_id: string | null; start: string; channels: string[] }[];
  versesToApprove?: number;
  verse: { id: string; reference: string; verse_text: string; status: string; image_id: string | null } | null;
  recent: { id: string; title: string; status: string; publish_at: string | null; channels: string[]; source: string }[];
}

function Stat({ n, label, sub, icon, color }: { n: number | string; label: string; sub?: string; icon: React.ReactNode; color: string }) {
  return (
    <div className="card flex items-start justify-between gap-2 p-4 sm:p-5">
      <div className="min-w-0">
        <div className="font-serif text-3xl sm:text-4xl font-bold text-plum-500 leading-none">{n}</div>
        <div className="font-bold mt-2 text-sm sm:text-base leading-snug">{label}</div>
        {sub && <div className="text-xs sm:text-sm text-leaf mt-1">{sub}</div>}
      </div>
      <div className={`w-9 h-9 sm:w-11 sm:h-11 rounded-full flex items-center justify-center text-white shrink-0 ${color}`}>{icon}</div>
    </div>
  );
}

export default function OverviewPage() {
  const { me, lookups, location } = useApp();
  const q = useQuery({ queryKey: ["dashboard", location], queryFn: () => api<Dash>(`/api/dashboard${location ? `?location=${location}` : ""}`) });
  const d = q.data;
  const hello = new Date().getHours() < 12 ? "Good morning" : new Date().getHours() < 18 ? "Good afternoon" : "Good evening";
  const todo = d ? [
    d.pendingApprovals && { to: "/posts", n: d.pendingApprovals, text: "posts waiting for approval", icon: <Megaphone size={18} /> },
    d.manualTasks && { to: "/outbox", n: d.manualTasks, text: "posts for a volunteer to put up by hand", icon: <Inbox size={18} /> },
    d.failedDeliveries && { to: "/outbox", n: d.failedDeliveries, text: "deliveries failed — check the Outbox", icon: <AlertTriangle size={18} /> },
    d.newPrayerRequests && { to: "/prayer", n: d.newPrayerRequests, text: "new prayer requests", icon: <HandHeart size={18} /> },
    (d.versesToApprove ?? 0) > 0 && { to: "/memory-verse", n: d.versesToApprove, text: d.versesToApprove === 1 ? "memory verse ready to approve" : "memory verses ready to approve (one per age group)", icon: <BookOpen size={18} /> },
  ].filter(Boolean) as { to: string; n: number; text: string; icon: React.ReactNode }[] : [];

  return (
    <Page title={`${hello}, ${(me.name ?? me.email).split(/[ .@]/)[0]}`} subtitle={`${locName(lookups, location)} · reminders and posts go out on time by themselves`}>
      {d && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
            <Stat n={d.members.active} label="On daily WhatsApp" sub="tapped in the last 24 hours" icon={<MessageCircle size={20} />} color="bg-leaf" />
            <Stat n={d.members.total} label="Members who joined" sub={`+${d.members.newThisWeek} this week`} icon={<UserPlus size={20} />} color="bg-plum-500" />
            <Stat n={d.upcoming.length} label="Meetings in the next 7 days" icon={<CalendarDays size={20} />} color="bg-[#0B8A8F]" />
            <Stat n={d.pendingApprovals + d.manualTasks} label="Things waiting for you" icon={<Inbox size={20} />} color="bg-gold" />
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-[1.2fr_1fr] gap-4">
            <div className="flex flex-col gap-4">
              {todo.length > 0 && (
                <div className="card bg-plum text-white">
                  <h3 className="font-bold text-lg mb-2">Waiting for you</h3>
                  {todo.map((t) => (
                    <Link key={t.text} to={t.to} className="flex items-center justify-between py-2 border-b border-plum-600 last:border-0 hover:text-gold">
                      <span className="flex items-center gap-2"><b className="text-gold">{t.n}</b> {t.text}</span><ArrowRight size={16} />
                    </Link>
                  ))}
                </div>
              )}
              <div className="card">
                <h3 className="font-bold text-lg text-plum mb-3">Coming up</h3>
                {d.upcoming.length === 0 ? <Empty>No meetings in the next week. <Link className="text-plum-500 font-bold" to="/schedule">Add one</Link></Empty> :
                  d.upcoming.map((u, i) => (
                    <div key={i} className="flex items-center gap-4 py-2 border-b border-plum-50 last:border-0">
                      <div className="w-24 sm:w-36 shrink-0 text-sm font-bold text-plum-500">{fmtDateTime(u.start)}</div>
                      <div className="flex-1"><div className="font-bold">{u.title}</div><div className="text-xs text-muted">{locName(lookups, u.location_id)}</div></div>
                      <div className="hidden md:flex gap-1">{u.channels.map((c) => <span key={c} className="chip">{c}</span>)}</div>
                    </div>
                  ))}
              </div>
            </div>
            <div className="flex flex-col gap-4">
              {d.verse && (
                <Link to="/memory-verse" className="card flex gap-4 items-center hover:ring-2 hover:ring-gold">
                  {d.verse.image_id && <img src={`/media/${d.verse.image_id}`} alt="" className="w-20 h-20 sm:w-28 sm:h-28 rounded-xl shrink-0" />}
                  <div><div className="label">Memory verse</div><div className="font-serif font-bold text-plum">{d.verse.reference}</div>
                    <div className="text-sm text-muted line-clamp-3">{d.verse.verse_text}</div><div className="mt-1"><Status value={d.verse.status} /></div></div>
                </Link>
              )}
              <div className="card">
                <h3 className="font-bold text-lg text-plum mb-3">Recent posts</h3>
                {d.recent.length === 0 ? <Empty>Nothing posted yet.</Empty> : d.recent.map((p) => (
                  <div key={p.id} className="flex items-center justify-between py-2 border-b border-plum-50 last:border-0 gap-3">
                    <div className="min-w-0"><div className="font-bold truncate">{p.title}</div><div className="text-xs text-muted">{fmtDateTime(p.publish_at)} · {p.channels.join(", ")}</div></div>
                    <Status value={p.status} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </Page>
  );
}

