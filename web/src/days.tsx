// Choosing the days of the week something goes out (memory verses etc.).
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FULL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // Monday first, as in the UK
const order = (d: number) => (d + 6) % 7;

export function sortDays(days: number[]): number[] {
  return [...new Set(days)].sort((a, b) => order(a) - order(b));
}

/** "Every day", "Weekdays", "Mondays", "Mon, Wed and Fri". */
export function describeDays(days: number[] | undefined): string {
  const d = sortDays(days ?? []);
  if (!d.length) return "No days";
  if (d.length === 7) return "Every day";
  if (d.length === 5 && [1, 2, 3, 4, 5].every((x) => d.includes(x))) return "Weekdays";
  if (d.length === 1) return FULL[d[0]];
  const n = d.map((x) => SHORT[x]);
  return `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

export function DayPicker({ value, onChange }: { value: number[]; onChange: (days: number[]) => void }) {
  const toggle = (d: number) => {
    const next = value.includes(d) ? value.filter((x) => x !== d) : [...value, d];
    if (next.length) onChange(sortDays(next)); // at least one day
  };
  const preset = (days: number[], label: string) => {
    const on = sortDays(value).join() === sortDays(days).join();
    return <button type="button" onClick={() => onChange(sortDays(days))} className={`chip px-2 py-0.5 text-[11px] ${on ? "bg-plum-500 text-white" : ""}`}>{label}</button>;
  };
  return (
    <div className="flex flex-col gap-1.5 min-w-[230px]">
      <div className="flex flex-wrap gap-1">
        {preset([0, 1, 2, 3, 4, 5, 6], "Every day")}
        {preset([1, 2, 3, 4, 5], "Weekdays")}
        {preset([value[0] ?? 1], "Once a week")}
      </div>
      <div className="flex gap-1" role="group" aria-label="Days of the week">
        {WEEK.map((d) => (
          <button type="button" key={d} aria-pressed={value.includes(d)} onClick={() => toggle(d)}
            className={`w-8 h-8 rounded-lg text-xs font-bold border ${value.includes(d) ? "bg-plum text-white border-plum" : "bg-white text-plum border-plum-100 hover:border-plum-500"}`}>
            {SHORT[d].slice(0, 2)}
          </button>
        ))}
      </div>
    </div>
  );
}
