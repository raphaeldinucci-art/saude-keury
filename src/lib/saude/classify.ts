import type { HistoryEntry, Marker, Status, Tone } from "./types";

export const STATUS_LABEL: Record<Status, string> = {
  ok: "Normal",
  high: "Alto",
  low: "Baixo",
  conditional: "Condicional",
  watch: "Acompanhar",
  missing: "Ausente",
  neutral: "Neutro",
};
const TONE_LABEL: Record<Tone, string> = {
  green: "Dentro da referência",
  orange: "Desvio leve",
  red: "Prioridade",
  gray: "Indefinido",
};

/** Parses "12", "12,5", "1.234,5" (pt-BR) or "12.5"; returns null for anything else. */
export function parseNumber(raw: string): number | null {
  const m = raw.trim().match(/^(-?[\d.,]+)\s*[a-zA-Zµμ%/³²³\s.]*$/);
  if (!m || !m[1]) return null;
  let s = m[1];
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d+(,\d+)?$/.test(s)) s = s.replace(",", ".");
  else if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Only plain "min - max" / "min a max" ranges count as simple. */
export function parseSimpleRange(r: string): { min: number; max: number } | null {
  const m = r.trim().match(/^(-?\d[\d.,]*)\s*(?:-|–|—|a|até)\s*(-?\d[\d.,]*)\s*[a-zA-Zµμ%/³²\s.]*$/i);
  if (!m || !m[1] || !m[2]) return null;
  const min = parseNumber(m[1]);
  const max = parseNumber(m[2]);
  if (min === null || max === null || min > max) return null;
  return { min, max };
}

export interface Classification {
  value: string | undefined;
  tone: Tone;
  label: string;
}

export function classify(marker: Marker | undefined, name: string, entry: HistoryEntry | undefined): Classification {
  const value = entry?.values[name];
  if (!entry || value === undefined || value.trim() === "") return { value: undefined, tone: "gray", label: "Ausente" };
  const tone = entry.tone[name];
  const status = entry.status[name];
  if (tone) return { value, tone, label: status ? STATUS_LABEL[status] : TONE_LABEL[tone] };
  if (status) return { value, tone: "gray", label: STATUS_LABEL[status] };
  const range = marker ? parseSimpleRange(marker.r) : null;
  const num = parseNumber(value);
  if (range && num !== null && num >= range.min && num <= range.max)
    return { value, tone: "green", label: "Dentro da referência" };
  return { value, tone: "gray", label: "Revisar" };
}