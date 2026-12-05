import rrulePkg from "rrule";
import { fromWallTime, toWallTime } from "./time.js";

const { RRule, rrulestr } = rrulePkg as unknown as typeof import("rrule");

/** Ready-made repeat patterns offered in the back office. */
export type RepeatPreset =
  | "none" | "daily" | "weekdays" | "weekly" | "fortnightly"
  | "monthly_day" | "monthly_weekday" | "quarterly_weekday" | "yearly";

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Which week of the month a date falls in: 1-4, or -1 for "last" when it is the final one. */
function nthOfMonth(day: number, daysInMonth: number): number {
  const n = Math.ceil(day / 7);
  return day + 7 > daysInMonth && n >= 4 ? -1 : n;
}

/**
 * Builds an iCalendar RRULE for a preset, anchored on the first occurrence's
 * local date (e.g. "first Sunday" comes from the start date being a first Sunday).
 */
export function presetToRule(preset: RepeatPreset, start: Date, tz: string): string | null {
  const w = toWallTime(start, tz);
  const dim = new Date(Date.UTC(w.year, w.month, 0)).getUTCDate();
  const nth = nthOfMonth(w.day, dim);
  const byday = `${nth > 0 ? "+" + nth : nth}${DAY_CODES[w.weekday]}`;
  switch (preset) {
    case "none": return null;
    case "daily": return "FREQ=DAILY";
    case "weekdays": return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
    case "weekly": return `FREQ=WEEKLY;BYDAY=${DAY_CODES[w.weekday]}`;
    case "fortnightly": return `FREQ=WEEKLY;INTERVAL=2;BYDAY=${DAY_CODES[w.weekday]}`;
    case "monthly_day": return `FREQ=MONTHLY;BYMONTHDAY=${w.day}`;
    case "monthly_weekday": return `FREQ=MONTHLY;BYDAY=${byday}`;
    case "quarterly_weekday": return `FREQ=MONTHLY;INTERVAL=3;BYDAY=${byday}`;
    case "yearly": return `FREQ=YEARLY;BYMONTH=${w.month};BYMONTHDAY=${w.day}`;
  }
}

/** Throws if the rule is not a valid RRULE. Accepts an optional "RRULE:" prefix. */
export function validateRule(rule: string): string {
  const clean = rule.replace(/^RRULE:/i, "").trim();
  if (/DTSTART|\n/i.test(clean)) throw new Error("Repeat rule must not contain DTSTART or line breaks");
  RRule.parseString(clean); // throws on invalid input
  if (!/FREQ=/i.test(clean)) throw new Error("Repeat rule needs FREQ");
  return clean.toUpperCase();
}

/** Plain-English description, e.g. "every week on Wednesday". */
export function describeRule(rule: string | null): string {
  if (!rule) return "Does not repeat";
  try {
    const text = RRule.fromString(rule).toText();
    return text.charAt(0).toUpperCase() + text.slice(1);
  } catch {
    return rule;
  }
}

export interface Occurrence { start: Date; end: Date }

/**
 * Occurrences of an event between `from` and `to` (inclusive). Repetition is
 * computed in the event's local time so 06:00 stays 06:00 after clock changes.
 */
export function occurrences(
  ev: { starts_at: Date; duration_minutes: number; repeat_rule: string | null; timezone: string },
  from: Date,
  to: Date,
  limit = 500,
): Occurrence[] {
  const dur = ev.duration_minutes * 60_000;
  if (!ev.repeat_rule) {
    const s = ev.starts_at;
    return s >= from && s <= to ? [{ start: s, end: new Date(s.getTime() + dur) }] : [];
  }
  const w = toWallTime(ev.starts_at, ev.timezone);
  // "Floating" dates: local wall time stored as if it were UTC.
  const floatStart = new Date(Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute));
  const pad = 2 * 86_400_000;
  const rule = rrulestr(`RRULE:${ev.repeat_rule}`, { dtstart: floatStart });
  const floats = rule.between(new Date(from.getTime() - pad), new Date(to.getTime() + pad), true).slice(0, limit + 10);
  const out: Occurrence[] = [];
  for (const f of floats) {
    const start = fromWallTime(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate(), f.getUTCHours(), f.getUTCMinutes(), ev.timezone);
    if (start >= from && start <= to) out.push({ start, end: new Date(start.getTime() + dur) });
    if (out.length >= limit) break;
  }
  return out;
}
