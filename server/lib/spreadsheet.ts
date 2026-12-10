import { inflateRawSync } from "node:zlib";

// Reads the files churches actually keep contact lists in: Excel (.xlsx),
// CSV / tab-separated text, and phone contact exports (.vcf). It returns a
// plain grid of text so the import screen can show it and let staff choose
// which column is which. No third-party parser: .xlsx is zipped XML.

export type Grid = string[][];

export class SpreadsheetError extends Error {}

export function readSpreadsheet(filename: string, data: Buffer): Grid {
  const ext = (filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "");
  const isZip = data.length > 4 && data.readUInt32LE(0) === 0x04034b50;
  if (ext === "xlsx" || ext === "xlsm" || (isZip && ext !== "ods")) return readXlsx(data);
  if (ext === "xls" || (data.length > 8 && data.readUInt32BE(0) === 0xd0cf11e0))
    throw new SpreadsheetError("This is an old Excel 97–2003 file (.xls). In Excel choose File › Save As › Excel Workbook (.xlsx) or CSV, then upload that.");
  if (ext === "ods" || ext === "numbers")
    throw new SpreadsheetError("Please export this file as Excel (.xlsx) or CSV first, then upload that.");
  const text = decodeText(data);
  if (ext === "vcf" || /^BEGIN:VCARD/im.test(text.slice(0, 2000))) return readVcf(text);
  return readDelimited(text);
}

function decodeText(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString("utf16le");
  let s = data.toString("utf8");
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  // Files saved by older Excel are often Windows-1252: show £ and accents properly.
  if (s.includes("�")) s = data.toString("latin1");
  return s;
}

/** CSV with commas, semicolons or tabs, including quoted fields with commas and line breaks. */
export function readDelimited(text: string): Grid {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1]);
  const sep = counts[0][1] > 1 ? counts[0][0] : ",";
  const rows: Grid = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return clean(rows);
}

/** Phone contacts exported as vCards: one row per contact (name, phone, email). */
export function readVcf(text: string): Grid {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const rows: Grid = [["Name", "Phone", "Email"]];
  for (const card of unfolded.split(/BEGIN:VCARD/i).slice(1)) {
    const prop = (name: string) => card.match(new RegExp(`^(?:item\\d+\\.)?${name}(?:;[^:\\r\\n]*)?:(.*)$`, "im"))?.[1]?.trim() ?? "";
    let name = prop("FN");
    if (!name) { const [last = "", first = ""] = prop("N").split(";"); name = `${first} ${last}`.trim(); }
    const tels = [...card.matchAll(/^(?:item\d+\.)?TEL([^:\r\n]*):(.*)$/gim)];
    const tel = (tels.find((t) => /cell|mobile|iphone|whatsapp/i.test(t[1])) ?? tels[0])?.[2]?.replace(/^tel:/i, "").trim() ?? "";
    rows.push([unescapeVcf(name), tel, prop("EMAIL")]);
  }
  return clean(rows);
}

const unescapeVcf = (s: string) => s.replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\n/gi, " ");

// ---------------------------------------------------------------- xlsx

