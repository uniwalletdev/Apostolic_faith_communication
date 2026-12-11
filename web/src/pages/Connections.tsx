import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, Facebook, Globe, Instagram, KeyRound, LoaderCircle, Mail, MessageCircle, Music2, Send, Settings2, Trash2, Twitter, Youtube } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { api, type ChannelInfo, type FieldSpec } from "../api";
import { useApp, useEditableLocations } from "../App";
import { copy, ErrorNote, Field, fmtDateTime, Modal, Page, Status } from "../ui";

interface Conn { id: string; location_id: string | null; channel: string; label: string | null; config: Record<string, string>; secrets: Record<string, string>; status: string; last_checked_at: string | null; last_error: string | null }
interface Options { meta: boolean; whatsapp: boolean; youtube?: boolean; tiktok?: boolean; x?: boolean; metaAppId: string | null; whatsappConfigId: string | null; apiVersion: string; setup: { facebookRedirect: string; appDomain: string; youtubeRedirect?: string; tiktokRedirect?: string; xRedirect?: string } }

/** How each platform looks and what it is for, in plain words. */
const LOOK: Record<string, { icon: ReactNode; bg: string; what: string }> = {
  whatsapp: { icon: <MessageCircle size={20} />, bg: "bg-[#25D366]", what: "Reminders, the memory verse and replies to members who message the church number." },
  facebook: { icon: <Facebook size={20} />, bg: "bg-[#1877F2]", what: "Posts, events and sermon clips on the church Facebook Page." },
  instagram: { icon: <Instagram size={20} />, bg: "bg-gradient-to-br from-[#F58529] via-[#DD2A7B] to-[#8134AF]", what: "Pictures and sermon clips (Reels). Connects together with Facebook." },
  website: { icon: <Globe size={20} />, bg: "bg-plum", what: "News and events published on the church website." },
  telegram: { icon: <Send size={20} />, bg: "bg-[#229ED9]", what: "Posts to the church Telegram channel." },
  email: { icon: <Mail size={20} />, bg: "bg-gold text-plum", what: "Emails the newsletter or announcements to a mailing list." },
  youtube: { icon: <Youtube size={20} />, bg: "bg-[#FF0000]", what: "Sermon clips uploaded as YouTube Shorts on the church channel." },
  tiktok: { icon: <Music2 size={20} />, bg: "bg-ink", what: "Sermon clips sent to the church TikTok account, ready to post." },
  x: { icon: <Twitter size={20} />, bg: "bg-ink", what: "Announcements and events posted on the church X account." },
};

