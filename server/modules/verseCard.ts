import sharp from "sharp";

// Draws a branded memory-verse card as a PNG, in square (feed) or tall
// (stories/status) shape. Pure SVG rendered by sharp, so no design tool needed.

export type CardShape = "square" | "story";

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function wrap(text: string, maxChars: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (line && (line + " " + w).length > maxChars) {
      lines.push(line);
      line = w;
    } else line = line ? line + " " + w : w;
  }
  if (line) lines.push(line);
  return lines;
}

export interface CardInput {
  verse: string;
  reference: string;
  label?: string;      // e.g. "MEMORY VERSE"
  subtitle?: string;   // e.g. "Week of 30 November"
  footer?: string;
  theme?: CardTheme;
}

/** Colours per age group: bright for children, cooler for youth, the church navy and gold for adults. */
export type CardTheme = "adults" | "youth" | "juniors" | "children";
const THEMES: Record<CardTheme, { from: string; to: string; text: string; accent: string; sub: string; badgeText: string }> = {
  adults:   { from: "#15233C", to: "#24386A", text: "#FFFFFF", accent: "#F2C314", sub: "#E2D4E1", badgeText: "#192441" },
  youth:    { from: "#0B4F52", to: "#0B8A8F", text: "#FFFFFF", accent: "#F8C24A", sub: "#CDEFEF", badgeText: "#0B4F52" },
  juniors:  { from: "#173F8A", to: "#2D7FE0", text: "#FFFFFF", accent: "#F8C24A", sub: "#D6E6FB", badgeText: "#173F8A" },
  children: { from: "#FFD45C", to: "#F59E2B", text: "#192441", accent: "#24386A", sub: "#2E3A5C", badgeText: "#FFFFFF" },
};

export function verseCardSvg(input: CardInput, shape: CardShape = "square"): string {
  const W = 1080, H = shape === "square" ? 1080 : 1920;
  const len = input.verse.length;
  const size = len < 90 ? 64 : len < 160 ? 54 : len < 240 ? 46 : 40;
  const maxChars = Math.round(1700 / size);
  const lines = wrap(`“${input.verse.trim().replace(/^[“"]|[”"]$/g, "")}”`, maxChars);
  const lineH = Math.round(size * 1.35);
  const blockH = lines.length * lineH;
  const centerY = H / 2 + (shape === "square" ? 10 : 0);
  const firstY = centerY - blockH / 2 + size * 0.8;
  const refY = firstY + blockH + 40;
  const text = lines
    .map((l, i) => `<text x="${W / 2}" y="${Math.round(firstY + i * lineH)}" class="v">${escapeXml(l)}</text>`)
    .join("");
  const top = shape === "square" ? 150 : 330;
  const bottom = H - (shape === "square" ? 90 : 220);
  const t = THEMES[input.theme ?? "adults"];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${t.from}"/><stop offset="1" stop-color="${t.to}"/>
    </linearGradient>
    <style>
      .v { font-family: 'DejaVu Serif', 'Caladea', Georgia, serif; font-size: ${size}px; font-weight: 700; fill: ${t.text}; text-anchor: middle; }
      .ref { font-family: 'DejaVu Serif', Georgia, serif; font-size: ${Math.round(size * 0.72)}px; font-style: italic; fill: ${t.accent}; text-anchor: middle; }
      .lab { font-family: 'DejaVu Sans', Arial, sans-serif; font-size: 34px; font-weight: 700; letter-spacing: 8px; fill: ${t.accent}; text-anchor: middle; }
      .sub { font-family: 'DejaVu Sans', Arial, sans-serif; font-size: 28px; fill: ${t.sub}; text-anchor: middle; }
      .foot { font-family: 'DejaVu Sans', Arial, sans-serif; font-size: 28px; font-weight: 700; fill: ${t.text}; text-anchor: middle; }
    </style>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <circle cx="${W - 60}" cy="80" r="260" fill="none" stroke="${t.accent}" stroke-opacity="0.25" stroke-width="3"/>
  <circle cx="60" cy="${H - 60}" r="220" fill="none" stroke="${t.accent}" stroke-opacity="0.18" stroke-width="3"/>
  <circle cx="${W / 2}" cy="${top - 70}" r="34" fill="${t.accent}"/>
  <path d="M${W / 2 - 4} ${top - 92} h8 v14 h12 v8 h-12 v28 h-8 v-28 h-12 v-8 h12 z" fill="${t.badgeText}"/>
  <text x="${W / 2}" y="${top}" class="lab">${escapeXml(input.label ?? "MEMORY VERSE")}</text>
  ${input.subtitle ? `<text x="${W / 2}" y="${top + 48}" class="sub">${escapeXml(input.subtitle)}</text>` : ""}
  ${text}
  <text x="${W / 2}" y="${Math.round(refY)}" class="ref">— ${escapeXml(input.reference)}</text>
  <rect x="${W / 2 - 60}" y="${bottom - 62}" width="120" height="4" rx="2" fill="${t.accent}"/>
  <text x="${W / 2}" y="${bottom}" class="foot">${escapeXml(input.footer ?? "Apostolic Faith Mission UK · apostolicfaith.org.uk")}</text>
</svg>`;
}

export async function renderVerseCard(input: CardInput, shape: CardShape = "square"): Promise<Buffer> {
  return sharp(Buffer.from(verseCardSvg(input, shape))).png({ compressionLevel: 9 }).toBuffer();
}
