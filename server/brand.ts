import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The church logo ("Jesus · The Light of the World"), used on memory-verse cards
// and sermon clips. "dark" has black tagline text for light backgrounds; "light"
// has white tagline text for the navy designs.

export type LogoVariant = "dark" | "light";

const here = path.dirname(fileURLToPath(import.meta.url));
// Works from source (server/) and from the compiled build (dist/server/).
const dirs = [path.join(here, "assets"), path.join(here, "../../server/assets")];

export function logoPath(variant: LogoVariant): string {
  const file = variant === "light" ? "logo-light.png" : "logo.png";
  for (const d of dirs) if (existsSync(path.join(d, file))) return path.join(d, file);
  throw new Error(`church logo ${file} not found`);
}

const cache = new Map<LogoVariant, string>();
export function logoDataUri(variant: LogoVariant): string {
  let v = cache.get(variant);
  if (!v) { v = "data:image/png;base64," + readFileSync(logoPath(variant)).toString("base64"); cache.set(variant, v); }
  return v;
}

/** Logo width ÷ height. */
export const LOGO_RATIO = 702 / 336;
