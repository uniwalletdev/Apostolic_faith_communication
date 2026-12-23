import sharp from "sharp";
import { LOGO_RATIO, logoDataUri } from "../brand.js";
import { wrap } from "./verseCard.js";

// Draws the picture at the top of a meeting reminder: a sunrise, daytime or
// evening scene chosen from the start time. Wide shape, because WhatsApp crops
// anything taller. It never shows a date, so one card serves a repeating meeting.

export interface MeetingCardInput {
  title: string;
  /** Hour of day (0-23) in the meeting's own time zone: picks the scene. */
  hour: number;
  /** e.g. "6:00am – 6:30am" */
  time: string;
  online: boolean;
}

export type Scene = "morning" | "day" | "evening";
export function sceneFor(hour: number): Scene {
  return hour >= 4 && hour < 11 ? "morning" : hour >= 11 && hour < 17 ? "day" : "evening";
}

const SCENES: Record<Scene, { sky: [string, string, string]; sun: string; far: string; near: string; hello: string; sunY: number }> = {
  morning: { sky: ["#24386A", "#B4597A", "#F7B267"], sun: "#FFE08A", far: "#5A3F6E", near: "#192441", hello: "GOOD MORNING", sunY: 470 },
  day:     { sky: ["#1E5AA8", "#3F8FD6", "#A9D8F5"], sun: "#FFE38A", far: "#2C6A8C", near: "#173A5E", hello: "YOU'RE INVITED", sunY: 215 },
  evening: { sky: ["#10192F", "#24386A", "#5B4B8A"], sun: "#F6EFD2", far: "#26305A", near: "#0C1426", hello: "GOOD EVENING", sunY: 190 },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function meetingCardSvg(input: MeetingCardInput): string {
  const W = 1200, H = 628;
  const scene = sceneFor(input.hour), s = SCENES[scene];
  const title = input.title.trim();
  const size = title.length <= 20 ? 72 : title.length <= 44 ? 58 : 46;
  let lines = wrap(title, Math.floor(1080 / size));
  if (lines.length > 3) lines = [...lines.slice(0, 2), lines[2].replace(/.{0,1}$/, "…")];
  const lineH = Math.round(size * 1.18);
  const firstY = 272 + (lines.length === 1 ? 40 : 0);
  const pillY = firstY + (lines.length - 1) * lineH + 44;
  const sunX = 930;
  const rays = scene === "evening" ? "" : Array.from({ length: 24 }, (_, i) => {
    const a = (i * Math.PI) / 12, r1 = 138, r2 = i % 2 ? 176 : 206;
    return `<line x1="${(sunX + Math.cos(a) * r1).toFixed(1)}" y1="${(s.sunY + Math.sin(a) * r1).toFixed(1)}" x2="${(sunX + Math.cos(a) * r2).toFixed(1)}" y2="${(s.sunY + Math.sin(a) * r2).toFixed(1)}"/>`;
  }).join("");
  const stars = scene !== "evening" ? "" : [[720, 90], [800, 230], [1090, 80], [1120, 300], [690, 330], [1050, 370], [590, 60]]
    .map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 2 ? 3 : 4.5}" fill="#FFF" fill-opacity="0.8"/>`).join("");
  const pillW = Math.round(input.time.length * 21 + 72);
  const logoW = 214, logoH = Math.round(logoW / LOGO_RATIO);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="${s.sky[0]}"/><stop offset="0.6" stop-color="${s.sky[1]}"/><stop offset="1" stop-color="${s.sky[2]}"/>
    </linearGradient>
    <radialGradient id="glow"><stop offset="0" stop-color="${s.sun}" stop-opacity="0.75"/><stop offset="1" stop-color="${s.sun}" stop-opacity="0"/></radialGradient>
    <linearGradient id="shade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#10192F" stop-opacity="0.62"/><stop offset="0.75" stop-color="#10192F" stop-opacity="0"/></linearGradient>
    <style>
      text { font-family: 'DejaVu Sans', Arial, sans-serif; font-weight: 700; }
      .t { font-family: 'DejaVu Serif', Georgia, serif; font-size: ${size}px; fill: #FFFFFF; }
    </style>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#sky)"/>
  ${stars}
  <circle cx="${sunX}" cy="${s.sunY}" r="330" fill="url(#glow)"/>
  <g stroke="${s.sun}" stroke-opacity="0.6" stroke-width="7" stroke-linecap="round">${rays}</g>
  <circle cx="${sunX}" cy="${s.sunY}" r="112" fill="${s.sun}"/>
  <path d="M0 520 C 200 450 380 560 600 500 S 980 440 1200 510 V628 H0 Z" fill="${s.far}"/>
  <path d="M0 580 C 260 520 470 610 720 565 S 1050 540 1200 575 V628 H0 Z" fill="${s.near}"/>
  <rect width="${W}" height="${H}" fill="url(#shade)"/>
  <image href="${logoDataUri("light")}" x="60" y="30" width="${logoW}" height="${logoH}"/>
  <text x="62" y="${firstY - size - 6}" font-size="25" letter-spacing="6" fill="#F8D35A">${s.hello}</text>
  ${lines.map((l, i) => `<text x="60" y="${firstY + i * lineH}" class="t">${esc(l)}</text>`).join("")}
  <rect x="60" y="${pillY}" width="${pillW}" height="72" rx="36" fill="#F2C314"/>
  <text x="${60 + pillW / 2}" y="${pillY + 48}" font-size="34" text-anchor="middle" fill="#192441">${esc(input.time)}</text>
  ${input.online ? `<text x="${60 + pillW + 28}" y="${pillY + 46}" font-size="28" fill="#FFFFFF">Online</text>` : ""}
</svg>`;
}

export async function renderMeetingCard(input: MeetingCardInput): Promise<Buffer> {
  return sharp(Buffer.from(meetingCardSvg(input))).png({ compressionLevel: 9 }).toBuffer();
}
