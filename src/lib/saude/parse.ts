import type { Marker, Status, Tone } from "./types";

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

export function parseAutomatic(text:string,markers:Marker[],manualDate?:string,profile?:{sex?:string;age?:string}){
 const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const dates=new Set<string>();
 const attendance=new Set<string>();
 const collection=/\b(?:data\s*(?:(?:e|\/)\s*hora\s*)?(?:(?:da|de)\s+)?(?:coleta|colheita)|dt\.?\s*(?:(?:da|de)\s+)?coleta|coletad[oa]\s+em|coleta\s+realizada\s+em|coleta)\s*[:.=-]?\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|\d{4}-\d{2}-\d{2})(?!\d)/g;
 const attendancePattern=/\b(?:data\s*(?:(?:da|do|de)\s+)?atendimento|atend(?:imento)?\.?)\s*[:.=-]?\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|\d{4}-\d{2}-\d{2})(?!\d)/g;
 for(const line of lines){
   for(const [pattern,target] of [[collection,dates],[attendancePattern,attendance]] as const){
   for(const match of norm(line).matchAll(pattern)){
     const raw=match[1];
     const parts=raw.split(/[/.-]/);
     const iso=parts[0].length===4?raw:parts[2]+"-"+parts[1].padStart(2,"0")+"-"+parts[0].padStart(2,"0");
     const dt=new Date(iso+"T00:00:00Z");
     if(!Number.isNaN(dt.getTime())&&dt.toISOString().slice(0,10)===iso)target.add(iso);
   }
   }
 }
 if(!dates.size)for(const d of attendance)dates.add(d);
 if(manualDate){const dt=new Date(manualDate+"T00:00:00Z");if(!/^\d{4}-\d{2}-\d{2}$/.test(manualDate)||Number.isNaN(dt.getTime())||dt.toISOString().slice(0,10)!==manualDate)throw new Error("Data manual inválida.");dates.clear();dates.add(manualDate);}
 if(dates.size!==1)throw new Error("Data de coleta ausente ou ambígua.");
 const values:Record<string,string>=Object.create(null),references:Record<string,string>=Object.create(null);
 const groups:Record<string,string>=Object.create(null),statuses:Record<string,Status>=Object.create(null),tones:Record<string,Tone>=Object.create(null);
 const numeric=/^[<>≤≥]?\s*\d+(?:[.,]\d+)*(?:\s*(?:%|[a-zµμ][a-zµμ0-9^²³.,/-]*|\/[a-zµμ]+|10\^\d+\/[a-zµμ]+))?$/i;
 const ref=/^(?:\d+(?:[.,]\d+)*\s*(?:a|até|[-–])\s*\d+(?:[.,]\d+)*|(?:inferior a|superior a|menor que|maior que|até|[<>≤≥])\s*\d+(?:[.,]\d+)*|100\s*%)/i;
 const aliases:Record<string,string>={"eritrocitos":"Hemácias","contagem de plaquetas":"Plaquetas","vitamina b-12, dosagem":"Vitamina B12","*egfr":"eGFR","proteina c reativa (pcr)":"Proteína C Reativa (PCR)","triglicerides":"Triglicerídeos"};
 const add=(label:string,value:string,reference:string)=>{
  const name=aliases[norm(label)]||label;
  const key=markers.find(m=>norm(m.n)===norm(name))?.n||name;
  if(values[key]&&values[key]!==value)return;
  values[key]=value;references[key]=reference;
 };

 // Serology has a named test above generic "Resultado" and "Índice" rows.
 // Match only explicit test headings, not conclusions, notes or pending tests.
 const serologyName=(label:string):string|undefined=>{
   const t=norm(label).trim();
   if(/^hbsag(?:\s*[-–]|\s*$)/.test(t))return "HBsAg";
   if(/^anti-hbs(?:\s*[-–]|\s*$)/.test(t))return "Anti-HBs";
   if(/^anti-hbc\s+total(?:\s*\(|\s*$)/.test(t))return "Anti-HBc Total (IgM+IgG)";
   if(/^(?:anticorpos\s+)?anti-hbc\s+igm(?:\s*$|\s*[-–])/.test(t))return "Anti-HBc IgM";
   if(/^(?:hepatite\s+c\s*[-–]\s*)?anti-hcv(?:\s*$|\s*[-–])/.test(t))return "Anti-HCV";
 };
 const specialKey=(name:string)=>markers.find(m=>serologyName(m.n)===name)?.n||name;
 function addSerology(name:string,value:string,reference:string,status?:Status,tone?:Tone){
   const key=specialKey(name);values[key]=value;references[key]=reference;groups[key]="Sorologia";
   if(status)statuses[key]=status;if(tone)tones[key]=tone;
 }
 let current:string|undefined, table=false, qualitative:string|undefined, index:string|undefined, referenceLines:string[]=[];
 function flush(){
   if(current && current!=="Anti-HBs" && qualitative){
     const reference=norm(referenceLines.join(" "));
     // Use the laboratory's explicit non-reactive/reactive reference, not an assumed cutoff.
     const cutoff=reference.match(/nao reagente:\s*(?:indice\s*)?inferior a\s*(\d+(?:[.,]\d+)*)/i);
     const confirmed=!!cutoff && /reagente:\s*(?:indice\s*)?superior ou igual a/i.test(reference);
     addSerology(current,qualitative+(index?" (índice "+index+")":""),confirmed?"Não reagente: índice inferior a "+cutoff![1]+"; reagente: índice superior ou igual a "+cutoff![1]:"",confirmed&&qualitative==="Não reagente"?"ok":undefined,confirmed&&qualitative==="Não reagente"?"green":undefined);
   }
   current=undefined;table=false;qualitative=undefined;index=undefined;referenceLines=[];
 }
 for(let i=0;i<lines.length;i++){
   const line=lines[i], t=norm(line), compact=t.replace(/\s/g,"");
   const cells=line.split(/\t+/).map(s=>s.trim()).filter(Boolean);
   if(/^(data coleta|assinado|responsavel|hash|data da geracao|a interpretacao|os seguintes resultados|local de execucao|conclusao|nota:)/.test(t)){flush();continue;}
   if(compact.includes("resultado")&&compact.includes("intervalodereferencia")){if(current)table=true;continue;}
   const name=serologyName(cells[0]||"");
   if(name && (cells.length===1 || name==="Anti-HBs"&&cells.length>=2)){
     flush();current=name;
     if(name==="Anti-HBs"&&cells.length>=2&&numeric.test(cells[1])&&/confira na tabela|vide intervalo/i.test(cells[2]||"")){
       const next=lines.slice(i+1,i+12).map(norm);
       const hi=next.map(s=>s.match(/^superior ou igual a\s*(\d+(?:[.,]\d+)*)\s*(mui\/ml)\s*:/i)).find(Boolean);
       const lo=next.map(s=>s.match(/^inferior a\s*(\d+(?:[.,]\d+)*)\s*(mui\/ml)\s*:/i)).find(Boolean);
       if(hi&&lo&&hi[1]===lo[1])addSerology(name,cells[1].replace(/\s+/g," "),"≥ "+hi[1]+" mUI/mL");
       else addSerology(name,cells[1].replace(/\s+/g," "),"");
     }
     continue;
   }
   if(!current||!table)continue;
   if(/^resultado$/i.test(cells[0]||"")&&/^(?:nao reagente|reagente|indeterminado|inconclusivo)$/i.test(norm(cells[1]||"")))qualitative=norm(cells[1])==="nao reagente"?"Não reagente":cells[1];
   if(/^indice$/i.test(norm(cells[0]||""))&&/^\d+(?:[.,]\d+)*$/.test(cells[1]||""))index=cells[1];
   if(/(?:nao reagente:|reagente:)/.test(t))referenceLines.push(t);
 }
 flush();
 let fan=false;
 for(const line of lines){
  const t=norm(line);if(/^pesquisa de autoanticorpos anticelulas/.test(t)){fan=true;continue;}
  if(/^(assinado|responsavel|hash|data coleta|complemento|diluicao|os seguintes resultados)/.test(t)){fan=false;continue;}
  if(!fan)continue;
  const p=line.split(/\t+/).map(s=>s.trim()).filter(Boolean);
  if(!/^(nucleo|envelope nuclear|nucleolo|citoplasma|aparelho mitotico|placa metafasica cromossomica)$/.test(norm(p[0]||"")))continue;
  if(!/^(nao reagente|reagente|indeterminado)$/.test(norm(p[1]||"")))continue;
  const name="FAN HEp-2 - "+p[0];add(name,p[1],p[2]||"");const key=markers.find(m=>norm(m.n)===norm(name))?.n||name;groups[key]="Autoimunidade";if(norm(p[2]||"")==="nao reagente"&&norm(p[1])==="nao reagente"){statuses[key]="ok";tones[key]="green";}
 }
 let active=false;
 for(let i=0;i<lines.length;i++){
  const l=lines[i], n=norm(l).replace(/\s/g,"");
  if(n.includes("resultado")&&n.includes("intervalodereferencia")){active=true;continue;}
  if(/^(assinado|responsavel|hash|data da geracao|a interpretacao|data coleta|conclusao|os seguintes resultados|local de execucao|nota:)/.test(norm(l))){active=false;continue;}
  if(!active)continue;
  const p=l.split(/\t+/).map(s=>s.trim()).filter(Boolean);
  if(p.length<2)continue;
  const label=p[0];
  if(serologyName(label)||/^indice$/i.test(norm(label)))continue;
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

 // Bittar-style reports: result rows are independent of a global table header.
 // Require explicit result units or a recognized hematology row; never read chart points.
 if(lines.some(l=>/\batend\s*\./i.test(norm(l)))&&lines.some(l=>/data\s+(?:da|de)\s+coleta/i.test(norm(l)))){
 const names:Record<string,string>={"vcm":"VCM","hcm":"HCM","chcm":"CHCM","transaminase oxalacetica ast":"TGO (AST)","transaminase piruvica alt":"TGP (ALT)","gama glutamiltransferase gama gt":"Gama GT","gama glutamiltransferase":"Gama GT","t3 livre":"T3 livre","t4 livre":"T4 livre"};
 const canonical=(s:string)=>norm(s).replace(/[^a-z0-9 ]/g," ").replace(/\s+/g," ").trim();
 const compactKey=(s:string)=>norm(s).replace(/[^a-z0-9]/g,"");
 const unit=/^(?:%|(?:mg|g|ng|pg|mcg|ug|µg|u|ui|mui|miu|mcui|microui|micromol|mmol|nmol|ml|milhoes)\/(?:dl|ml|l|min(?:\/1,73\s*m2)?)|fl|pg|\/mm[³3])$/i;
 const number=/^[<>≤≥]?\s*\d+(?:[.,]\d+)*$/;
 const blood=/^(hemacias|hemoglobina|hematocrito|vcm|hcm|chcm|rdw|vpm|plaquetas|leucocitos|basofilos|eosinofilos|mielocitos|metamielocitos|bastoes|segmentados|linfocitos|monocitos)$/;
 let heading="",inBlood=false;
 for(let i=0;i<lines.length;i++){
 const line=lines[i],t=norm(line);
 if(/^hemograma completo/.test(t)){inBlood=true;continue;}
 if(/^data\s+(?:da|de)\s+coleta|^nome\.|^exame liberado/.test(t)){inBlood=false;heading="";continue;}
 if(/^estimativa taxa de filtracao glomerular/.test(t)){heading="eGFR";continue;}
 const p=line.split(/\t+|\s{2,}/).map(s=>s.trim()).filter(Boolean);
 if(p.length<2)continue;
 let label=p[0],key=compactKey(label);
 if(/^resultado$/i.test(label)&&heading)label=heading;
 else if(/^(?:data|resultado|vr\b|v\.r|material|metodo|nota|fonte|nome|atend|codigo|controle|responsavel|cnpj|licenca|assinatura|homens|mulheres|criancas|adultos|normal|inferior|superior|referencia|sensibilidade|observa)/i.test(norm(label)))continue;
 if(!/^[a-zà-ÿ][a-zà-ÿ0-9 .(),+/%\-]{1,100}$/i.test(label))continue;
 const match=p[1].match(/^([<>≤≥]?\s*\d+(?:[.,]\d+)*)(?:\s+(.+))?$/);
 const knownBlood=inBlood&&blood.test(key);
 let value="",reference="";
 if(match){
 const u=match[2]||p[2]||"";
 if(unit.test(u)){value=match[1];reference=p.slice(match[2]?2:3).join(" ");}
 else if(knownBlood&&number.test(p[1])){value=p[1];reference=p.slice(2).join(" ");}
 else continue;
 }else if(/^(?:nao reagente|reagente|negativo|positivo|indeterminado|inconclusivo)$/i.test(norm(p[1]))){value=p[1];reference=p[2]||"";}
 else continue;
 if(!knownBlood&&label!==heading&&label!==label.toUpperCase())continue;
 const mapped=names[canonical(label)]||names[key]||label;
 const existing=markers.find(m=>compactKey(m.n)===compactKey(mapped)||compactKey(m.n.replace(/\s*\([^)]*\)\s*$/,""))===compactKey(mapped));
 const name=existing?.n||mapped;
 if(!values[name]){values[name]=value;references[name]=ref.test(reference.trim())?reference.trim():"";if(knownBlood)groups[name]="Sangue";}
 }
 }

 // Independent result lines: tolerate either spaces or tab-separated PDF glyphs.
 if(lines.some(l=>/\bvr\s*:/i.test(l))&&lines.some(l=>/data\s+(?:da|de)\s+coleta/i.test(norm(l)))){
 const row=/^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 .(),/%+\-]{1,100}?)\s+([<>≤≥]?\s*\d+(?:[.,]\d+)*)\s*(%|(?:milhoes|micromol|microUI|mcUI|mcg|mg|ng|pg|ug|µg|mmol|nmol|mIU|mUI|UI|U|g)\/(?:dL|mL|L)|fL|pg|\/mm[³3])(?=\s|$)(.*)$/i;
 const key=(s:string)=>norm(s).replace(/[^a-z0-9]/g,"");
 for(let i=0;i<lines.length;i++){
 const m=lines[i].match(row);if(!m)continue;
 const [,label,value,units,tail]=m;
 if(/^(?:data|vr|material|metodo|referencia|homens|mulheres|criancas|adultos|resultado|nota|controle|inferior|superior|normal|obs)\b/i.test(norm(label)))continue;
 const hemat=/^(hemacias|hemoglobina|hematocrito|vcm|hcm|chcm|rdw|vpm|plaquetas)$/.test(key(label));
 if(!hemat&&label!==label.toUpperCase()&&!/^cortisol plasmatico basal/i.test(label))continue;
 let reference=tail.trim().replace(/\s+/g," ");
 if(!ref.test(reference))reference="";
 if(!reference)for(let j=i+1;j<Math.min(i+9,lines.length);j++){
 const t=lines[j];if(/^data\s|^_{3,}/i.test(t)||row.test(t))break;
 const v=t.match(/^vr\s*:\s*(.+)$/i);if(v){reference=v[1].replace(/\s+/g," ");break;}
 }
 const existing=markers.find(x=>key(x.n)===key(label)||key(x.n.replace(/\s*\([^)]*\)\s*$/,""))===key(label));
 const name=existing?.n||aliases[norm(label)]||label;
 if(!values[name]){values[name]=value.trim();references[name]=reference;if(hemat)groups[name]="Sangue";}
 else if(values[name]===value.trim()&&!references[name]&&reference)references[name]=reference;
 }
 }

 // Resolve explicit laboratory reference blocks, never table headings or demographic guesses.
 const sex=norm(profile?.sex||"");
 const age=Number(profile?.age?.match(/\d+/)?.[0]||NaN);
 const adult=Number.isFinite(age)&&age>=18;
 const simple=/^(?:(?:ate|inferior a|superior a|menor que|maior que|[<>≤≥])\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*(?:a|ate|[-–])\s*\d+(?:[.,]\d+)?)(?:\s*[a-zµμ%/³²0-9]+)?$/i;
 const k=(x:string)=>norm(x).replace(/[^a-z0-9]/g,"");
 for(const name of Object.keys(values)){
  const idx=lines.findIndex(l=>{const p=l.split(/\t+|\s{2,}/);return p.length>=2&&(k(p[0])===k(name)||k(aliases[norm(p[0])]||p[0])===k(name));});
  if(idx<0)continue;
  const block:string[]=[];
  for(let j=idx+1;j<Math.min(idx+30,lines.length);j++){
   const l=lines[j],t=norm(l);
   if(/^(data |historico|assinado|exame liberado|_{3,})/.test(t))break;
   if(Object.keys(values).some(n=>k(l.split(/\t+|\s{2,}/)[0])===k(n)))break;
   block.push(l);
  }
  const start=block.findIndex(l=>/^v\.?r\.?\s*:/i.test(l));
  if(start<0)continue;
  const candidates=block.slice(start).map(l=>l.replace(/^v\.?r\.?\s*:\s*/i,"").trim()).filter(Boolean);
  const gendered=candidates.some(l=>/\b(homens|mulheres|masculino|feminino|criancas|idade|anos|meses|folicular|lutea|menopausa)\b/.test(norm(l)));
  let chosen="";
  const explicitAdult=candidates.map(l=>l.match(/^(?:adultos?|adultas?)\s*:\s*(.+)$/i)?.[1]||"").filter(l=>simple.test(norm(l)));
  const normal=candidates.map(l=>l.match(/^normal\s*:\s*(.+)$/i)?.[1]||"").filter(l=>simple.test(norm(l)));
  if(adult&&explicitAdult.length===1)chosen=explicitAdult[0];
  else if(!gendered&&normal.length===1)chosen=normal[0];
  else if(gendered){
   if(adult&&/^(feminino|masculino)$/.test(sex)&&!candidates.some(l=>/folicular|lutea|menopausa|ovulator/.test(norm(l)))){
    const pattern=sex==="feminino"?/^(?:mulheres|feminino)\s*:\s*(.+)$/i:/^(?:homens|masculino)\s*:\s*(.+)$/i;
    const matches=candidates.map(l=>l.match(pattern)?.[1]||"").filter(l=>simple.test(norm(l)));
    if(matches.length===1)chosen=matches[0];
   }
  }else{
   const matches=candidates.filter(l=>simple.test(norm(l)));
   if(matches.length===1)chosen=matches[0];
  }
  if(chosen)references[name]=chosen; else if(gendered)references[name]="";
  if(!chosen)continue;
  const v=values[name].match(/^\d+(?:[.,]\d+)?$/);
  if(!v)continue;
  const num=(x:string)=>Number(x.replace(",","."));
  const x=num(v[0]),t=norm(chosen);
  const range=t.match(/^(\d+(?:[.,]\d+)?)\s*(?:a|ate|[-–])\s*(\d+(?:[.,]\d+)?)/);
  const upper=t.match(/^(ate|inferior a|menor que|[<≤])\s*(\d+(?:[.,]\d+)?)/);
  const lower=t.match(/^(superior a|maior que|[>≥])\s*(\d+(?:[.,]\d+)?)/);
  let status:Status|undefined;
  if(range)status=x<num(range[1])?"low":x>num(range[2])?"high":"ok";
  else if(upper)status=(/^(ate|≤)$/.test(upper[1])?x>num(upper[2]):x>=num(upper[2]))?"high":"ok";
  else if(lower)status=(lower[1]==="≥"?x<num(lower[2]):x<=num(lower[2]))?"low":"ok";
  if(status){statuses[name]=status;tones[name]=status==="ok"?"green":"red";}
 }
 // Search the report, including tables that continue on the next page.
 // Keep each interval tied to its collection. Never infer risk or cycle phase.
 const bySex:Record<string,{Feminino:string;Masculino:string}>=Object.create(null);
 const resolved:Record<string,string>=Object.create(null);
 const clean=(s:string)=>s.replace(/\s+/g," ").trim();
 const rows=lines.map(clean);
 const fold=(s:string)=>norm(clean(s));
 const dob=fold(text).match(/data de nascimento\s*:\s*(\d{2})\/(\d{2})\/(\d{4})/);
 const day=[...dates][0]!;
 const years=dob ? Number(day.slice(0,4))-Number(dob[3])-Number(day.slice(5)<dob[2]+"-"+dob[1]) : age;
 const unique=(a:string[])=>{const distinct=[...new Set(a.filter(Boolean))];return distinct.length===1?distinct[0]:"";};
 const strip=(s:string)=>s.replace(/^v\.?\s*r\.?\s*:\s*/i,"").replace(/^de\s+/i,"").trim();
 const lipidStart=rows.findIndex(l=>/para adultos acima (?:de )?20 anos/.test(fold(l)));
 const targets=rows.filter(l=>/^\|\s*risco\s/i.test(l)&&/inferior a/i.test(l));
 const compact=rows.map(fold).join(" ");
 for(const name of Object.keys(values)){
   const short=name.replace(/^(fosfatase\s+alcalina)\s*\(\s*u\s*\/\s*l\s*\)$/i,"$1").replace(/\s*\((?:ng\/(?:dl|ml)|[µμu]mol\/l|mg\/dl)\)$/i,"");
   const id=k(short);
   const rowId=/^(ldl|naohdl|hdl|vldl)$/.test(id)?"colesterol"+id:id;
   const idx=rows.findIndex(l=>k(l).startsWith(rowId)&&/[\d<>]/.test(l.slice(short.length)));
   // Fractionated bilirubin has consecutive short result/VR pairs. Never
   // let another fraction or the next enzyme supply its reference.
   if(/^bilirrubina(?:direta|indireta)$/.test(id)&&idx>=0){
     const row=rows[idx].match(/^bilirrubina\s+(direta|indireta)\s*:?\s*([\d.,]+)\s*mg\/dl\s*(.*)$/i);
     if(row&&k("bilirrubina"+row[1])===id&&row[2]===values[name].split(/\s/)[0]){
       let raw=row[3]||rows[idx+1]||"";
       const vr=/^(?:v\.?\s*r\.?|valor(?:es)? de refer[eê]ncia)\s*:\s*/i;
       if(!row[3]&&!vr.test(raw))raw="";
       else if(vr.test(raw)&&!raw.replace(vr,""))raw=rows[idx+2]||"";
       const match=raw.replace(vr,"").match(/^(at[eé]|inferior a|menor que|<\s*=|≤|<)\s*(\d+(?:[.,]\d+)?)\s*(?:mg\/dl)?$/i);
       if(match){
         const op=/^(at[eé]|<\s*=|≤)$/i.test(match[1])?"Até":"<";
         references[name]=resolved[name]=op+" "+match[2].replace(".",",")+" mg/dL";
         delete tones[name];delete statuses[name];
       }else if(!row[3]&&!raw)references[name]="";
       continue;
     }
     // Never use a demographic table from another marker as a fallback.
     continue;
   }
   const block:string[]=[];
   if(idx>=0)for(const l of rows.slice(idx+1,idx+65)){
     if(/^(?:data (?:da|de) coleta|anteriores|exame liberado|nota:|bibliografia|_{3,}|estagio de tanner)/.test(fold(l)))break;
     if(Object.keys(values).some(other=>{
       const label=other.replace(/\s*\([^)]*\/[^)]*\)\s*$/,"");
       return other!==name&&k(l).startsWith(k(label))&&/\d/.test(l.slice(label.length));
     }))break;
     block.push(l.replace(/^v\.?\s*r\.?\s*:\s*/i,""));
   }
   const select=(pattern:RegExp,source=block)=>unique(source.map(l=>{const hit=fold(l).match(pattern);return hit?.[1]?strip(l.slice(-hit[1].length)):"";}));
   let picked="";
   if(id==="t4livre"&&years>=18)picked=select(/^adultos?\s*:\s*(.+)$/);
   if(id==="homocisteina"&&idx>=0){
     const rowsNear=rows.slice(idx+1,idx+7).map(l=>l.replace(/^v\.?r\.?\s*:\s*/i,""));
     if(!block.some(l=>/^mulheres/.test(fold(l)))&&rowsNear.some(l=>/^homens/.test(fold(l))))block.push(...rowsNear.filter(l=>/^(mulheres|homens)\s*:/.test(fold(l))));
   }
   if(years>20&&lipidStart>=0&&/^(colesterolhdl|colesteroltotal)$/.test(id)){
     const section=rows.slice(lipidStart+1,lipidStart+8);
     const end=section.findIndex(l=>/^para /.test(fold(l)));
     picked=select(id==="colesterolhdl"?/^colesterol hdl \(com ou sem jejum\):\s*(.+)$/:/^colesterol total \(com ou sem jejum\):\s*(.+)$/,section.slice(0,end<0?section.length:end));
   }
   if(id==="egfr"&&years>18)picked=select(/^v\.?r\.?:\s*adultos maiores de 18 anos:\s*(.+)$/i,rows);
   if(id.includes("glicada")&&id.includes("a1c"))picked=select(/^normal[. ]*:\s*(.+)$/);
   if(id.startsWith("vitaminad25"))picked=select(/^valores normais para a populacao geral:\s*(.+)$/);
   if(id.startsWith("cortisol")&&/basal8horas$/.test(id))picked=select(/^horas da manha\s*-\s*7\s*-\s*10 horas:\s*(.+)$/);
   if(id.startsWith("shbg")&&years>=18)picked=sex==="feminino"?select(/^mulher(?:es)?\s*:\s*(.+)$/):sex==="masculino"?select(/^home(?:m|ns)\s*:\s*(.+)$/):"";
   if(years>=19&&/^(tsh|igf1|igfbp3)/.test(id)){
     const table=id.startsWith("igfbp3")&&idx>=0?rows.slice(idx,idx+130).filter(l=>l.startsWith("|")):block;
     picked=unique(table.map(l=>{
       const row=l.replace(/\|/g," ").replace(/\s+/g," ").trim();
       const m=row.match(/^(?:de )?(\d+) a (\d+) (?:anos\s*[-–:]?\s*|de )(.+)$/i);
       return m&&years>=Number(m[1])&&years<=Number(m[2])?strip(m[3]):"";
     }));
   }
   let reason="";
   if(/^(colesterolldl|colesterolnaohdl)$/.test(rowId)&&targets.length&&compact.includes("risco cardio")){
     const col=rowId==="colesterolldl"?1:2;
     const goals=targets.map(l=>l.split("|").map(clean).filter(Boolean)).filter(r=>r.length===3);
     if(goals.length)reason="Meta por risco cardiovascular · "+goals.map(r=>r[0].replace(/intermediadio/i,"intermediário")+" "+r[col]).join(" · ");
   }
   if(id==="colesterolvldl"&&/nao ha mais valores de referencia para a fracao vldl/.test(compact))reason="Laudo sem intervalo de referência para VLDL";
   // Save both lists from this collection. The profile selects the applicable one.
   if(years>=18 && idx>=0){
     const list=(rx:RegExp)=>block.flatMap(line=>{
       const m=fold(line).match(rx);
       if(!m)return [];
       const value=strip(line.slice(-m[1].length));
       return simple.test(fold(value))?[value]:[];
     });
     const female=list(/^(?:mulher(?:es)?|feminino)\s*:\s*(.+)$/);
     const male=list(/^(?:homem|homens(?: normais)?|masculino)\s*:\s*(.+)$/);
     let f=unique(female),m=unique(male);
     if(/^(estradiol|hormoniofoliculo|hormonioluteinizante|dht)/.test(id)){
       const phases=block.filter(l=>/^(fase |pico do meio|pos[- ]menopausa|feminino (?:pre|pos)|sem trh|com trh|\d[oº]?.? trimestre)/.test(fold(l))&&/\d/.test(l));
       if(phases.length)f="Contexto: Depende da fase hormonal · "+phases.join(" · ");
     }
     if(id==="creatinofosfoquinase"&&years>19){
       const criteria=(pattern:RegExp)=>{
         const options=block.filter(l=>pattern.test(fold(l))&&/\d/.test(l));
         return options.length>1?"Contexto: Laudo com vários critérios para CK · "+options.join(" · "):"";
       };
       f=criteria(/^(?:mulher|mulheres adultas >19 anos)\s*:/);
       m=criteria(/^(?:homem|homens adultos >19 anos)\s*:/);
     }
     if(block.some(l=>/^feminino\s*:$/.test(fold(l)))&&block.some(l=>/^masculino\s*:$/.test(fold(l)))){
       const byAge=(label:string)=>{
         let active=false;
         const hits:string[]=[];
         for(const l of block){
           const header=fold(l).match(/^(feminino|masculino)\s*:$/);
           if(header){active=header[1]===label;continue;}
           const match=l.match(/^(\d+) a (\d+) anos\s*:\s*(.+)$/i);
           if(active&&match&&years>=Number(match[1])&&years<=Number(match[2])&&simple.test(fold(match[3])))hits.push(match[3]);
         }
         return unique(hits);
       };
       f=byAge("feminino");m=byAge("masculino");
     }
     if(id==="ferritina"){
       const header=block.map(fold).find(l=>/^idade (homem mulher|mulher homem)$/.test(l));
       const adultLine=block.find(l=>/^adultos?[. ]*:/i.test(l));
       const columns=adultLine?.match(/^adultos?[. ]*:\s*([\d.,]+ a [\d.,]+)\s+([\d.,]+ a [\d.,]+)\s*(ng\/ml)$/i);
       if(header&&columns){
         const maleFirst=header.endsWith("mulher");
         f=columns[maleFirst?2:1]+" "+columns[3];
         m=columns[maleFirst?1:2]+" "+columns[3];
       }
     }
     if(id==="testosteronalivre"){
       const ageRange=(label:string)=>unique(block.map(l=>{
         const hit=l.match(/^(\w+)\s+saud[aá]veis\s*\((\d+) a (\d+) anos\)\s*:\s*(.+)$/i);
         return hit&&fold(hit[1])===label&&years>=Number(hit[2])&&years<=Number(hit[3])&&simple.test(fold(hit[4]))?hit[4]:"";
       }));
       f=ageRange("mulheres");m=ageRange("homens");
     }
     if(f&&m){
       bySex[name]={Feminino:f,Masculino:m};
       picked=sex==="feminino"?f:sex==="masculino"?m:"Contexto: Confirme o sexo em Meu perfil";
       reason="";
     }
   }
   if(reason||picked){
      resolved[name]=references[name]=reason?"Contexto: "+reason:picked;
      delete statuses[name];delete tones[name];
   }
 }
 // The same enzyme may appear both on a panel and on its own page.
 // Resolve the two adjacent adult ranges before the pediatric table.
 if(years>=18){
   const matches=Array.from(rows.join(" ").matchAll(/fosfatase\s+alcalina\s*:?\s*(\d+(?:[.,]\d+)?)\s*u\s*\/\s*l\s*(?:material\s*:.{0,95}?)?v\.?\s*r\.?\s*:\s*homens?\s*:\s*([\d.,]+\s+a\s+[\d.,]+)\s*u\s*\/\s*l\s*mulheres\s*:\s*([\d.,]+\s+a\s+[\d.,]+)\s*u\s*\/\s*l/gi));
   const f=unique(matches.map(m=>m[3])),m=unique(matches.map(m=>m[2])),v=unique(matches.map(m=>m[1]));
   if(f&&m&&v){
     const label=/^fosfatase\s+alcalina(?:\s*\(u\/l\))?$/i;
     const name=markers.find(marker=>label.test(marker.n)&&marker.n.includes("/"))?.n||Object.keys(values).find(n=>label.test(n))||"FOSFATASE ALCALINA";
     if(!values[name]||Number(values[name].replace(",","."))===Number(v.replace(",","."))){
       values[name]=v;
       bySex[name]={Feminino:f+" U/L",Masculino:m+" U/L"};
       resolved[name]=references[name]=sex==="feminino"?bySex[name].Feminino:sex==="masculino"?bySex[name].Masculino:"Contexto: Confirme o sexo em Meu perfil";
       delete tones[name];delete statuses[name];
     }
   }
 }
 for(const pair of [["TGO (AST)","TRANSAMINASE OXALACETICA (AST)"],["TGP (ALT)","TRANSAMINASE PIRUVICA (ALT)"],["Gama GT","GAMA GLUTAMILTRANSFERASE (GAMA GT)"],["GAMA GLUTAMILTRANSFERASE","GAMA GLUTAMILTRANSFERASE (GAMA GT)"]]){
 const a=Object.keys(values).find(n=>k(n)===k(pair[0])),b=Object.keys(values).find(n=>k(n)===k(pair[1]));
 if(a&&b&&a!==b&&values[a]===values[b]){if(bySex[b]){bySex[a]=bySex[b];resolved[a]=references[a]=resolved[b];delete bySex[b];delete resolved[b];}if(!references[a])references[a]=references[b];if(statuses[b])statuses[a]=statuses[b];if(tones[b])tones[a]=tones[b];delete values[b];delete references[b];delete statuses[b];delete tones[b];delete groups[b];}
 }
 if(!Object.keys(values).length)throw new Error("Resultados não reconhecidos nas colunas do PDF.");
 return {date:[...dates][0]!,values,references,groups,statuses,tones,resolved,bySex};
}


