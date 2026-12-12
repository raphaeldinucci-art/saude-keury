import type { CareEvent, HistoryEntry, Marker, SaudeData, Status, Tone } from "./types";

const STATUSES: Status[] = ["ok", "high", "low", "conditional", "watch", "missing", "neutral"];
const TONES: Tone[] = ["green", "orange", "red", "gray"];

export type ValidationResult = { ok: true; data: SaudeData } | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function validateData(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(input)) return { ok: false, errors: ["O arquivo não contém um objeto JSON."] };
  if (input["schema"] !== "saude-local-v1")
    errors.push("Campo schema deve ser 'saude-local-v1'.");
  const p = input["profile"];
  if (!isObj(p) || typeof p["name"] !== "string" || typeof p["clinicalHistory"] !== "string")
    errors.push("profile deve ter name e clinicalHistory (texto).");
  const markers: Marker[] = [];
  const rawMarkers = input["markers"];
  if (!Array.isArray(rawMarkers)) errors.push("markers deve ser uma lista.");
  else
    rawMarkers.forEach((m, i) => {
      if (!isObj(m) || typeof m["g"] !== "string" || typeof m["n"] !== "string" || typeof m["r"] !== "string") {
        errors.push(`markers[${i}] precisa de g, n e r em texto.`);
        return;
      }
      const g = m["guidance"];
      if (g !== undefined && typeof g !== "string") {
        errors.push(`markers[${i}].guidance deve ser texto.`);
        return;
      }
      const mk: Marker = { g: m["g"], n: m["n"], r: m["r"] };
      if (typeof g === "string") mk.guidance = g;
      markers.push(mk);
    });
  const history: HistoryEntry[] = [];
  const rawHist = input["history"];
  if (!Array.isArray(rawHist)) errors.push("history deve ser uma lista.");
  else
    rawHist.forEach((h, i) => {
      if (!isObj(h)) return void errors.push(`history[${i}] inválido.`);
      const date = h["date"];
      if (typeof date !== "string" || !isRealDate(date))
        return void errors.push(`history[${i}].date deve ser YYYY-MM-DD válida.`);
      const values: Record<string, string> = {};
      const v = h["values"];
      if (!isObj(v)) return void errors.push(`history[${i}].values deve ser um objeto.`);
      for (const [k, val] of Object.entries(v)) {
        if (typeof val === "string") values[k] = val;
        else if (typeof val === "number") values[k] = String(val);
        else errors.push(`history[${i}].values["${k}"] deve ser texto.`);
      }
      const status: Record<string, Status> = {};
      const s = h["status"] ?? {};
      if (!isObj(s)) errors.push(`history[${i}].status deve ser um objeto.`);
      else
        for (const [k, val] of Object.entries(s)) {
          if (STATUSES.includes(val as Status)) status[k] = val as Status;
          else errors.push(`history[${i}].status["${k}"] inválido.`);
        }
      const tone: Record<string, Tone> = {};
      const t = h["tone"] ?? {};
      if (!isObj(t)) errors.push(`history[${i}].tone deve ser um objeto.`);
      else
        for (const [k, val] of Object.entries(t)) {
          if (TONES.includes(val as Tone)) tone[k] = val as Tone;
          else errors.push(`history[${i}].tone["${k}"] inválido.`);
        }
      const references: Record<string,string> = Object.create(null);
      const refs=h["references"] ?? {};
      if(!isObj(refs)) errors.push("Referências inválidas.");
      else for(const [key,ref] of Object.entries(refs)){
        if(typeof ref !== "string") errors.push("Referência inválida.");
        else if(Object.hasOwn(values,key)) references[key]=ref;
      }
      const bySex:NonNullable<HistoryEntry["bySex"]>=Object.create(null);
      if(isObj(h.bySex))for(const [name,pair] of Object.entries(h.bySex)){
        if(isObj(pair)&&typeof pair.Feminino==="string"&&typeof pair.Masculino==="string"&&Object.hasOwn(values,name))
          bySex[name]={Feminino:pair.Feminino,Masculino:pair.Masculino};
      }
      history.push({ date, values, references, bySex, status, tone });
    });
  const agenda:CareEvent[]=[];
  if(input.agenda!==undefined){
    if(!Array.isArray(input.agenda))errors.push("Agenda inválida.");
    else for(const e of input.agenda){
      if(!isObj(e)||!["consulta","exame","medicacao"].includes(String(e.kind))||typeof e.done!=="boolean"||!["id","title","professional","date","time","notes","dose","frequency","endDate"].every(k=>typeof e[k]==="string")||!isRealDate(String(e.date))||!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(String(e.time))||(e.endDate!==""&&(!isRealDate(String(e.endDate))||String(e.endDate)<String(e.date))))errors.push("Compromisso inválido.");
      else agenda.push(e as unknown as CareEvent);
    }
  }
  if (errors.length) return { ok: false, errors };
  const prof = p as Record<string, string>;
  return {
    ok: true,
    data: {
      schema: "saude-local-v1",
      profile: { name: prof["name"] ?? "", clinicalHistory: prof["clinicalHistory"] ?? "", ...Object.fromEntries(["sex","height","weight","age","compareFree","compareIron","compareLDL","compareNonHDL"].filter(k=>typeof prof[k]==="string").map(k=>[k,prof[k]])) },
      markers,
      history: sortHistory(history),
      agenda,
    },
  };
}

