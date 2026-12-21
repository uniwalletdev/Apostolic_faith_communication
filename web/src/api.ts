// Tiny client for the AFM Connect API.

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    credentials: "same-origin",
    headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`);
  return data as T;
}

export interface Me {
  id: string; email: string; name: string | null; is_national_admin: boolean;
  roles: { location_id: string; role: "location_admin" | "pastor" | "media" }[];
}
export interface Location { id: string; code: string; name: string; kind: "hq" | "church" | "group" | "european_group"; country: string; meeting_note: string | null; active: boolean }
export interface FieldSpec { key: string; label: string; help?: string; placeholder?: string; link?: { href: string; text: string }; advanced?: boolean }
export interface ChannelInfo { key: string; label: string; howToConnect: string; configFields: FieldSpec[]; secretFields: FieldSpec[]; assisted: boolean }
export interface Lookups {
  locations: Location[];
  lists: { key: string; name: string; description: string }[];
  channels: ChannelInfo[];
  modules: { key: string; name: string; description: string }[];
  publicBaseUrl: string;
  /** The API server itself (e.g. on Railway), for webhooks platforms call directly. */
  apiBaseUrl: string;
}

export type Action = "view" | "edit_content" | "approve" | "members" | "manage";
const ALLOWED: Record<Action, string[]> = {
  view: ["location_admin", "pastor", "media"],
  edit_content: ["location_admin", "pastor", "media"],
  approve: ["location_admin", "pastor"],
  members: ["location_admin", "pastor"],
  manage: ["location_admin"],
};

/** Mirrors the server's permission rules so the screens only offer what will work. */
export function can(me: Me, action: Action, locationId: string | null): boolean {
  if (me.is_national_admin) return true;
  if (locationId === null) return action === "view";
  return me.roles.some((r) => r.location_id === locationId && ALLOWED[action].includes(r.role));
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}
