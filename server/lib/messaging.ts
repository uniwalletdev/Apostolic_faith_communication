// WhatsApp rules: the church may message a member free of charge, with any
// content, for 24 hours after that member last messaged the church.

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when a free message can still be sent at `at` (with a safety margin). */
export function isWindowOpen(lastInboundAt: Date | null | undefined, at: Date = new Date(), marginMinutes = 5): boolean {
  if (!lastInboundAt) return false;
  return at.getTime() < lastInboundAt.getTime() + DAY_MS - marginMinutes * 60_000;
}

/** When the window closes, or null when it is not open. */
export function windowClosesAt(lastInboundAt: Date | null | undefined): Date | null {
  return lastInboundAt ? new Date(lastInboundAt.getTime() + DAY_MS) : null;
}

/** Normalises a phone number to WhatsApp's format: digits only, with country code. UK numbers default. */
export function normalisePhone(input: string, defaultCountryCode = "44"): string | null {
  let d = input.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = defaultCountryCode + d.slice(1);
  // Excel drops the leading 0 of UK mobiles (07700 900123 -> 7700900123).
  // No real international number is 10 digits starting with 7, so restore it.
  else if (defaultCountryCode === "44" && /^7\d{9}$/.test(d)) d = "44" + d;
  d = d.replace(/\D/g, "");
  return d.length >= 10 && d.length <= 15 ? d : null;
}

export type Inbound =
  | { kind: "join"; code?: string }
  | { kind: "stop" }
  | { kind: "amen" }
  | { kind: "pray"; text: string }
  | { kind: "help" }
  | { kind: "button"; id: string }
  | { kind: "other"; text: string };

/**
 * Understands what a member sent. Keywords are case-insensitive and may be
 * followed by extra words, e.g. "JOIN BEXLEY" or "PRAY for my exams".
 */
export function parseInbound(text: string | undefined, buttonId?: string): Inbound {
  if (buttonId) return { kind: "button", id: buttonId };
  const t = (text ?? "").trim();
  const [first = "", ...rest] = t.split(/\s+/);
  const word = first.toUpperCase().replace(/[^A-Z]/g, "");
  const tail = rest.join(" ").trim();
  switch (word) {
    case "JOIN": case "START": case "SUBSCRIBE":
      return tail ? { kind: "join", code: tail.toUpperCase().replace(/[^A-Z]/g, "") } : { kind: "join" };
    case "STOP": case "UNSUBSCRIBE": case "CANCEL": case "QUIT":
      return { kind: "stop" };
    case "AMEN": return { kind: "amen" };
    case "PRAY": case "PRAYER":
      return tail ? { kind: "pray", text: tail } : { kind: "help" };
    case "HELP": case "MENU": return { kind: "help" };
    default: return { kind: "other", text: t };
  }
}