export const sortHistory = (h: HistoryEntry[]) => [...h].sort((a, b) => a.date.localeCompare(b.date));

/** Number of existing values that the incoming data would change. */
export function countConflicts(base: SaudeData, incoming: SaudeData): number {
  let n = 0;
  for (const e of incoming.history) {
    const cur = base.history.find((x) => x.date === e.date);
    if (!cur) continue;
    for (const [k, v] of Object.entries(e.values)) {
      const old = cur.values[k];
      if (old !== undefined && old !== v) n++;
    }
  }
  return n;
}

export function mergeData(base: SaudeData, incoming: SaudeData): SaudeData {
  const markers = [...base.markers];
  for (const m of incoming.markers) {
    const i = markers.findIndex((x) => x.n === m.n);
    if (i >= 0) markers[i] = { ...markers[i], ...m };
    else markers.push(m);
  }
  const history = base.history.map((e) => ({ ...e }));
  for (const e of incoming.history) {
    const i = history.findIndex((x) => x.date === e.date);
    const cur = i >= 0 ? history[i] : undefined;
    if (cur) {
      history[i] = {
        date: e.date,
        values: { ...cur.values, ...e.values },
        bySex: { ...cur.bySex, ...e.bySex },
        references: { ...cur.references, ...e.references },
        status: { ...cur.status, ...e.status },
        tone: { ...cur.tone, ...e.tone },
      };
    } else history.push(e);
  }
  return {
    schema: "saude-local-v1",
    profile: {
      ...base.profile, ...incoming.profile,
      name: incoming.profile.name || base.profile.name,
      clinicalHistory: incoming.profile.clinicalHistory || base.profile.clinicalHistory,
    },
    markers,
    history: sortHistory(history),
    agenda:[...new Map([...(base.agenda??[]),...(incoming.agenda??[])].map(e=>[e.id,e])).values()],
  };
}

export function applyProfile(data:SaudeData):SaudeData {
  const sex=data.profile.sex;
  return {...data,history:data.history.map(h=>{
    if(!h.bySex)return h;
    const references={...h.references},tone={...h.tone},status={...h.status};
    for(const [name,pair] of Object.entries(h.bySex)){
      references[name]=sex==="Masculino"||sex==="Feminino"?pair[sex]:"Contexto: Confirme o sexo em Meu perfil";
      delete tone[name];delete status[name];
    }
    return {...h,references,tone,status};
  })};
}

export function labKey(name:string){
  const n=name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
    .replace(/\s*\((?:mg\/dl|ng\/(?:dl|ml)|[µμu]mol\/l|u\/l|pg\/ml|nmol\/l|mui\/ml|[µμu]ui\/ml|%)\)$/,"").replace(/[^a-z0-9]/g,"");
  const aliases:Record<string,string>={
    colesterolldl:"ldl",colesterolnaohdl:"naohdl",colesterolhdl:"hdl",colesterolvldl:"vldl",
    transaminaseoxalaceticaast:"asttgo",tgoast:"asttgo",transaminasepiruvicaalt:"alttgp",tgpalt:"alttgp",
    gamaglutamiltransferase:"gamagt",gamaglutamiltransferasegamagt:"gamagt",creatinofosfoquinase:"ckcpk",
    hemoglobinaglicadaa1c:"hba1c",estradiole2:"estradiol",hormoniofoliculoestimulantefsh:"fsh",hormonioluteinizantelh:"lh",
  };
  return Object.hasOwn(aliases,n)?aliases[n]:n;
}

