import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

// Small shared building blocks for every screen.

export const KIND_LABEL: Record<string, string> = { hq: "Headquarters", church: "Church", group: "UK group", european_group: "European group" };

export const STATUS_STYLE: Record<string, string> = {
  draft: "bg-plum-50 text-plum",
  pending_approval: "bg-gold-soft text-gold-dark",
  scheduled: "bg-plum-100 text-plum-500",
  publishing: "bg-plum-100 text-plum-500",
  published: "bg-leaf-soft text-leaf",
  partly_failed: "bg-gold-soft text-gold-dark",
  failed: "bg-rose-soft text-rose",
  cancelled: "bg-plum-50 text-muted",
  sent: "bg-leaf-soft text-leaf",
  manual: "bg-gold-soft text-gold-dark",
  skipped: "bg-plum-50 text-muted",
  queued: "bg-plum-50 text-plum",
  active: "bg-leaf-soft text-leaf",
  lapsed: "bg-gold-soft text-gold-dark",
  opted_out: "bg-rose-soft text-rose",
  suggested: "bg-gold-soft text-gold-dark",
  approved: "bg-plum-100 text-plum-500",
  posted: "bg-leaf-soft text-leaf",
  rejected: "bg-rose-soft text-rose",
  new: "bg-gold-soft text-gold-dark",
  prayed: "bg-leaf-soft text-leaf",
  closed: "bg-plum-50 text-muted",
  connected: "bg-leaf-soft text-leaf",
  error: "bg-rose-soft text-rose",
  not_connected: "bg-plum-50 text-muted",
};

const STATUS_TEXT: Record<string, string> = {
  pending_approval: "Waiting for approval", partly_failed: "Partly failed", manual: "Volunteer to post",
  opted_out: "Opted out", not_connected: "Not connected",
};

export const CHANNEL_NAME: Record<string, string> = { whatsapp: "WhatsApp", facebook: "Facebook", instagram: "Instagram", website: "Website", telegram: "Telegram", email: "Email", youtube: "YouTube", tiktok: "TikTok", x: "X" };
export const channelName = (k: string) => CHANNEL_NAME[k] ?? k;

export function Status({ value }: { value: string }) {
  const text = STATUS_TEXT[value] ?? value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
  return <span className={`chip ${STATUS_STYLE[value] ?? ""}`}>{text}</span>;
}

export function Page({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-plum break-words">{title}</h1>
          {subtitle && <div className="text-sm text-muted mt-0.5 max-w-3xl">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

/** A row of pill tabs. */
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="tablist">
      {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)} className={`chip px-3 py-1 text-sm ${value === k ? "bg-plum-500 text-white" : "hover:bg-plum-100"}`}>{label}</button>)}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted mt-1">{hint}</span>}
    </label>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-2 sm:p-4" onMouseDown={onClose}>
      <div className={`card w-full p-4 sm:p-5 ${wide ? "max-w-4xl" : "max-w-xl"} my-2 sm:my-8`} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-bold text-plum">{title}</h2>
          <button className="p-1 rounded-lg hover:bg-plum-50" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="text-center text-muted py-6 text-sm">{children}</div>;
}

/** A quiet button that unfolds older items, so pages open on what is current. */
export function FoldButton({ open, onToggle, label, count }: { open: boolean; onToggle: () => void; label: string; count: number }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle}
      className="w-full flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-bold text-plum-500 hover:bg-plum-50 transition">
      {open ? `Hide ${label}` : `Show ${label} (${count})`}<span aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`}>▾</span>
    </button>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="rounded-lg bg-rose-soft text-rose px-3 py-2 text-sm font-bold">{(error as Error).message}</div>;
}

export function Checkboxes({ options, value, onChange }: { options: { key: string; label: string; hint?: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o.key);
        return (
          <button type="button" key={o.key} title={o.hint}
            onClick={() => onChange(on ? value.filter((v) => v !== o.key) : [...value, o.key])}
            className={`rounded-lg border-2 px-2.5 py-1 text-sm font-bold transition ${on ? "border-plum-500 bg-plum-100 text-plum-500" : "border-plum-100 bg-white text-muted hover:border-plum-500"}`}>
            {on ? "✓ " : ""}{o.label}
          </button>
        );
      })}
    </div>
  );
}

export function fmtDateTime(v: string | Date | null | undefined): string {
  if (!v) return "–";
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(v));
}

export function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return "–";
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" }).format(new Date(v));
}

export async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); } catch { /* clipboard blocked */ }
}
