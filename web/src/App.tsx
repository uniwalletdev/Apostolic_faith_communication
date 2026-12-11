import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  BookOpen, CalendarDays, Film, HandHeart, Home, Inbox, LogOut, MapPin, Megaphone, Menu, Plug, Settings, UserCog, Users, X,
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
        <main className="flex-1 min-w-0 px-4 py-4 sm:p-5 lg:p-6 max-w-[1400px]">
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
      className={({ isActive }) => `flex items-center gap-2.5 rounded-lg px-3 py-2 lg:py-1.5 text-sm ${isActive ? "bg-gold text-plum font-bold" : "text-plum-100 hover:bg-plum-600"}`}>
      {icon}{children}
    </NavLink>
  );
}

function NavGroup({ children }: { children: ReactNode }) {
  return <div className="text-[10px] uppercase tracking-widest text-plum-100/70 mt-3 mb-0.5 px-3">{children}</div>;
}

/** Desktop: a fixed side menu. Phones and tablets: hidden, opened from the top bar. */
function Sidebar() {
  return (
    <aside className="hidden lg:flex w-56 shrink-0 bg-plum text-white flex-col gap-0.5 p-3 sticky top-0 h-screen overflow-y-auto">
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
      <header className="lg:hidden sticky top-0 z-40 -mx-4 sm:-mx-5 -mt-4 sm:-mt-5 mb-4 bg-plum text-white flex items-center justify-between px-4 h-14 shadow-card">
        <div className="flex items-center gap-2">
          <img src="/logo-light.png" alt="Jesus, the Light of the World" className="h-10 w-auto" />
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
  const logout = async () => { await api("/auth/logout", { method: "POST" }); window.location.href = "/login?signedout=1"; };
  return (
    <>
      <div className="mb-3 px-1">
        <img src="/logo-light.png" alt="Jesus, the Light of the World" className="w-32 h-auto mb-1" />
        <div className="font-serif font-bold leading-tight">AFM Connect<div className="text-[11px] font-sans font-normal text-plum-100">Apostolic Faith Mission UK</div></div>
      </div>
      <label className="block bg-plum-600 rounded-lg px-3 py-1.5 mb-2">
        <span className="block text-[10px] uppercase tracking-widest text-plum-100">Showing</span>
        <select className="w-full bg-transparent font-bold text-sm focus:outline-none" value={location ?? ""} onChange={(e) => setLocation(e.target.value || null)}>
          <option className="text-ink" value="">{me.is_national_admin ? "All locations" : "All my locations"}</option>
          {mine.map((l) => <option className="text-ink" key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      <NavItem to="/" icon={<Home size={17} />}>Overview</NavItem>
      <NavItem to="/schedule" icon={<CalendarDays size={17} />}>Schedule</NavItem>
      <NavGroup>Share</NavGroup>
      <NavItem to="/posts" icon={<Megaphone size={17} />}>Posts</NavItem>
      <NavItem to="/sermons" icon={<Film size={17} />}>Sermon clips</NavItem>
      <NavItem to="/memory-verse" icon={<BookOpen size={17} />}>Memory verse</NavItem>
      <NavItem to="/outbox" icon={<Inbox size={17} />}>Outbox</NavItem>
      {seesMembers && (
        <>
          <NavGroup>People</NavGroup>
          <NavItem to="/members" icon={<Users size={17} />}>Members</NavItem>
          <NavItem to="/prayer" icon={<HandHeart size={17} />}>Prayer requests</NavItem>
        </>
      )}
      {manages && (
        <>
          <NavGroup>Admin</NavGroup>
          <NavItem to="/connections" icon={<Plug size={17} />}>Connections</NavItem>
          <NavItem to="/locations" icon={<MapPin size={17} />}>Locations</NavItem>
          {me.is_national_admin && <NavItem to="/staff" icon={<UserCog size={17} />}>Staff & roles</NavItem>}
          {me.is_national_admin && <NavItem to="/settings" icon={<Settings size={17} />}>Settings</NavItem>}
        </>
      )}
      <div className="mt-auto pt-3 border-t border-plum-600">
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
