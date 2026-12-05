// Small timezone helpers built on Intl, so repeating events stay at the same
// local time (e.g. 06:00 in London) across summer and winter time.

export interface WallTime {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sunday
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The local wall-clock time of an instant in a timezone. */
export function toWallTime(date: Date, tz: string): WallTime {
  const parts: Record<string, string> = {};
  for (const p of fmt(tz).formatToParts(date)) parts[p.type] = p.value;
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), weekday: WEEKDAYS[parts.weekday],
  };
}

function offsetMs(date: Date, tz: string): number {
  const w = toWallTime(date, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, date.getUTCSeconds());
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The instant at which the clock in `tz` shows the given wall time. */
export function fromWallTime(year: number, month: number, day: number, hour: number, minute: number, tz: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let result = guess - offsetMs(new Date(guess), tz);
  // Re-check once: the offset can differ either side of a clock change.
  result = guess - offsetMs(new Date(result), tz);
  return new Date(result);
}

export function formatLocal(date: Date, tz: string, opts: Intl.DateTimeFormatOptions = {}): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }).format(date);
}

/** e.g. "Wednesday 3 December, 7:30pm" */
export function friendlyDateTime(date: Date, tz: string): string {
  const d = formatLocal(date, tz, { weekday: "long", day: "numeric", month: "long" });
  return `${d}, ${friendlyTime(date, tz)}`;
}

/** e.g. "7:30pm", "6am" */
export function friendlyTime(date: Date, tz: string): string {
  const w = toWallTime(date, tz);
  const h = w.hour % 12 === 0 ? 12 : w.hour % 12;
  const ampm = w.hour < 12 ? "am" : "pm";
  return w.minute === 0 ? `${h}${ampm}` : `${h}:${String(w.minute).padStart(2, "0")}${ampm}`;
}
