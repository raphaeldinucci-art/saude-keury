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
  orange: "Interpretação médica",
  red: "Fora da referência",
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

export const hasResult=(value:string|undefined):value is string=>typeof value==="string" && !!value.trim() && !/^(?:[-–—]+|n\/?a|ausente|não informado|não realizada?|não realizado|não coletado|pendente|aguardando resultado|sem resultado)$/i.test(value.trim());

export function classify(marker: Marker | undefined, name: string, entry: HistoryEntry | undefined): Classification {
  const value = entry?.values[name];
  if (!entry || !hasResult(value)) return { value: undefined, tone: "gray", label: "Ausente" };
  const aliasGroups=[["tgoast","transaminaseoxalaceticaast"],["tgpalt","transaminasepiruvicaalt"],["gamagt","gamaglutamiltransferase","gamaglutamiltransferasegamagt"]];
  const key=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"");
  const aliases=aliasGroups.find(g=>g.includes(key(name)));
  const equivalent=aliases&&Object.keys(entry.values).find(n=>n!==name&&aliases.includes(key(n))&&entry.values[n]===value&&entry.tone[n]&&entry.tone[n]!=="gray");
  const reference=(entry.references?.[name] ?? marker?.r ?? "").trim();
  // Only decide when every applicable laboratory criterion agrees.
  if(reference.startsWith("Contexto: ")&&entry.bySex?.[name]){
    const parts=reference.split(" · ").slice(1);
    const isDht=key(name).startsWith("dht")&&parts.length===2&&
      ["pre","pos"].every(phase=>parts.some(p=>key(p).startsWith("feminino"+phase+"menopausa")));
    const isCk=key(name)==="creatinofosfoquinase"&&parts.length===3&&
      parts.every(p=>/^(homem|mulher|homens adultos >19 anos|mulheres adultas >19 anos)\s*:/i.test(p));
    if(isDht||isCk){
      const checks=parts.map(p=>{
        const ref=p.split(":")[1]?.trim()||"";
        return classify(undefined,name,{date:entry.date,values:{[name]:value},references:{[name]:ref},status:{},tone:{}});
      });
      if(checks.every(c=>c.tone==="green"))return {value,tone:"green",label:"Dentro de todas as faixas aplicáveis"};
      if(checks.every(c=>c.tone==="red"&&c.label===checks[0].label))return checks[0];
    }
  }
  if(reference.startsWith("Contexto: "))return {value,tone:"gray",label:reference.slice(10).split(" · ")[0]};
  if(/^(?:colesterol)?(?:nao)?ldl(?:mgdl)?$/.test(key(name))&&/risco|intermedi|baixo.*alto/i.test(reference))
    return {value,tone:"gray",label:"Meta por risco cardiovascular"};
  const split=/^(-?\d+(?:[.,]\d+)*)(?:\s*(.*))?$/;
  const v=value.trim().match(split);
  const range=reference.match(/^(-?\d+(?:[.,]\d+)*)\s*(?:-|–|—|a|até)\s*(-?\d+(?:[.,]\d+)*)\s*(.*)$/i);
  const bound=reference.match(/^(inferior a|superior a|menor que|maior que|igual ou superior a|igual ou inferior a|até|[<>≤≥])\s*(-?\d+(?:[.,]\d+)*)\s*(.*)$/i);
  const unit=(s:string)=>s.replace(/\s/g,"").replace(/μ/g,"µ").toLowerCase();
  const compatible=(u:string)=>!!v && (!unit(u)||!unit(v[2]||"")||unit(v[2]||"")===unit(u));
  const num=v?parseNumber(v[1]):null;
  const result=(direction:"high"|"low"|"ok"):Classification=>({value,tone:direction==="ok"?"green":"red",label:direction==="ok"?"Dentro da referência":direction==="high"?"Acima da referência":"Abaixo da referência"});
  const inequality=value.trim().match(/^([<>])\s*(\d+(?:[.,]\d+)?)\s*(.*)$/);
  if(inequality&&bound&&parseNumber(inequality[2])!==null&&parseNumber(inequality[2])===parseNumber(bound[2])
    &&(!inequality[3]||unit(inequality[3])===unit(bound[3]))){
    if((inequality[1]===">"&&/^(superior a|maior que|>)$/i.test(bound[1]))||
       (inequality[1]==="<"&&/^(inferior a|menor que|<)$/i.test(bound[1])))return result("ok");
  }
  if(num!==null&&range&&compatible(range[3])){
    const min=parseNumber(range[1]),max=parseNumber(range[2]);
    if(min!==null&&max!==null&&min<=max)return result(num<min?"low":num>max?"high":"ok");
  }
  if(num!==null&&bound&&compatible(bound[3])){
    const limit=parseNumber(bound[2]),op=bound[1].toLowerCase();
    if(limit!==null){
      if(["inferior a","menor que","<"].includes(op))return result(num<limit?"ok":"high");
      if(["superior a","maior que",">"].includes(op))return result(num>limit?"ok":"low");
      if(["igual ou superior a","≥"].includes(op))return result(num>=limit?"ok":"low");
      return result(num<=limit?"ok":"high");
    }
  }
  const tone=entry.tone[name]&&entry.tone[name]!=="gray"?entry.tone[name]:equivalent?entry.tone[equivalent]:entry.tone[name],status=equivalent&&(!entry.tone[name]||entry.tone[name]==="gray")?entry.status[equivalent]:entry.status[name];
  if(tone==="orange")return {value,tone,label:"Depende da interpretação médica"};
  if(tone&&tone!=="gray")return {value,tone,label:status?STATUS_LABEL[status]:TONE_LABEL[tone]};
  if(status==="missing")return {value,tone:"gray",label:"Referência não identificada"};
  if(status)return {value,tone:status==="high"||status==="low"?"red":status==="ok"?"green":"gray",label:STATUS_LABEL[status]};
  return {value,tone:"gray",label:"Revisar"};
}

