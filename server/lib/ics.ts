import { occurrences } from "./recurrence.js";

export interface IcsEvent {
  id: string;
  title: string;
  description: string | null;
  venue: string | null;
  join_url: string | null;
  starts_at: Date;
  duration_minutes: number;
  repeat_rule: string | null;
  timezone: string;
  reminder_offsets: number[];
}

function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** Folds long lines at 75 octets as the iCalendar standard requires. */
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (Buffer.byteLength(rest) > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut)) > 75) cut--;
    out.push(rest.slice(0, cut));
    rest = " " + rest.slice(cut);
  }
  out.push(rest);
  return out.join("\r\n");
}

/**
 * A subscribable calendar. Each occurrence is written out in UTC, which every
 * phone calendar understands, covering the past week and the next 12 weeks.
 */
export function buildCalendar(name: string, events: IcsEvent[], now = new Date()): string {
  const from = new Date(now.getTime() - 7 * 86_400_000);
  const to = new Date(now.getTime() + 84 * 86_400_000);
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Apostolic Faith Mission UK//AFM Connect//EN",
    "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${esc(name)}`, "X-WR-TIMEZONE:Europe/London",
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H",
  ];
  for (const ev of events) {
    for (const occ of occurrences(ev, from, to)) {
      const desc = [ev.description, ev.join_url ? `Join: ${ev.join_url}` : null].filter(Boolean).join("\n\n");
      lines.push(
        "BEGIN:VEVENT",
        `UID:${ev.id}-${stamp(occ.start)}@afm-connect`,
        `DTSTAMP:${stamp(now)}`,
        `DTSTART:${stamp(occ.start)}`,
        `DTEND:${stamp(occ.end)}`,
        `SUMMARY:${esc(ev.title)}`,
      );
      if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
      const where = ev.join_url ?? ev.venue;
      if (where) lines.push(`LOCATION:${esc(where)}`);
      if (ev.join_url) lines.push(`URL:${ev.join_url}`);
      const alarm = ev.reminder_offsets.length ? Math.min(...ev.reminder_offsets) : 30;
      lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(ev.title)}`, `TRIGGER:-PT${alarm}M`, "END:VALARM", "END:VEVENT");
    }
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