export default function ConnectionsPage() {
  const { lookups, location } = useApp();
  const qc = useQueryClient();
  const scopes = useEditableLocations("manage");
  const [scope, setScope] = useState<string | null>(scopes.find((s) => s.id === location)?.id ?? scopes[0]?.id ?? null);
  const conns = useQuery({ queryKey: ["connections"], queryFn: () => api<Conn[]>("/api/connections") });
  const options = useQuery({ queryKey: ["connect-options"], queryFn: () => api<Options>("/api/connect/options") });
  const [wizard, setWizard] = useState<string | null>(null);
  const [manual, setManual] = useState<ChannelInfo | null>(null);
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [testMsg, setTestMsg] = useState<Record<string, { ok: boolean; message: string }>>({});
  const refresh = () => qc.invalidateQueries({ queryKey: ["connections"] });
  const test = useMutation({ mutationFn: (id: string) => api<{ ok: boolean; message: string }>(`/api/connections/${id}/test`, { body: {} }), onSuccess: (r, id) => { setTestMsg((t) => ({ ...t, [id]: r })); refresh(); } });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/connections/${id}`, { method: "DELETE" }), onSuccess: refresh });
  const inScope = (ch: string) => conns.data?.find((c) => c.channel === ch && c.location_id === scope);
  const national = (ch: string) => conns.data?.find((c) => c.channel === ch && c.location_id === null);
  const pick = params.get("pick");

  // Coming back from Facebook or WordPress sign-in.
  useEffect(() => {
    const err = params.get("connect_error"), ok = params.get("connected");
    if (err) setNotice({ ok: false, text: err });
    if (ok) setNotice({ ok: true, text: `${lookups.channels.find((c) => c.key === ok)?.label ?? ok} is connected.` });
    if (err || ok) { setParams({}, { replace: true }); refresh(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const done = (text: string) => { setWizard(null); setManual(null); setNotice({ ok: true, text }); refresh(); };
  const scopeName = scope ? scopes.find((s) => s.id === scope)?.name : "the whole church (national)";

  return (
    <Page title="Connections" subtitle="Press Connect and sign in to each account. AFM Connect does the technical part, and the church keeps ownership of every account.">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <span className="label mb-0">Accounts for</span>
        <select className="input w-full sm:w-80" value={scope ?? ""} onChange={(e) => setScope(e.target.value || null)}>
          {scopes.map((s) => <option key={s.id ?? "n"} value={s.id ?? ""}>{s.id ? s.name : "National / shared (used by every location without its own)"}</option>)}
        </select>
      </div>
      {notice && <div className={`rounded-xl px-4 py-3 text-sm font-bold flex justify-between gap-3 ${notice.ok ? "bg-leaf-soft text-leaf" : "bg-rose-soft text-rose"}`}>{notice.text}<button onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {lookups.channels.map((ch) => {
          const c = inScope(ch.key);
          const inherited = !c && scope !== null ? national(ch.key) : undefined;
          const look = LOOK[ch.key] ?? { icon: <Globe size={20} />, bg: "bg-plum", what: "" };
          return (
            <div key={ch.key} className="card flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <div className={`h-10 w-10 shrink-0 rounded-xl grid place-items-center text-white ${look.bg}`}>{look.icon}</div>
                <div className="min-w-0 flex-1"><div className="font-bold text-lg leading-tight">{ch.label}</div>
                  {c?.label && <div className="text-xs text-muted truncate">{c.label}</div>}</div>
                {ch.assisted ? <span className="chip bg-gold-soft text-gold-dark">Volunteer posts</span> : c ? <Status value={c.status} /> : inherited ? <span className="chip bg-leaf-soft text-leaf">Uses national</span> : <Status value="not_connected" />}
              </div>
              <p className="text-sm text-muted">{ch.assisted ? ch.howToConnect : look.what}</p>
              {inherited && <p className="text-xs text-muted">Uses the national account{inherited.label ? ` (${inherited.label})` : ""}. Connect here only if {scopeName} has its own.</p>}
              {c?.last_error && <div className="text-xs text-rose">{c.last_error}</div>}
              {c && testMsg[c.id] && <div className={`text-xs font-bold ${testMsg[c.id].ok ? "text-leaf" : "text-rose"}`}>{testMsg[c.id].message}</div>}
              {!ch.assisted && (
                <div className="flex flex-wrap items-center gap-2 mt-auto">
                  <button className={c ? "btn-outline px-3 py-1.5" : "btn-primary px-4 py-2"} onClick={() => setWizard(ch.key === "instagram" ? "facebook" : ch.key)}>{c ? "Reconnect" : "Connect"}</button>
                  {c && <button className="btn-outline px-3 py-1.5" onClick={() => test.mutate(c.id)} disabled={test.isPending}><CheckCircle2 size={14} />Test</button>}
                  {c && <button className="btn-danger px-3 py-1.5" title="Disconnect" onClick={() => confirm(`Disconnect ${ch.label}?`) && remove.mutate(c.id)}><Trash2 size={14} /></button>}
                  <button className="ml-auto text-xs text-muted underline" onClick={() => setManual(ch)}>Enter details by hand</button>
                </div>
              )}
              {c?.last_checked_at && <div className="text-[11px] text-muted">Checked {fmtDateTime(c.last_checked_at)}</div>}
            </div>
          );
        })}
      </div>

      {options.data && !options.data.meta && <MetaSetupNote o={options.data} />}

      {(wizard === "facebook" || wizard === "instagram") && <FacebookWizard scope={scope} options={options.data} onClose={() => setWizard(null)} onManual={() => { setWizard(null); setManual(lookups.channels.find((c) => c.key === "facebook")!); }} />}
      {wizard === "whatsapp" && <WhatsAppWizard scope={scope} options={options.data} onClose={() => setWizard(null)} onDone={done} onManual={() => { setWizard(null); setManual(lookups.channels.find((c) => c.key === "whatsapp")!); }} />}
      {wizard === "website" && <WebsiteWizard scope={scope} onClose={() => setWizard(null)} onManual={() => { setWizard(null); setManual(lookups.channels.find((c) => c.key === "website")!); }} />}
      {wizard === "telegram" && <TelegramWizard scope={scope} onClose={() => setWizard(null)} onDone={done} />}
      {(wizard === "youtube" || wizard === "tiktok" || wizard === "x") && <SocialWizard provider={wizard} scope={scope} options={options.data} onClose={() => setWizard(null)} />}
      {wizard === "email" && <EmailWizard scope={scope} onClose={() => setWizard(null)} onDone={done} />}
      {pick && <PickPage id={pick} onClose={() => setParams({}, { replace: true })} onDone={(t) => { setParams({}, { replace: true }); done(t); }} />}
      {manual && <ManualForm channel={manual} scope={scope} existing={inScope(manual.key)} onClose={() => setManual(null)} onSaved={() => done(`${manual.label} details saved.`)} />}
    </Page>
  );
}

// ---------------------------------------------------------------- helpers

/** Saves a connection with the regular API, then checks it works. */
async function saveAndTest(scope: string | null, channel: string, label: string, config: Record<string, string>, secrets: Record<string, string>) {
  const r = await api<{ id: string }>("/api/connections", { method: "PUT", body: { location_id: scope, channel, label, config, secrets } });
  const t = await api<{ ok: boolean; message: string }>(`/api/connections/${r.id}/test`, { body: {} });
  if (!t.ok) throw new Error(`Saved, but the test failed: ${t.message}`);
  return t.message;
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="flex flex-col gap-3 text-sm [counter-reset:step]">{children}</ol>;
}
function Step({ n, title, children }: { n: number; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="h-7 w-7 shrink-0 rounded-full bg-plum text-white grid place-items-center text-xs font-bold">{n}</span>
      <div className="min-w-0 flex-1"><div className="font-bold">{title}</div>{children && <div className="text-muted mt-0.5 flex flex-col gap-2">{children}</div>}</div>
    </li>
  );
}
const Spinner = () => <LoaderCircle size={16} className="animate-spin" />;

// ---------------------------------------------------------------- Facebook + Instagram

function FacebookWizard({ scope, options, onClose, onManual }: { scope: string | null; options?: Options; onClose: () => void; onManual: () => void }) {
  const start = useMutation({ mutationFn: () => api<{ url: string }>("/api/connect/meta/start", { body: { location_id: scope } }), onSuccess: (r) => { window.location.href = r.url; } });
  return (
    <Modal title="Connect Facebook and Instagram" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <Steps>
          <Step n={1} title="Sign in to Facebook">Use the Facebook account that manages the church Page.</Step>
          <Step n={2} title="Tick the church Page">Facebook asks which Pages and Instagram accounts AFM Connect may post to. Tick the church ones and press Continue.</Step>
          <Step n={3} title="Choose the Page here">You come straight back to AFM Connect to confirm. Instagram connects too if it is linked to the Page.</Step>
        </Steps>
        {options?.meta ? (
          <button className="btn bg-[#1877F2] text-white hover:brightness-95 py-3" onClick={() => start.mutate()} disabled={start.isPending}>
            {start.isPending ? <Spinner /> : <Facebook size={18} />}Continue with Facebook</button>
        ) : (
          <div className="rounded-xl bg-gold-soft text-gold-dark text-sm p-3">One-click Facebook needs a one-time setup by whoever installed AFM Connect (see the note at the bottom of this page). Until then you can <button className="underline font-bold" onClick={onManual}>enter the details by hand</button>.</div>
        )}
        <ErrorNote error={start.error} />
        <p className="text-xs text-muted">Instagram must be a Business or Creator account linked to the Facebook Page (Instagram app › Settings › Account type and tools).</p>
      </div>
    </Modal>
  );
}

interface PageChoice { id: string; name: string; picture: string | null; instagram: { id: string; username: string | null } | null }

function PickPage({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: (text: string) => void }) {
  const s = useQuery({ queryKey: ["connect-session", id], queryFn: () => api<{ pages: PageChoice[] }>(`/api/connect/sessions/${id}`), retry: false });
  const [page, setPage] = useState<string | null>(null);
  const [ig, setIg] = useState(true);
  useEffect(() => { if (s.data?.pages.length) setPage((p) => p ?? s.data.pages[0].id); }, [s.data]);
  const chosen = s.data?.pages.find((p) => p.id === page);
  const save = useMutation({
    mutationFn: () => api<{ connected: string[]; instagramMissing: boolean }>(`/api/connect/sessions/${id}/choose`, { body: { page_id: page, facebook: true, instagram: ig } }),
    onSuccess: (r) => onDone(`Connected ${chosen?.name}${r.connected.includes("instagram") ? ` and Instagram @${chosen?.instagram?.username ?? ""}` : ""}.${r.instagramMissing ? " No Instagram account is linked to this Page yet." : ""}`),
  });
  return (
    <Modal title="Which Page should AFM Connect post to?" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <ErrorNote error={s.error} />
        {s.isLoading && <p className="text-sm text-muted flex items-center gap-2"><Spinner />Loading your Pages…</p>}
        {s.data?.pages.map((p) => (
          <label key={p.id} className={`flex items-center gap-3 rounded-xl border-2 p-3 cursor-pointer ${page === p.id ? "border-plum-500 bg-plum-50" : "border-plum-100"}`}>
            <input type="radio" name="page" checked={page === p.id} onChange={() => setPage(p.id)} />
            {p.picture ? <img src={p.picture} alt="" className="h-10 w-10 rounded-full" /> : <div className="h-10 w-10 rounded-full bg-[#1877F2] grid place-items-center text-white"><Facebook size={18} /></div>}
            <div className="min-w-0"><div className="font-bold truncate">{p.name}</div>
              <div className="text-xs text-muted">{p.instagram ? <>Instagram linked: @{p.instagram.username}</> : "No Instagram linked"}</div></div>
          </label>
        ))}
        {chosen?.instagram && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ig} onChange={(e) => setIg(e.target.checked)} />Also connect Instagram @{chosen.instagram.username}</label>}
        <ErrorNote error={save.error} />
        <button className="btn-primary" disabled={!page || save.isPending} onClick={() => save.mutate()}>{save.isPending ? <Spinner /> : null}Connect this Page</button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- WhatsApp

declare global { interface Window { FB?: any; fbAsyncInit?: () => void } }

function loadFacebookSdk(appId: string, version: string): Promise<any> {
  if (window.FB) return Promise.resolve(window.FB);
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = () => { window.FB.init({ appId, autoLogAppEvents: false, xfbml: false, version }); resolve(window.FB); };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/en_US/sdk.js"; s.async = true; s.crossOrigin = "anonymous";
    s.onerror = () => reject(new Error("Couldn't load Facebook. Check your internet connection or ad blocker, then try again."));
    document.body.appendChild(s);
  });
}

function WhatsAppWizard({ scope, options, onClose, onDone, onManual }: { scope: string | null; options?: Options; onClose: () => void; onDone: (t: string) => void; onManual: () => void }) {
  const [coexistence, setCoexistence] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function run() {
    setBusy(true); setError(null);
    try {
      const FB = await loadFacebookSdk(options!.metaAppId!, options!.apiVersion);
      // Meta tells the page which number and business account were chosen.
      const session = new Promise<{ phone_number_id: string; waba_id: string }>((resolve, reject) => {
        const onMsg = (e: MessageEvent) => {
          if (!/facebook\.com$/.test(new URL(e.origin).hostname)) return;
          try {
            const d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
            if (d?.type !== "WA_EMBEDDED_SIGNUP") return;
            window.removeEventListener("message", onMsg);
            if (String(d.event).startsWith("FINISH")) resolve(d.data);
            else reject(new Error(d.event === "CANCEL" ? "WhatsApp sign-up was closed before the end." : `WhatsApp sign-up stopped: ${d.data?.error_message ?? d.event}`));
          } catch { /* other messages */ }
        };
        window.addEventListener("message", onMsg);
      });
      const code = await new Promise<string>((resolve, reject) => FB.login((r: any) => r.authResponse?.code ? resolve(r.authResponse.code) : reject(new Error("WhatsApp sign-up was cancelled.")), {
        config_id: options!.whatsappConfigId, response_type: "code", override_default_response_type: true,
        extras: { setup: {}, featureType: coexistence ? "whatsapp_business_app_onboarding" : "", sessionInfoVersion: "3" },
      }));
      const info = await session;
      const r = await api<{ name: string | null; number: string | null; webhook: string }>("/api/connect/whatsapp", { body: { location_id: scope, code, ...info, coexistence } });
      onDone(`WhatsApp connected: ${r.name ?? ""} ${r.number ?? ""}. ${r.webhook}`);
    } catch (e) { setError(e as Error); }
    finally { setBusy(false); }
  }

  return (
    <Modal title="Connect WhatsApp" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <span className="label">Which number?</span>
          {[[true, "The church's existing WhatsApp Business number", "Recommended. Staff keep using the WhatsApp Business app on the phone; AFM Connect sends reminders from the same number."],
            [false, "A new number just for AFM Connect", "The number must not be on any WhatsApp app. You'll receive a code by SMS or call to confirm it."]].map(([v, t, h]) => (
            <label key={String(v)} className={`flex gap-3 rounded-xl border-2 p-3 cursor-pointer ${coexistence === v ? "border-plum-500 bg-plum-50" : "border-plum-100"}`}>
              <input type="radio" className="mt-1" checked={coexistence === v} onChange={() => setCoexistence(v as boolean)} />
              <div><div className="font-bold text-sm">{t as string}</div><div className="text-xs text-muted">{h as string}</div></div>
            </label>
          ))}
        </div>
        <Steps>
          <Step n={1} title="Sign in with Facebook">A Meta window opens. Sign in with the account that runs the church's Meta Business account (or create one).</Step>
          <Step n={2} title={coexistence ? "Scan the QR code with the WhatsApp Business app" : "Enter the number and the code you receive"}>{coexistence ? "On the church phone: WhatsApp Business › Settings › Linked devices, then scan the code Meta shows. Choose whether to share chat history." : "Meta checks the number belongs to you."}</Step>
          <Step n={3} title="Done">AFM Connect sets up everything else, including receiving members' JOIN and AMEN replies.</Step>
        </Steps>
        {options?.whatsapp ? (
          <button className="btn bg-[#25D366] text-white hover:brightness-95 py-3" onClick={run} disabled={busy}>{busy ? <Spinner /> : <MessageCircle size={18} />}Connect WhatsApp</button>
        ) : (
          <div className="rounded-xl bg-gold-soft text-gold-dark text-sm p-3">One-click WhatsApp needs a one-time setup by whoever installed AFM Connect (see the note at the bottom of this page). Until then you can <button className="underline font-bold" onClick={onManual}>enter the details by hand</button>.</div>
        )}
        <ErrorNote error={error} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Website

function WebsiteWizard({ scope, onClose, onManual }: { scope: string | null; onClose: () => void; onManual: () => void }) {
  const [site, setSite] = useState("apostolicfaith.org.uk");
  const start = useMutation({ mutationFn: () => api<{ url: string }>("/api/connect/website/start", { body: { location_id: scope, site_url: site } }), onSuccess: (r) => { window.location.href = r.url; } });
  return (
    <Modal title="Connect the website" onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); start.mutate(); }}>
        <Steps>
          <Step n={1} title="Type the website address" />
          <Step n={2} title="Sign in to WordPress and press “Yes, I approve”">Use an account that can publish posts (an Editor is enough). WordPress creates a password just for AFM Connect, which you can cancel any time in your WordPress profile.</Step>
          <Step n={3} title="You come back here, connected" />
        </Steps>
        <Field label="Website address"><input className="input" value={site} onChange={(e) => setSite(e.target.value)} placeholder="apostolicfaith.org.uk" required /></Field>
        <ErrorNote error={start.error} />
        {start.error && <button type="button" className="text-sm underline text-left" onClick={onManual}>Enter the details by hand instead</button>}
        <button className="btn-primary py-3" disabled={start.isPending}>{start.isPending ? <Spinner /> : <Globe size={18} />}Continue to the website</button>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Telegram

interface TgChat { id: string; title: string; type: string; username: string | null; admin: boolean }

function TelegramWizard({ scope, onClose, onDone }: { scope: string | null; onClose: () => void; onDone: (t: string) => void }) {
  const [token, setToken] = useState("");
  const [chat, setChat] = useState<string | null>(null);
  const check = useMutation({
    mutationFn: () => api<{ bot: { username: string; name: string }; chats: TgChat[] }>("/api/connect/telegram/check", { body: { token } }),
    onSuccess: (r) => { const c = r.chats.find((x) => x.admin) ?? r.chats[0]; if (c && !chat) setChat(c.id); },
  });
  const bot = check.data?.bot;
  const picked = check.data?.chats.find((c) => c.id === chat);
  const save = useMutation({
    mutationFn: () => saveAndTest(scope, "telegram", picked!.title, { chat_id: picked!.username ? `@${picked!.username}` : picked!.id }, { bot_token: token.trim() }),
    onSuccess: () => onDone(`Telegram connected: posts will go to ${picked!.title}.`),
  });
  return (
    <Modal title="Connect Telegram" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <Steps>
          <Step n={1} title="Create the church's posting bot">
            <span>Open <b>@BotFather</b> in Telegram, send <code>/newbot</code>, and give it a name such as “AFM UK Posts”. BotFather replies with a long token.</span>
            <a className="btn-outline self-start px-3 py-1.5" href="https://t.me/BotFather" target="_blank" rel="noreferrer"><ExternalLink size={14} />Open @BotFather</a>
          </Step>
          <Step n={2} title="Paste the token here">
            <div className="flex gap-2"><input className="input font-mono" value={token} onChange={(e) => setToken(e.target.value)} placeholder="123456789:AAH…" autoComplete="off" />
              <button className="btn-primary shrink-0" disabled={!token || check.isPending} onClick={() => check.mutate()}>{check.isPending ? <Spinner /> : "Check"}</button></div>
            {bot && <span className="text-leaf font-bold">Found your bot: @{bot.username}</span>}
          </Step>
          <Step n={3} title="Add the bot to your channel as an admin">
            <span>In the channel: <b>Administrators › Add admin</b>, search for {bot ? <b>@{bot.username}</b> : "your bot"}, and allow <b>Post messages</b>. Then post anything in the channel and press <b>Find my channel</b>.</span>
            {bot && <button className="btn-outline self-start px-3 py-1.5" onClick={() => check.mutate()} disabled={check.isPending}>Find my channel</button>}
            {check.data && (check.data.chats.length ? check.data.chats.map((c) => (
              <label key={c.id} className={`flex items-center gap-2 rounded-xl border-2 p-2 cursor-pointer text-ink ${chat === c.id ? "border-plum-500 bg-plum-50" : "border-plum-100"}`}>
                <input type="radio" checked={chat === c.id} onChange={() => setChat(c.id)} /><b>{c.title}</b><span className="text-xs text-muted">{c.type}{c.admin ? " · bot is admin" : ""}</span>
              </label>
            )) : <span className="text-gold-dark">No channel found yet. Add the bot as an admin, post a message in the channel, then press Find my channel.</span>)}
          </Step>
        </Steps>
        <ErrorNote error={check.error ?? save.error} />
        <button className="btn-primary py-3" disabled={!picked || save.isPending} onClick={() => save.mutate()}>{save.isPending ? <Spinner /> : <Send size={18} />}Connect {picked?.title ?? "Telegram"}</button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Email

const MAIL = {
  microsoft: { name: "Microsoft 365 / Outlook", host: "smtp.office365.com", port: "587", help: <>Use the church email address and its password. If it says “authentication unsuccessful”, ask the Microsoft 365 admin to switch on <b>Authenticated SMTP</b> for this mailbox (<a className="underline" href="https://admin.microsoft.com/#/users" target="_blank" rel="noreferrer">Microsoft 365 admin › Users</a> › choose the mailbox › Mail › Manage email apps).</> },
  google: { name: "Gmail / Google Workspace", host: "smtp.gmail.com", port: "587", help: <>Google needs an <b>app password</b>, not the normal one: <a className="underline" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">create one here</a> (2-step verification must be on).</> },
  other: { name: "Other email provider", host: "", port: "587", help: <>Your email provider's “SMTP” settings are on their help pages, e.g. <a className="underline" href="https://support.microsoft.com/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040" target="_blank" rel="noreferrer">Outlook.com</a>.</> },
} as const;

function EmailWizard({ scope, onClose, onDone }: { scope: string | null; onClose: () => void; onDone: (t: string) => void }) {
  const [kind, setKind] = useState<keyof typeof MAIL>("microsoft");
  const [f, setF] = useState({ from: "", password: "", to: "", host: "", port: "587" });
  const p = MAIL[kind];
  const save = useMutation({
    mutationFn: () => saveAndTest(scope, "email", f.from, { host: kind === "other" ? f.host : p.host, port: kind === "other" ? f.port : p.port, username: f.from, from: f.from, to: f.to }, { password: f.password }),
    onSuccess: () => onDone(`Email connected: sending from ${f.from}.`),
  });
  return (
    <Modal title="Connect email" onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <span className="label">Which email does the church use?</span>
        <div className="flex flex-wrap gap-2">{(Object.keys(MAIL) as (keyof typeof MAIL)[]).map((k) => (
          <button type="button" key={k} onClick={() => setKind(k)} className={`chip px-3 py-1.5 text-sm ${kind === k ? "bg-plum-500 text-white" : ""}`}>{MAIL[k].name}</button>))}</div>
        <p className="text-xs text-muted">{p.help}</p>
        <Field label="Send from (email address)"><input className="input" type="email" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} placeholder="news@apostolicfaith.org.uk" required /></Field>
        <Field label="Password"><input className="input" type="password" autoComplete="off" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>
        {kind === "other" && <div className="grid grid-cols-[1fr_6rem] gap-2"><Field label="SMTP server"><input className="input" value={f.host} onChange={(e) => setF({ ...f, host: e.target.value })} required /></Field><Field label="Port"><input className="input" value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} /></Field></div>}
        <Field label="Send to" hint="A mailing list or several addresses separated by commas."><input className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} placeholder="members-bexley@apostolicfaith.org.uk" required /></Field>
        <ErrorNote error={save.error} />
        <button className="btn-primary py-3" disabled={save.isPending}>{save.isPending ? <Spinner /> : <Mail size={18} />}Connect and test</button>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- YouTube, TikTok, X

const SOCIAL_HELP = {
  youtube: {
    name: "YouTube", account: "the Google account that owns the church YouTube channel",
    after: "Approved sermon clips are uploaded as Shorts. Until Google verifies the church's app, uploads stay private: open YouTube Studio and switch them to Public.",
    setup: { console: "https://console.cloud.google.com/apis/credentials", consoleName: "Google Cloud › Credentials", vars: "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
      steps: "Turn on the YouTube Data API v3, create an OAuth client of type Web application and add the redirect address below." },
  },
  tiktok: {
    name: "TikTok", account: "the church TikTok account",
    after: "Approved sermon clips arrive in the TikTok app's inbox. Tap the notification, add a sound if you like, and press Post. (Fully automatic posting needs TikTok's app audit.)",
    setup: { console: "https://developers.tiktok.com/apps/", consoleName: "TikTok for Developers › Manage apps", vars: "TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET",
      steps: "Create an app, add Login Kit and Content Posting API, and add the redirect address below." },
  },
  x: {
    name: "X", account: "the church X account",
    after: "Posts go out with their picture. X's free plan allows a limited number of posts each month.",
    setup: { console: "https://developer.x.com/en/portal/dashboard", consoleName: "X Developer Portal", vars: "X_CLIENT_ID and X_CLIENT_SECRET",
      steps: "In the app's User authentication settings choose OAuth 2.0, type Web App, permissions Read and write, and add the redirect address below." },
  },
} as const;

function SocialWizard({ provider, scope, options, onClose }: { provider: "youtube" | "tiktok" | "x"; scope: string | null; options?: Options; onClose: () => void }) {
  const h = SOCIAL_HELP[provider];
  const ready = !!options?.[provider];
  const redirect = options?.setup[`${provider}Redirect` as const] ?? "";
  const start = useMutation({
    mutationFn: () => api<{ url: string }>(`/api/connect/${provider}/start`, { body: { location_id: scope } }),
    onSuccess: (r) => { window.location.href = r.url; },
  });
  return (
    <Modal title={`Connect ${h.name}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {ready ? (
          <>
            <Steps>
              <Step n={1} title={`Sign in to ${h.account}`}>You'll go to {h.name}, sign in and press Allow. Nothing is posted yet.</Step>
              <Step n={2} title="Come back here">AFM Connect remembers the account and checks it works.</Step>
            </Steps>
            <p className="text-sm bg-plum-50 rounded-xl p-3">{h.after}</p>
            <ErrorNote error={start.error} />
            <button className="btn-primary py-3" onClick={() => start.mutate()} disabled={start.isPending}>{start.isPending ? <Spinner /> : <ExternalLink size={16} />}Continue to {h.name}</button>
          </>
        ) : (
          <>
            <p className="text-sm">One-click {h.name} isn't switched on for this installation yet. Whoever installed AFM Connect does this once:</p>
            <Steps>
              <Step n={1} title={`Open ${h.setup.consoleName}`}><a className="btn-outline self-start px-3 py-1.5" href={h.setup.console} target="_blank" rel="noreferrer"><ExternalLink size={14} />Open</a></Step>
              <Step n={2} title="Create the app">{h.setup.steps}
                <span className="flex flex-wrap items-center gap-2"><code className="text-xs break-all bg-plum-50 rounded px-2 py-1">{redirect}</code><button className="text-plum-500 underline text-xs" onClick={() => copy(redirect)}>copy</button></span></Step>
              <Step n={3} title="Add two variables in Railway">Set <code>{h.setup.vars}</code> on the app service, then redeploy. This button then works for every location.</Step>
            </Steps>
            <p className="text-xs text-muted">Until then, posts for {h.name} wait in the Outbox for a volunteer to put up by hand.</p>
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- set-up note and manual form

function MetaSetupNote({ o }: { o: Options }) {
  return (
    <details className="card text-sm">
      <summary className="font-bold cursor-pointer flex items-center gap-2"><Settings2 size={16} className="text-plum-500" />For whoever installed AFM Connect: turn on one-click Facebook, Instagram and WhatsApp</summary>
      <ol className="list-decimal pl-5 mt-3 flex flex-col gap-1.5 text-muted">
        <li>At <a className="underline text-plum-500" href="https://developers.facebook.com/apps/creation/" target="_blank" rel="noreferrer">developers.facebook.com</a> create one app of type <b>Business</b>, owned by the church's Meta Business account (<a className="underline text-plum-500" href="https://business.facebook.com/settings/info" target="_blank" rel="noreferrer">Business settings</a>).</li>
        <li>Add <b>Facebook Login for Business</b>. Under Valid OAuth redirect URIs paste <code className="break-all">{o.setup.facebookRedirect}</code> <button className="text-plum-500 underline" onClick={() => copy(o.setup.facebookRedirect)}>copy</button>. Under App domains add <code>{o.setup.appDomain}</code>.</li>
        <li>Add <b>WhatsApp</b>, then create an Embedded Signup configuration (WhatsApp › Embedded Signup) and copy its Configuration ID.</li>
        <li>The App ID and App secret are in the app under <b>App settings › Basic</b> (<a className="underline text-plum-500" href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">open your apps</a>).</li>
        <li>In <a className="underline text-plum-500" href="https://railway.com/dashboard" target="_blank" rel="noreferrer">Railway</a> (app service › Variables) set <code>META_APP_ID</code>, <code>META_APP_SECRET</code> and <code>META_WHATSAPP_CONFIG_ID</code>, then redeploy.</li>
      </ol>
      <p className="mt-2 text-muted">Full steps, including App Review, are in docs/CONNECTIONS.md. This is done once; after that every location connects with one click.</p>
    </details>
  );
}

/** The field's help text and a link to the page where that value is shown. */
function WhereToFind({ f, site }: { f: FieldSpec; site?: string }) {
  const base = (site || "").trim().replace(/\/+$/, "");
  const needsSite = f.link?.href.includes("{site}");
  const href = f.link && (needsSite ? (base ? (/^https?:\/\//.test(base) ? base : `https://${base}`) + f.link.href.replace("{site}", "") : null) : f.link.href);
  if (!f.help && !f.link) return null;
  return (
    <span className="block">
      {f.help}
      {f.link && (href
        ? <a className="ml-1 inline-flex items-center gap-1 font-bold text-plum-500 underline" href={href} target="_blank" rel="noreferrer"><ExternalLink size={11} />{f.link.text}</a>
        : <span className="ml-1 italic">(enter the website address above to get a link)</span>)}
    </span>
  );
}

function ManualForm({ channel, scope, existing, onClose, onSaved }: { channel: ChannelInfo; scope: string | null; existing?: Conn; onClose: () => void; onSaved: () => void }) {
  const { lookups } = useApp();
  const [config, setConfig] = useState<Record<string, string>>(existing?.config ?? {});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const save = useMutation({ mutationFn: () => api("/api/connections", { method: "PUT", body: { location_id: scope, channel: channel.key, label: existing?.label, config, secrets } }), onSuccess: onSaved });
  const webhook = `${lookups.apiBaseUrl}/webhooks/whatsapp`;
  return (
    <Modal title={`${channel.label}: enter details by hand`} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <p className="text-sm bg-plum-50 rounded-xl p-3">{channel.howToConnect}</p>
        {channel.key === "whatsapp" && (
          <div className="text-sm rounded-xl bg-gold-soft p-3">Webhook URL for the Meta app: <code className="font-bold break-all">{webhook}</code>
            <button type="button" className="ml-2 text-plum-500 underline" onClick={() => copy(webhook)}>copy</button>
            <div className="text-xs mt-1">Subscribe the webhook to <b>messages</b>. Use the same verify token you enter below.</div></div>
        )}
        {channel.configFields.map((f) => (
          <Field key={f.key} label={f.label} hint={<WhereToFind f={f} site={config.site_url} />}><input className="input" value={config[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })} /></Field>
        ))}
        {channel.secretFields.map((f) => (
          <Field key={f.key} label={f.label} hint={<>
            {existing?.secrets[f.key] && <span className="flex items-center gap-1"><KeyRound size={11} />Saved ({existing.secrets[f.key]}). Leave blank to keep it.</span>}
            <WhereToFind f={f} site={config.site_url} />
          </>}>
            <input className="input font-mono" type="password" autoComplete="off" value={secrets[f.key] ?? ""} onChange={(e) => setSecrets({ ...secrets, [f.key]: e.target.value })} />
          </Field>
        ))}
        <ErrorNote error={save.error} />
        <button className="btn-primary" disabled={save.isPending}>Save</button>
      </form>
    </Modal>
  );
}