export function labGroup(name:string,fallback:string){
  const n=labKey(name);
  const groups:[RegExp,string][]=[
    [/^(asttgo|alttgp|gamagt|tgo|tgp|ggt|ast|alt|fosfatasealcalina)$/,"Fígado · Enzimas"],
    [/^(bilirrubina|albuminaserica)/,"Fígado · Bilirrubinas e proteínas"],
    [/^(creatinina|ureia|egfr|tfg|taxadefiltracao|acidourico|cistatinac|microalbuminuria)/,"Rins · Função renal"],
    [/^(hdl|ldl|vldl|naohdl|colesterol|triglicer|homocisteina|apolipoproteina|lipoproteina)/,"Cardiovascular · Lipídios e homocisteína"],
    [/^(t[34]livre|tsh|antitpo|tireoglobulina)/,"Tireoide"],
    [/^(testosterona|estradiol|shbg|dht|lh$|fsh$|progesterona|prolactina)/,"Hormônios sexuais"],
    [/^(acth|adrenocortico|igf|cortisol|pth)/,"Outros hormônios"],
    [/^(ferro|ferritina|saturacaodatransferrina|transferrina)/,"Ferro e reservas"],
    [/^(vitamina|calcio|zinco|cobre|selenio|acidofolico|magnesio)/,"Vitaminas e minerais"],
    [/^(amilase|lipase)/,"Pâncreas · Enzimas"],
    [/^(ckcpk|cpk|ck)$/,"Músculos · Enzimas"],
    [/^(chumbo|mercurio|aluminio)/,"Metais"],
    [/^(complementoc|fanhep)/,"Imunidade e autoimunidade"],
    [/^fibrinogenio/,"Coagulação"],
    [/^(hba1c|glic|frutosamina|insulina)/,"Glicemia e insulina"],
    [/^ca125/,"Marcadores tumorais"]
  ];
  return groups.find(([test])=>test.test(n))?.[1]|| (fallback==="Sangue"?"Hemograma":fallback||"Outros");
}

// A display projection only. The backing history keeps every original key.
export function groupedData(data:SaudeData):SaudeData{
  const markers=data.markers.map(m=>({...m,g:labGroup(m.n,m.g)}));
  const history=data.history.map(h=>{
    const copy={...h,values:{...h.values},references:{...h.references},status:{...h.status},tone:{...h.tone},bySex:{...h.bySex}};
    const seen=new Map<string,string>();
    for(const name of Object.keys(h.values).sort((a,b)=>Number(b.includes("/"))-Number(a.includes("/")))){
      const key=labKey(name);
      if(!/^(ldl|naohdl|hdl|vldl|asttgo|alttgp|gamagt|ckcpk|hba1c|estradiol|lh|fsh)$/.test(key))continue;
      const first=seen.get(key);
      if(!first){seen.set(key,name);continue;}
      if(h.values[name]!==h.values[first]||name.includes("/")&&first.includes("/"))continue;
      const ref=h.references?.[name];
      const expected=/^(ldl|naohdl|hdl|vldl)$/.test(key)?"mg/dl":key==="hba1c"?"%":key==="estradiol"?"pg/ml":/^(lh|fsh)$/.test(key)?"mui/ml":"u/l";
      if(first.includes("/")&&!first.toLowerCase().includes(expected))continue;
      if(ref&&ref.includes("/")&&!ref.toLowerCase().replace(/miu/g,"mui").includes(expected))continue;
      if(ref&&(!copy.references[first]||ref.startsWith("Contexto: ")||h.bySex?.[name])){
        copy.references[first]=ref;
        if(h.bySex?.[name])copy.bySex[first]=h.bySex[name];
        delete copy.status[first];delete copy.tone[first];
      }
      delete copy.values[name];
    }
    return copy;
  });
  return {...data,history,markers:markers.filter(m=>history.some(h=>Object.hasOwn(h.values,m.n)))};
}
