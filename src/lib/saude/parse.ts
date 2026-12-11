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

export function parseAutomatic(text:string,markers:Marker[]){
 const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const dates=new Set(lines.filter(l=>/data\s+coleta/i.test(norm(l))).flatMap(findDates));
 if(dates.size!==1)throw new Error("Data de coleta ausente ou ambígua.");
 const values:Record<string,string>=Object.create(null),references:Record<string,string>=Object.create(null);
 const numeric=/^[<>≤≥]?\s*\d+(?:[.,]\d+)*(?:\s*(?:%|[a-zµμ][a-zµμ0-9^²³.,/-]*|\/[a-zµμ]+|10\^\d+\/[a-zµμ]+))?$/i;
 const ref=/^(?:\d+(?:[.,]\d+)*\s*(?:a|até|[-–])\s*\d+(?:[.,]\d+)*|(?:inferior a|superior a|menor que|maior que|até|[<>≤≥])\s*\d+(?:[.,]\d+)*|100\s*%)/i;
 const aliases:Record<string,string>={"eritrocitos":"Hemácias","contagem de plaquetas":"Plaquetas","vitamina b-12, dosagem":"Vitamina B12","*egfr":"eGFR","proteina c reativa (pcr)":"Proteína C Reativa (PCR)","triglicerides":"Triglicerídeos"};
 const add=(label:string,value:string,reference:string)=>{
  const name=aliases[norm(label)]||label;
  const key=markers.find(m=>norm(m.n)===norm(name))?.n||name;
  if(values[key]&&values[key]!==value)return;
  values[key]=value;references[key]=reference;
 };
 let active=false;
 for(let i=0;i<lines.length;i++){
  const l=lines[i], n=norm(l).replace(/\s/g,"");
  if(n.includes("resultado")&&n.includes("intervalodereferencia")){active=true;continue;}
  if(/^(assinado|responsavel|hash|data da geracao|a interpretacao|data coleta)/.test(norm(l))){active=false;continue;}
  if(!active)continue;
  const p=l.split(/\t+/).map(s=>s.trim()).filter(Boolean);
  if(p.length<2)continue;
  const label=p[0];
  if(!/^[*]?[a-zà-ÿ0-9][a-zà-ÿ0-9 ()*,./%+\-]{1,100}$/i.test(label)||/^(data|resultado|historico|nota|referencia|material|metodo|pagina|pag\.|token|cpf|fap|tabela|fonte)/i.test(norm(label)))continue;
  if(!numeric.test(p[1]))continue;
  if(p.length===5&&numeric.test(p[2])&&ref.test(p[3])&&ref.test(p[4])){
   if(norm(label)!=="leucocitos")add(label+" (%)",p[1],p[3]);
   add(label,p[2],p[4]);continue;
  }
  if(p.length===3&&ref.test(p[2])){add(label,p[1],p[2]);continue;}
  if(p.length===3&&/vide intervalo|confira na tabela/i.test(p[2])){
   const refs:string[]=[];
   for(let j=i+1;j<Math.min(i+15,lines.length);j++){
    const s=lines[j],t=norm(s);
    if(/^(historico|assinado|nota|resultado|data|referencia bibliografica)/.test(t))break;
    if(/(?:inferior a|superior a|igual ou superior a|\d+\s+a\s+\d+|nao apresenta intervalo)/i.test(t)&&!/^[(]/.test(s))refs.push(s);
   }
   if(refs.length)add(label,p[1],refs.join("; "));
  }
 }
 if(!Object.keys(values).length)throw new Error("Resultados não reconhecidos nas colunas do PDF.");
 return {date:[...dates][0]!,values,references};
}
