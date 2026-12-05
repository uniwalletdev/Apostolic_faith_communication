import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('tailwindcss').Config} */
export default {
  content: [path.join(here, "index.html"), path.join(here, "src/**/*.{ts,tsx}")],
  theme: {
    extend: {
      colors: {
        ink: "#1A1033",
        plum: { DEFAULT: "#2B1856", 600: "#3A2470", 500: "#5B2EA6", 100: "#EDE6FA", 50: "#F3EFFA" },
        gold: { DEFAULT: "#E0A526", soft: "#F8EBC6", dark: "#7A5200" },
        leaf: { DEFAULT: "#1E9E5A", soft: "#E3F4EA" },
        rose: { DEFAULT: "#D93B5C", soft: "#FBE3E8" },
        muted: "#6B6480",
      },
      fontFamily: {
        serif: ["Cambria", "Caladea", "Georgia", "serif"],
        sans: ["Calibri", "Carlito", "Segoe UI", "Arial", "sans-serif"],
      },
      boxShadow: { card: "0 2px 10px rgba(43,24,86,.08)" },
    },
  },
  plugins: [],
};
