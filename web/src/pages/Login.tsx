import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { api } from "../api";
import { ErrorNote } from "../ui";

const ClerkSignIn = lazy(() => import("./ClerkSignIn"));

export default function LoginPage() {
  const cfg = useQuery({ queryKey: ["auth-config"], queryFn: () => api<{ mode: "entra" | "dev" | "pilot"; domain: string; clerk?: string | null }>("/auth/config") });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const urlError = new URLSearchParams(window.location.search).get("error");

  const devLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("/auth/dev-login", { body: { email } }); window.location.href = "/"; } catch (x) { setErr(x); }
  };

  const pilotLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("/auth/pilot-login", { body: { email, password } }); window.location.href = "/"; } catch (x) { setErr(x); }
  };

  return (
    <div className="min-h-screen bg-plum flex items-center justify-center p-6">
      <div className="card w-full max-w-md text-center">
        <img src="/logo.png" alt="Jesus, the Light of the World" className="mx-auto w-60 h-auto mb-4" />
        <h1 className="text-3xl font-bold text-plum">AFM Connect</h1>
        <p className="text-muted mt-1 mb-6">Apostolic Faith Mission UK · communications back office</p>
        {urlError && <div className="mb-4"><ErrorNote error={new Error(urlError)} /></div>}
        {cfg.isLoading && <p className="text-muted">Connecting…</p>}
        {cfg.isError && (
          <div className="text-left rounded-xl bg-gold-soft text-gold-dark text-sm p-3">
            <b>Can't reach the AFM Connect server.</b> If this page is on Vercel, check that <code>vercel.json</code> points
            at your Railway address, and that <code>/health</code> on the Railway address shows <code>{'{"ok":true}'}</code>.
          </div>
        )}
        {cfg.data?.clerk && (
          <>
            <Suspense fallback={<p className="text-muted text-sm py-4">Loading sign-in…</p>}><ClerkSignIn publishableKey={cfg.data.clerk} /></Suspense>
            <div className="flex items-center gap-3 my-4 text-xs font-bold uppercase tracking-wider text-muted"><span className="h-px flex-1 bg-plum-100" />Admin sign-in<span className="h-px flex-1 bg-plum-100" /></div>
          </>
        )}
        {cfg.data?.mode === "entra" && (
          <a className="btn-primary w-full py-3 text-base" href="/auth/login">
            <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden><rect width="10" height="10" fill="#F25022" /><rect x="11" width="10" height="10" fill="#7FBA00" /><rect y="11" width="10" height="10" fill="#00A4EF" /><rect x="11" y="11" width="10" height="10" fill="#FFB900" /></svg>
            Sign in with your @{cfg.data.domain} account
          </a>
        )}
        {cfg.data?.mode === "dev" && (
          <form onSubmit={devLogin} className="text-left flex flex-col gap-3">
            <div className="rounded-xl bg-gold-soft text-gold-dark text-sm p-3"><b>Development sign-in.</b> In production staff sign in with their church Microsoft account.</div>
            <input className="input" type="email" placeholder="you@apostolicfaith.org.uk" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <ErrorNote error={err} />
            <button className="btn-primary py-3">Sign in</button>
          </form>
        )}
        {cfg.data?.mode === "pilot" && (
          <form onSubmit={pilotLogin} className="text-left flex flex-col gap-3">
            <div className="rounded-xl bg-gold-soft text-gold-dark text-sm p-3"><b>Test sign-in.</b> For trying AFM Connect before church Microsoft sign-in is switched on. Use test data only.</div>
            <input className="input" type="email" autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <input className="input" type="password" autoComplete="current-password" placeholder="Test password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <ErrorNote error={err} />
            <button className="btn-primary py-3">Sign in</button>
          </form>
        )}
      </div>
    </div>
  );
}
