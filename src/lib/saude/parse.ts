import type { Marker } from "./types";

export interface ParsedRow {
  name: string;
  value: string;
  known: boolean;
  include: boolean;
}
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Pulls dd/mm/yyyy dates written in the text; never guesses one. */
export function findDates(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(\d{2})[/.-](\d{2})[/.-](\d{4})\b/g)) {
    const [, d, mo, y] = m;
    const iso = `${y}-${mo}-${d}`;
    const dt = new Date(iso + "T00:00:00Z");
    if (!Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso) out.add(iso);
  }
  return [...out];
}

/** Finds a value written right after each marker name; unknown name/number lines come unselected. */
export function parseText(text: string, markers: Marker[]): ParsedRow[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows: ParsedRow[] = [];
  const used = new Set<number>();
  for (const mk of markers) {
    const key = norm(mk.n);
    if (key.length < 2) continue;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
      const idx = norm(line).indexOf(key);
      if (idx < 0) continue;
      const rest = line.slice(idx + mk.n.length);
      const num = rest.match(/(-?\d+(?:[.,]\d+)*)/);
      if (num?.[1]) {
        rows.push({ name: mk.n, value: num[1], known: true, include: true });
        used.add(i);
        break;
      }
    }
  }
  lines.forEach((line, i) => {
    if (used.has(i)) return;
    const m = line.match(/^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 ()\-/]{1,40}?)[\s:.]{1,}(-?\d+(?:[.,]\d+)*)\s*([a-zA-Zµ%/³²]*)/);
    if (m?.[1] && m[2] && !rows.some((r) => norm(r.name) === norm(m[1]!.trim())))
      rows.push({ name: m[1].trim(), value: m[2] + (m[3] ? " " + m[3] : ""), known: false, include: false });
  });
  return rows;
}