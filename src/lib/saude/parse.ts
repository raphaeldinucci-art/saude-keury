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

export function parseAutomatic(text: string, markers: Marker[]) {
 const dates=new Set<string>();
 const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 for(const line of lines) if(/\bcoleta\b|\bcoletado\b/.test(norm(line))) for(const d of findDates(line)) dates.add(d);
 if(dates.size!==1) throw new Error("Data de coleta ausente ou ambígua.");
 const values:Record<string,string>=Object.create(null), references:Record<string,string>=Object.create(null);
 const names=["Hemoglobina","Hematócrito","Hemácias","Leucócitos","Plaquetas","VCM","HCM","CHCM","RDW","Creatinina","Ureia","Potássio","Sódio","Glicose","Hemoglobina glicada","Colesterol total","HDL","LDL","Triglicerídeos","Ferritina","Ferro","TSH","T4 livre","TGO","TGP","AST","ALT","GGT","Bilirrubina total","Bilirrubina direta","Bilirrubina indireta","Ácido úrico","Cálcio","Magnésio","Fósforo","Proteína C reativa","PCR","Vitamina D","Vitamina B12","Albumina","Proteínas totais"];
 const candidates=names.map(n=>markers.find(m=>norm(m.n)===norm(n))?.n||n).sort((a,b)=>b.length-a.length);
 const pair=/^\s*[:.]*\s*([<>≤≥]?\s*-?\d+(?:[.,]\d+)*)\s*(mg\/dL|g\/dL|mmol\/L|mEq\/L|ng\/mL|pg\/mL|U\/L|UI\/mL|fL|pg|%|\/mm³|\/µL)?\s+(?:valores? de refer[eê]ncia\s*:?\s*)?((?:\d+(?:[.,]\d+)*\s*(?:a|até|[-–])\s*\d+(?:[.,]\d+)*)|(?:(?:inferior a|superior a|menor que|maior que|até|[<>≤≥])\s*\d+(?:[.,]\d+)*))\s*(?:mg\/dL|g\/dL|mmol\/L|mEq\/L|ng\/mL|pg\/mL|U\/L|UI\/mL|fL|pg|%|\/mm³|\/µL)?\s*$/i;
 for(let i=0;i<lines.length;i++){
 const line=lines[i];
 const name=candidates.find(n=>norm(line).startsWith(norm(n))&&!/[\p{L}\p{N}]/u.test(line[n.length]||""));
 if(!name)continue;
 let rest=line.slice(name.length).trim(), j=i+1;
 if(!rest||/^[:.]+$/.test(rest)){if(!/^resultado\s*:/i.test(lines[j]||""))continue;rest=lines[j++].replace(/^resultado\s*:/i,"").trim();}
 let m=rest.match(pair);
 if(!m&&/^valores? de refer[eê]ncia\s*:/i.test(lines[j]||""))m=(rest+" "+lines[j]).match(pair);
 if(!m)continue;
 const value=m[1].trim()+(m[2]?" "+m[2]:""), reference=m[3].trim();
 if(values[name]&&(values[name]!==value||references[name]!==reference))throw new Error("Resultados conflitantes no laudo.");
 values[name]=value;references[name]=reference;
 }
 if(!Object.keys(values).length)throw new Error("Resultados e referências não identificados com segurança.");
 return {date:[...dates][0]!,values,references};
}
