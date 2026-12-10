import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('tailwindcss').Config} */
export default {
  content: [path.join(here, "index.html"), path.join(here, "src/**/*.{ts,tsx}")],
  theme: {
    extend: {
      colors: {
        ink: "#1A2332",
        // Colours from apostolicfaith.org.uk: navy, gold, cream and lilac.
        plum: { DEFAULT: "#192441", 600: "#15233C", 500: "#24386A", 100: "#E2D4E1", 50: "#FCF9F2" },
        gold: { DEFAULT: "#F2C314", soft: "#FBF0C4", dark: "#6B5300" },
        leaf: { DEFAULT: "#1E9E5A", soft: "#E3F4EA" },
        rose: { DEFAULT: "#D93B5C", soft: "#FBE3E8" },
        muted: "#737373",
      },
      fontFamily: {
        serif: ["Futura PT", "Century Gothic", "Jost", "Trebuchet MS", "sans-serif"],
        sans: ["DM Sans", "Segoe UI", "Roboto", "Arial", "sans-serif"],
      },
      boxShadow: { card: "0 2px 10px rgba(25,36,65,.08)" },
    },
  },
  plugins: [],
};