function unzip(data: Buffer): Map<string, () => Buffer> {
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new SpreadsheetError("This file looks damaged. Open it in Excel and save it again.");
  const count = data.readUInt16LE(eocd + 10);
  let p = data.readUInt32LE(eocd + 16);
  const files = new Map<string, () => Buffer>();
  for (let n = 0; n < count && data.readUInt32LE(p) === 0x02014b50; n++) {
    const method = data.readUInt16LE(p + 10);
    const size = data.readUInt32LE(p + 20);
    const nameLen = data.readUInt16LE(p + 28), extraLen = data.readUInt16LE(p + 30), commentLen = data.readUInt16LE(p + 32);
    const local = data.readUInt32LE(p + 42);
    const name = data.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    files.set(name, () => {
      const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
      const raw = data.subarray(start, start + size);
      if (method === 0) return raw;
      if (method === 8) return inflateRawSync(raw, { maxOutputLength: 200 * 1024 * 1024 });
      throw new SpreadsheetError("This spreadsheet uses compression we can't read. Save it again as .xlsx or CSV.");
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const decodeXml = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-f]+|#\d+);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === "lt") return "<"; if (k === "gt") return ">"; if (k === "quot") return '"'; if (k === "apos") return "'"; if (k === "amp") return "&";
    return String.fromCodePoint(k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  });

/** All the text inside <t> elements (handles rich text runs). */
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join("");

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Numbers come back as Excel wrote them; turn 4.477E+11 back into digits. */
function numberText(v: string): string {
  if (/e\+?\d+$/i.test(v)) { const n = Number(v); if (Number.isFinite(n) && Number.isInteger(n)) return BigInt(n).toString(); }
  return v;
}

export function readXlsx(data: Buffer): Grid {
  const files = unzip(data);
  const get = (name: string) => files.get(name)?.().toString("utf8");
  const workbook = get("xl/workbook.xml");
  if (!workbook) throw new SpreadsheetError("This doesn't look like an Excel workbook. Save it as .xlsx or CSV and try again.");

  // First visible sheet in the workbook's own order.
  const sheets = [...workbook.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => m[1]);
  const first = sheets.find((a) => !/state="(hidden|veryHidden)"/.test(a)) ?? sheets[0];
  const rid = first?.match(/r:id="([^"]+)"/)?.[1];
  const rels = get("xl/_rels/workbook.xml.rels") ?? "";
  const target = [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => m[1]).find((a) => a.includes(`Id="${rid}"`))?.match(/Target="([^"]+)"/)?.[1];
  const sheetPath = target ? (target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`) : "xl/worksheets/sheet1.xml";
  const sheet = get(sheetPath) ?? get("xl/worksheets/sheet1.xml");
  if (!sheet) throw new SpreadsheetError("The first sheet in this workbook is empty.");

  const shared = [...(get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const rows: Grid = [];
  for (const r of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    let next = 0;
    for (const c of (r[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], body = c[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1];
      const i = ref ? colIndex(ref) : next;
      next = i + 1;
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = "";
      if (type === "s") value = shared[Number(v)] ?? "";
      else if (type === "inlineStr") value = textOf(body);
      else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
      else if (v !== undefined) value = type === "str" ? decodeXml(v) : numberText(decodeXml(v));
      while (row.length < i) row.push("");
      row[i] = value;
    }
    rows.push(row);
  }
  return clean(rows);
}

function clean(rows: Grid): Grid {
  const out = rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
  const width = Math.max(0, ...out.map((r) => r.length));
  return out.map((r) => [...r, ...Array(width - r.length).fill("")]);
}

// ---------------------------------------------------------------- columns

export interface ColumnGuess { hasHeader: boolean; name: number; first: number; last: number; phone: number; email: number }

/** Works out which column holds what, from the header names or, failing that, the values. */
export function guessColumns(grid: Grid): ColumnGuess {
  const head = (grid[0] ?? []).map((h) => h.toLowerCase());
  const find = (re: RegExp, not?: RegExp) => head.findIndex((h) => re.test(h) && !(not && not.test(h)));
  const g: ColumnGuess = {
    hasHeader: false,
    phone: find(/whatsapp|mobile|cell|phone|tel|number|contact no/, /home|work|office|landline/),
    email: find(/e-?mail/),
    first: find(/first|given|forename/),
    last: find(/last|surname|family/),
    name: find(/name|member|person/, /first|given|forename|last|surname|family|user|church|branch|location/),
  };
  if (g.phone < 0) g.phone = find(/whatsapp|mobile|cell|phone|tel/);
  g.hasHeader = [g.phone, g.email, g.first, g.last, g.name].some((i) => i >= 0) && !looksLikePhone(grid[0]?.[g.phone] ?? "");
  if (!g.hasHeader) {
    // No header row: pick columns by their contents.
    const sample = grid.slice(0, 50);
    const width = grid[0]?.length ?? 0;
    const score = (test: (s: string) => boolean) => {
      let best = -1, bestN = 0;
      for (let c = 0; c < width; c++) { const n = sample.filter((r) => test(r[c] ?? "")).length; if (n > bestN) { best = c; bestN = n; } }
      return best;
    };
    g.phone = score(looksLikePhone);
    g.email = score((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
    g.name = score((s) => /^[\p{L}][\p{L} .'-]{1,}$/u.test(s) && !looksLikePhone(s));
    g.first = g.last = -1;
  }
  return g;
}

export function looksLikePhone(s: string): boolean {
  const d = s.replace(/[\s()+.-]/g, "");
  return /^\d{9,15}$/.test(d);
}
