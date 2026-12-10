import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  BookOpen, CalendarDays, Church, Film, HandHeart, Home, Inbox, LogOut, Megaphone, Menu, Plug, Settings, UserCog, Users, X,
} from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { api, can, type Lookups, type Me } from "./api";
import ConnectionsPage from "./pages/Connections";
import LocationsPage from "./pages/Locations";
import LoginPage from "./pages/Login";
import MembersPage from "./pages/Members";
import OutboxPage from "./pages/Outbox";
import OverviewPage from "./pages/Overview";
import PostsPage from "./pages/Posts";
import PrayerPage from "./pages/Prayer";
import SchedulePage from "./pages/Schedule";
import SermonDetailPage from "./pages/SermonDetail";
import SermonsPage from "./pages/Sermons";
import SettingsPage from "./pages/Settings";
import StaffPage from "./pages/Staff";
import VersePage from "./pages/Verse";

const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

interface Ctx { me: Me; lookups: Lookups; location: string | null; setLocation: (id: string | null) => void }
const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => useContext(AppCtx)!;

export default function App() {
  return (
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/*" element={<Shell />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

function Shell() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me") });
  const lookups = useQuery({ queryKey: ["lookups"], queryFn: () => api<Lookups>("/api/lookups"), enabled: me.isSuccess });
  const [location, setLocationState] = useState<string | null>(() => {
    try { return localStorage.getItem("afm.location") || null; } catch { return null; }
  });
  const setLocation = (id: string | null) => {
    setLocationState(id);
    try { id ? localStorage.setItem("afm.location", id) : localStorage.removeItem("afm.location"); } catch { /* ignore */ }
  };

  if (me.isError) return <Navigate to="/login" replace />;
  if (!me.data || !lookups.data) return <div className="p-10 text-muted">Loading AFM Connect…</div>;

  return (
    <AppCtx.Provider value={{ me: me.data, lookups: lookups.data, location, setLocation }}>
      <div className="flex min-h-screen">
        <Sidebar />
        <main className="flex-1 min-w-0 px-4 py-5 sm:p-6 lg:p-8 max-w-[1400px]">
          <MobileBar />
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/schedule" element={<SchedulePage />} />
            <Route path="/posts" element={<PostsPage />} />
            <Route path="/memory-verse" element={<VersePage />} />
            <Route path="/sermons" element={<SermonsPage />} />
            <Route path="/sermons/:id" element={<SermonDetailPage />} />
            <Route path="/outbox" element={<OutboxPage />} />
            <Route path="/members" element={<MembersPage />} />
            <Route path="/prayer" element={<PrayerPage />} />
            <Route path="/locations" element={<LocationsPage />} />
            <Route path="/connections" element={<ConnectionsPage />} />
            <Route path="/staff" element={<StaffPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </AppCtx.Provider>
  );
}

function NavItem({ to, icon, children }: { to: string; icon: ReactNode; children: ReactNode }) {
  return (
    <NavLink to={to} end={to === "/"}
      className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 lg:py-2 text-[15px] ${isActive ? "bg-gold text-plum font-bold" : "text-plum-100 hover:bg-plum-600"}`}>
      {icon}{children}
    </NavLink>
  );
}

/** Desktop: a fixed side menu. Phones and tablets: hidden, opened from the top bar. */
function Sidebar() {
  return (
    <aside className="hidden lg:flex w-64 shrink-0 bg-plum text-white flex-col gap-1 p-4 sticky top-0 h-screen overflow-y-auto">
      <MenuContent />
    </aside>
  );
}

/** Top bar with a menu button, shown on screens narrower than a laptop. */
function MobileBar() {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]); // close after choosing a page
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", k);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = ""; };
  }, [open]);
  return (
    <>
      <header className="lg:hidden sticky top-0 z-40 -mx-4 sm:-mx-6 -mt-5 sm:-mt-6 mb-4 bg-plum text-white flex items-center justify-between px-4 h-14 shadow-card">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-gold flex items-center justify-center"><Church size={16} className="text-plum" /></div>
          <span className="font-serif font-bold">AFM Connect</span>
        </div>
        <button aria-label="Open menu" className="p-2 -mr-2 rounded-lg hover:bg-plum-600" onClick={() => setOpen(true)}><Menu size={24} /></button>
      </header>
      {open && (
        <div className="lg:hidden fixed inset-0 z-50 flex" role="dialog" aria-label="Menu">
          <div className="absolute inset-0 bg-ink/50" onClick={() => setOpen(false)} />
          <aside className="relative w-[82%] max-w-xs bg-plum text-white flex flex-col gap-1 p-4 h-full overflow-y-auto shadow-card">
            <button aria-label="Close menu" className="absolute top-3 right-3 p-2 rounded-lg hover:bg-plum-600" onClick={() => setOpen(false)}><X size={22} /></button>
            <MenuContent />
          </aside>
        </div>
      )}
    </>
  );
}

function MenuContent() {
  const { me, lookups, location, setLocation } = useApp();
  const mine = me.is_national_admin ? lookups.locations : lookups.locations.filter((l) => me.roles.some((r) => r.location_id === l.id));
  const seesMembers = me.is_national_admin || me.roles.some((r) => r.role !== "media");
  const manages = me.is_national_admin || me.roles.some((r) => r.role === "location_admin");
  const logout = async () => { await api("/auth/logout", { method: "POST" }); window.location.href = "/login"; };
  return (
    <>
      <div className="flex items-center gap-3 mb-4 px-1">
        <div className="w-10 h-10 rounded-full bg-gold flex items-center justify-center"><Church size={20} className="text-plum" /></div>
        <div className="font-serif font-bold text-lg leading-tight">AFM Connect<div className="text-xs font-sans font-normal text-plum-100">Apostolic Faith Mission UK</div></div>
      </div>
      <label className="block bg-plum-600 rounded-xl px-3 py-2 mb-3">
        <span className="block text-[10px] uppercase tracking-widest text-plum-100">Showing</span>
        <select className="w-full bg-transparent font-bold text-sm focus:outline-none" value={location ?? ""} onChange={(e) => setLocation(e.target.value || null)}>
          <option className="text-ink" value="">{me.is_national_admin ? "All locations" : "All my locations"}</option>
          {mine.map((l) => <option className="text-ink" key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      <NavItem to="/" icon={<Home size={18} />}>Overview</NavItem>
      <NavItem to="/schedule" icon={<CalendarDays size={18} />}>Schedule</NavItem>
      <NavItem to="/posts" icon={<Megaphone size={18} />}>Posts</NavItem>
      <NavItem to="/sermons" icon={<Film size={18} />}>Sermon clips</NavItem>
      <NavItem to="/memory-verse" icon={<BookOpen size={18} />}>Memory verse</NavItem>
      <NavItem to="/outbox" icon={<Inbox size={18} />}>Outbox</NavItem>
      {seesMembers && <NavItem to="/members" icon={<Users size={18} />}>Members</NavItem>}
      {seesMembers && <NavItem to="/prayer" icon={<HandHeart size={18} />}>Prayer requests</NavItem>}
      {manages && (
        <>
          <div className="text-[10px] uppercase tracking-widest text-plum-100/70 mt-4 mb-1 px-3">Admin</div>
          <NavItem to="/locations" icon={<Church size={18} />}>Locations & modules</NavItem>
          <NavItem to="/connections" icon={<Plug size={18} />}>Connections</NavItem>
          {me.is_national_admin && <NavItem to="/staff" icon={<UserCog size={18} />}>Staff & roles</NavItem>}
          {me.is_national_admin && <NavItem to="/settings" icon={<Settings size={18} />}>Settings</NavItem>}
        </>
      )}
      <div className="mt-auto pt-4 border-t border-plum-600">
        <div className="text-sm font-bold truncate">{me.name ?? me.email}</div>
        <div className="text-xs text-plum-100 truncate mb-2">{me.is_national_admin ? "National admin" : roleSummary(me, lookups)}</div>
        <button onClick={logout} className="flex items-center gap-2 text-sm text-plum-100 hover:text-white"><LogOut size={16} />Sign out</button>
      </div>
    </>
  );
}

function roleSummary(me: Me, lookups: Lookups) {
  const names: Record<string, string> = { location_admin: "Admin", pastor: "Pastor", media: "Media" };
  return me.roles.map((r) => `${names[r.role]}, ${lookups.locations.find((l) => l.id === r.location_id)?.name ?? ""}`).join(" · ");
}

/** Locations the user may create content for, with "All locations (national)" for national admins. */
export function useEditableLocations(action: "edit_content" | "members" | "manage" = "edit_content") {
  const { me, lookups } = useApp();
  const opts = lookups.locations.filter((l) => can(me, action, l.id)).map((l) => ({ id: l.id as string | null, name: l.name }));
  return can(me, action, null) ? [{ id: null, name: "All locations (national)" }, ...opts] : opts;
}

export function locName(lookups: Lookups, id: string | null | undefined) {
  return id ? lookups.locations.find((l) => l.id === id)?.name ?? "–" : "All locations";
}
