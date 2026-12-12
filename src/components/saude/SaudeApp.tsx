import { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera, ChevronDown, ClipboardList, Download, FileText, HeartHandshake, History,
  LayoutGrid, Plus, Search, Share, ShieldCheck, Trash2, Upload,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { classify, hasResult, type Classification } from "@/lib/saude/classify";
import { labKey, groupedData, applyProfile, countConflicts, mergeData, sortHistory, validateData } from "@/lib/saude/schema";
import { loadData, saveData } from "@/lib/saude/storage";
import { createExamReport, shareExamReport } from "@/lib/saude/report";
import { emptyData, type Marker, type SaudeData, type Tone } from "@/lib/saude/types";
import { parseAutomatic } from "@/lib/saude/parse";
import { extractPdfText } from "./extract";
import { ReviewSheet, type ReviewSource } from "./ReviewSheet";
import { GroupIcon, Logo, formatDate, toneBg, toneText } from "./ui";

type Tab = "exames" | "resumo" | "historico" | "cuidados";
type Filter = "todos" | "interpretacao" | "prioridade" | "normais" | "revisar";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "interpretacao", label: "Interpretação médica" },
  { id: "prioridade", label: "Prioridades" },
  { id: "normais", label: "Normais" },
];
const matchFilter = (f: Filter, t: Tone) =>
  f === "todos" || (f === "interpretacao" && (t === "orange" || t === "gray")) || (f === "prioridade" && t === "red") ||
  (f === "normais" && t === "green") || (f === "revisar" && t === "gray");

const comparisons=[
  ["compareFree","testosteronalivre","Testosterona livre","ng/dL"],
  ["compareIron","ferritina","Ferritina","ng/mL"],
  ["compareLDL","ldl","LDL","mg/dL"],
  ["compareNonHDL","naohdl","Não HDL","mg/dL"]
] as const;
function personalRange(data:SaudeData,name:string){
  const spec=comparisons.find(x=>x[1]===labKey(name));
  if(!spec)return null;
  const range=data.profile[spec[0]];
  if(!range)return null;
  return <p className="mt-2 border-t pt-2 text-muted-foreground">Comparação pessoal · {range} {spec[3]}<br/>A cor segue o laudo.</p>
}
interface Row { name: string; marker: Marker | undefined; group: string; prev: Classification; cur: Classification }

export function SaudeApp() {
  const [data, setData] = useState<SaudeData | null>(null);
  const [tab, setTab] = useState<Tab>("exames");
  const [profileDraft,setProfileDraft]=useState<SaudeData["profile"]|null>(null);
  const [profileBusy,setProfileBusy]=useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [review, setReview] = useState<ReviewSource | null>(null);
  const [incoming, setIncoming] = useState<SaudeData | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const jsonRef = useRef<HTMLInputElement>(null);
  const repairRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);

  useEffect(() => { let live = true; loadData().then(d => { if(live) setData(applyProfile(d)); }).catch(() => { if(live) setLoadError(true); }); return () => { live = false; }; }, []);
  const [loadError,setLoadError] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const persist = async (d: SaudeData): Promise<boolean> => {
    if (saving.current) return false;
    saving.current = true;
    try {
      d=applyProfile(d);
      await saveData(d);
      setData(d);
      setNotice({kind:"ok",text:"Histórico salvo no servidor."});
      return true;
    } catch (e) {
      setNotice({ kind: "error", text: e instanceof Error ? e.message : "Não foi possível salvar. Tente novamente." });
      return false;
    } finally { saving.current=false; }
  };

  async function onJsonFile(file: File | undefined) {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const r = validateData(parsed);
      if (!r.ok) {
        setNotice({ kind: "error", text: "Arquivo inválido: " + r.errors.slice(0, 3).join(" ") + (r.errors.length > 3 ? ` (+${r.errors.length - 3})` : "") });
        return;
      }
      setIncoming(r.data);
    } catch {
      setNotice({ kind: "error", text: "Não foi possível ler o arquivo. Ele precisa ser um JSON válido." });
    }
  }

  function exportBackup() {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `saude-em-dia-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function saveExam(date: string, values: Record<string, string>) {
    if (!data) throw new Error("Histórico indisponível.");
    const markers = [...data.markers];
    for (const n of Object.keys(values)) if (!markers.some((m) => m.n === n)) markers.push({ g: "Outros", n, r: "" });
    const history = data.history.map((h) => ({ ...h }));
    const i = history.findIndex((h) => h.date === date);
    const cur = i >= 0 ? history[i] : undefined;
    if (cur) {
      const status = { ...cur.status };
      const tone = { ...cur.tone };
      for (const [k, v] of Object.entries(values)) if (cur.values[k] !== v) { delete status[k]; delete tone[k]; }
      history[i] = { ...cur, date, values: { ...cur.values, ...values }, status, tone };
    } else history.push({ date, values, status: {}, tone: {} });
    if (!(await persist({ ...data, markers, history: sortHistory(history) }))) throw new Error("Não foi possível confirmar o salvamento. Seus valores continuam nesta revisão.");
    setReview(null);
    setTab("exames");
    setNotice({ kind: "ok", text: `Exame de ${formatDate(date)} salvo.` });
  }

  async function importPdf(file: File, repair=false) {
    if (!data || saving.current) return;
    setNotice({kind:"ok",text:"Lendo PDF automaticamente…"});
    try {
      const extracted=await extractPdfText(file);
      let parsed;
      try { parsed=parseAutomatic(extracted,data.markers,undefined,data.profile); }
      catch(e){
        if(repair||!(e instanceof Error)||e.message!=="Data de coleta ausente ou ambígua.")throw e;
        const entered=window.prompt("Informe a data da coleta ou atendimento (DD/MM/AAAA):","");
        if(entered===null){setNotice({kind:"error",text:"Importação cancelada. Nenhum dado foi alterado."});return;}
        const match=entered.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if(!match)throw new Error("Data inválida. Use DD/MM/AAAA e importe novamente.");
        parsed=parseAutomatic(extracted,data.markers,match[3]+"-"+match[2].padStart(2,"0")+"-"+match[1].padStart(2,"0"),data.profile);
      }
      const {date,values,references,groups,statuses,tones}=parsed;
      const existing=data.history.find(h=>h.date===date);
      const markers=data.markers.map(m=>({...m}));
      const bySex={...existing?.bySex};
      const savedReferences={...existing?.references};
      const savedValues={...existing?.values},savedStatus={...existing?.status},savedTone={...existing?.tone};
      const sameResult=(a:string,b:string)=>{
        const clean=(x:string)=>x.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase().replace(/\s+/g," ");
        if(clean(a)===clean(b))return true;
        const parse=(x:string)=>{const m=clean(x).match(/^([<>≤≥]?)\s*(\d+(?:[.,]\d+)?)\s*(.*)$/);return m?[m[1],Number(m[2].replace(",",".")),m[3]]:null;};
        const x=parse(a),y=parse(b);return !!x&&!!y&&x[0]===y[0]&&x[1]===y[1]&&(x[2]===y[2]||!x[2]||!y[2]);
      };
      if(repair){
        if(!existing)throw new Error("Não há resultados salvos para a data deste PDF.");
        let count=0;
        for(const [source,ref] of Object.entries(parsed.resolved)){
          const key=labKey(source);
          const targets=Object.keys(savedValues).filter(n=>n===source||(["ldl","naohdl"].includes(key)&&labKey(n)===key&&n.toLowerCase().includes("mg/dl")));
          for(const n of targets){
          if(!hasResult(savedValues[n])||!sameResult(savedValues[n],values[source])||(savedReferences[n]===ref&&JSON.stringify(bySex[n])===JSON.stringify(parsed.bySex[source])))continue;
          if(parsed.bySex[source])bySex[n]=parsed.bySex[source];
          else if(/^bilirrubina(?:direta|indireta)$/.test(key))delete bySex[n];
          savedReferences[n]=ref;
          delete savedTone[n];delete savedStatus[n];count++;
          }
        }
        if(!count){setNotice({kind:"ok",text:"Nenhuma referência nova para resultados coincidentes."});return;}
        const history=data.history.map(h=>h.date===date?{...h,bySex,references:savedReferences,tone:savedTone,status:savedStatus}:h);
        if(await persist({...data,history}))setNotice({kind:"ok",text:count+" referências atualizadas em "+formatDate(date)+". Valores preservados."});
        return;
      }
      let added=0,conflicts=0,updated=0;
      for(const [n,v] of Object.entries(values)){
        if(!hasResult(v))continue;
        const m=markers.find(x=>x.n===n),old=savedValues[n],ref=references[n]||"";
        if(hasResult(old)&&!sameResult(old,v)){conflicts++;continue;}
        if(bySex[n]&&parsed.resolved[n]&&!parsed.bySex[n]&&/^bilirrubina(?:direta|indireta)$/.test(labKey(n))){delete bySex[n];updated++;}
        if(parsed.bySex[n]&&JSON.stringify(bySex[n])!==JSON.stringify(parsed.bySex[n])){bySex[n]=parsed.bySex[n];updated++;}
        if((ref||!hasResult(old)) && savedReferences[n]!==ref){
          savedReferences[n]=ref;updated++;
          delete savedTone[n];delete savedStatus[n];
        }
        if(!m)markers.push({g:groups[n]||"Outros",n,r:""});
        if(m&&groups[n]&&m.g==="Outros"){m.g=groups[n];updated++;}
        if(!hasResult(old)){savedValues[n]=v;added++;}
        if(statuses[n]&&savedStatus[n]!==statuses[n]){savedStatus[n]=statuses[n];updated++;}
        if(tones[n]&&savedTone[n]!==tones[n]){savedTone[n]=tones[n];updated++;}
      }
      if(!added&&!updated){setNotice({kind:conflicts?"error":"ok",text:conflicts?"Não foi possível confirmar todos os resultados automaticamente. Histórico preservado.":"Nenhum resultado novo nesta data. Histórico mantido."});return;}
      const history=data.history.filter(h=>h.date!==date);
      history.push({date,values:savedValues,bySex,references:savedReferences,status:savedStatus,tone:savedTone});
      if(await persist({...data,markers,history:sortHistory(history)})){setTab("exames");setNotice({kind:"ok",text:`${added} resultados novos adicionados. ${conflicts?"Alguns resultados não puderam ser confirmados automaticamente.":"Resultados anteriores preservados."}`});}

    } catch(e){setNotice({kind:"error",text:e instanceof Error?e.message:"Falha na leitura do PDF."});}
  }

  if (!data) return <div className="min-h-dvh bg-background p-6 text-center"><p>{loadError ? "Não foi possível acessar o histórico. Nenhum dado foi alterado." : "Carregando histórico protegido…"}</p>{loadError && <Button onClick={()=>location.reload()} className="mt-4">Tentar novamente</Button>}</div>;
  const view=groupedData(data);
  const empty = data.history.length === 0 && data.markers.length === 0;

  return (
    <div className="mx-auto flex min-h-dvh w-full min-w-0 max-w-lg flex-col bg-background">
      <input ref={jsonRef} type="file" accept=".json,application/json,text/plain" className="hidden" data-testid="json-input"
        onChange={(e) => { void onJsonFile(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={repairRef} type="file" accept="application/pdf,.pdf" className="hidden"
        onChange={e=>{const f=e.target.files?.[0];if(f)void importPdf(f,true);e.target.value="";}} />
      <input ref={pdfRef} type="file" accept="application/pdf,.pdf" className="hidden" data-testid="pdf-input"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void importPdf(f); e.target.value = ""; }} />
      <input ref={photoRef} type="file" accept="image/*" className="hidden" data-testid="photo-input"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) setReview({ kind: "photo", file: f }); e.target.value = ""; }} />

      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b bg-background/95 px-3 sm:px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] backdrop-blur">
        <div className="flex min-w-0 items-center gap-2.5">
          <Logo />
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold leading-tight">Saúde em Dia</h1>
            <button type="button" className="flex min-h-8 max-w-full items-center gap-1 text-sm text-muted-foreground" onClick={()=>setProfileDraft({...data.profile})}>{data.profile.name || "Meu perfil"} <ChevronDown className="size-3"/></button>
          </div>
        </div>
        <Button size="sm" className="h-8 shrink-0 rounded-full px-3" onClick={() => setAddOpen(true)}>
          <Plus className="size-4" /> Exame
        </Button>
      </header>

      {notice && (
        <p role={notice.kind === "error" ? "alert" : "status"}
          className={`mx-4 mt-3 rounded-xl p-3 text-sm ${notice.kind === "error" ? "bg-tone-red-soft text-tone-red" : "bg-tone-green-soft text-tone-green"}`}>
          {notice.text}
        </p>
      )}

      <main className="min-w-0 flex-1 px-3 sm:px-4 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] pt-3">
        {empty ? (
          <Onboarding onImport={() => jsonRef.current?.click()} onAdd={() => setAddOpen(true)} />
        ) : tab === "exames" ? (
          <ExamsTab data={view} />
        ) : tab === "resumo" ? (
          <SummaryTab data={view} />
        ) : tab === "historico" ? (
          <HistoryTab data={view} onDelete={(dates) => { const history = data.history.filter(h => !dates.includes(h.date)); return persist({ ...data, history, markers: data.markers.filter(m => history.some(h => Object.prototype.hasOwnProperty.call(h.values,m.n))) }); }} />
        ) : (
          <CareTab data={view} onExport={exportBackup} onImport={() => jsonRef.current?.click()} onClear={() => setConfirmClear(true)} />
        )}
      </main>

      {!empty && (
        <nav className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
          <div className="mx-auto grid max-w-lg grid-cols-4">
            {([["exames", "Exames", LayoutGrid], ["resumo", "Resumo", ClipboardList], ["historico", "Histórico", History], ["cuidados", "Cuidados", HeartHandshake]] as const).map(([id, label, Icon]) => (
              <button key={id} onClick={() => setTab(id)} aria-current={tab === id ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${tab === id ? "text-primary" : "text-muted-foreground"}`}>
                <Icon className="size-5" strokeWidth={1.75} />
                {label}
              </button>
            ))}
          </div>
        </nav>
      )}

      <Sheet open={!!profileDraft} onOpenChange={o=>{if(!o&&!profileBusy)setProfileDraft(null);}}>
        <SheetContent side="bottom" className="max-h-[85dvh] w-full max-w-lg mx-auto overflow-y-auto overscroll-contain rounded-t-3xl pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
          <SheetHeader className="text-left"><SheetTitle>Meu perfil</SheetTitle><SheetDescription>Informações pessoais e histórico de saúde do perfil conectado.</SheetDescription></SheetHeader>
          {profileDraft && <form className="mt-4 space-y-3" onSubmit={async e=>{e.preventDefault();setProfileBusy(true);try{if(await persist({...data,profile:profileDraft})){setProfileDraft(null);setNotice({kind:"ok",text:"Perfil salvo."});}}finally{setProfileBusy(false);}}}>
            <label className="block text-sm">Sexo<select className="mt-1 h-11 w-full rounded-md border bg-background px-3 text-base" value={profileDraft.sex||""} onChange={e=>setProfileDraft({...profileDraft,sex:e.target.value})}><option value="">Não informado</option><option>Masculino</option><option>Feminino</option><option>Outro</option><option>Prefiro não informar</option></select></label>
            <p className="text-xs text-muted-foreground">{["Feminino","Masculino"].includes(profileDraft.sex||"")?"Sexo usado nas referências do laudo após salvar o perfil.":"Confirme o sexo para comparar exames com faixas específicas."}</p>
            <div className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-3">{([["age","Idade (anos)",0,130],["height","Altura (cm)",1,280],["weight","Peso (kg)",0.1,700]] as const).map(([k,label,min,max])=><label key={k} className="text-sm">{label}<Input className="mt-1 h-11 min-w-0 text-base" type="number" min={min} max={max} step={k==="age"?1:0.1} value={profileDraft[k]||""} onChange={e=>setProfileDraft({...profileDraft,[k]:e.target.value})}/></label>)}</div>
            <label className="block text-sm">Doenças ou comorbidades<textarea className="mt-1 min-h-24 w-full rounded-md border bg-background p-3 text-base" value={profileDraft.clinicalHistory} onChange={e=>setProfileDraft({...profileDraft,clinicalHistory:e.target.value})} placeholder="Informe condições de saúde, se houver."/></label>
            <details className="rounded-xl border p-3 text-sm">
              <summary className="cursor-pointer font-medium">Faixas pessoais de comparação</summary>
              <p className="my-2 text-xs text-muted-foreground">Anotações pessoais. As cores usam o laudo e as metas de colesterol dependem do risco cardiovascular.</p>
              {comparisons.map(([key,,label,unit])=><label className="mt-2 block" key={key}>{label} ({unit})<Input maxLength={40} className="mt-1" value={profileDraft[key]||""} onChange={e=>setProfileDraft({...profileDraft,[key]:e.target.value})}/></label>)}
            </details>
            <Button type="submit" disabled={profileBusy} className="h-11 w-full">{profileBusy?"Salvando…":"Salvar perfil"}</Button>
            <Button type="button" variant="outline" disabled={profileBusy} className="h-11 w-full" onClick={async()=>{setProfileBusy(true);try{const r=await fetch("/api/logout",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});if(!r.ok)throw Error();location.reload();}catch{setProfileBusy(false);alert("Não foi possível sair. Tente novamente.");}}}>Sair da conta</Button>
          </form>}
        </SheetContent>
      </Sheet>
      <Sheet open={addOpen} onOpenChange={setAddOpen}>
        <SheetContent side="bottom" className="rounded-t-3xl pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
          <SheetHeader className="text-left">
            <SheetTitle>Adicionar exame</SheetTitle>
            <SheetDescription>PDF importado automaticamente; resultados salvos no servidor protegido.</SheetDescription>
          </SheetHeader>
          <button type="button" className="mt-3 w-full text-left text-sm underline underline-offset-4" onClick={()=>{setAddOpen(false);setProfileDraft({...data.profile});}}>
            {["Feminino","Masculino"].includes(data.profile.sex||"")?"Sexo para as referências · "+data.profile.sex+" · Editar":"Confirmar sexo no perfil para usar as faixas do laudo"}
          </button>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {([
              ["PDF do laudo", FileText, () => pdfRef.current?.click()],
              ["Foto do laudo", Camera, () => photoRef.current?.click()],
            ] as const).map(([label, Icon, act]) => (
              <button key={label} onClick={() => { act(); setAddOpen(false); }}
                className="flex flex-col items-start gap-2 rounded-2xl border p-3 text-left text-sm font-medium active:bg-muted">
                <span className="flex size-9 items-center justify-center rounded-xl bg-tone-green-soft text-tone-green"><Icon className="size-5" strokeWidth={1.75} /></span>
                {label}
              </button>
            ))}
          </div>
          <Button className="mt-3 w-full" variant="outline" onClick={()=>{repairRef.current?.click();setAddOpen(false);}}>Atualizar referências pelo PDF</Button>
        </SheetContent>
      </Sheet>

      <ReviewSheet source={review} data={data} onClose={() => setReview(null)} onSave={saveExam} />

      <AlertDialog open={!!incoming} onOpenChange={(o) => !o && setIncoming(null)}>
        <AlertDialogContent className="max-w-[92vw] rounded-2xl sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Importar backup?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-1 text-sm">
                <p>O arquivo tem {incoming?.markers.length} marcadores e {incoming?.history.length} datas de exame.</p>
                {!empty && incoming && (
                  <p>Mesclar mantém seus dados e substitui {countConflicts(data, incoming)} valor(es) diferente(s) nas mesmas datas. Substituir apaga os dados atuais.</p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            {!empty && (
              <AlertDialogAction className="bg-secondary text-secondary-foreground hover:bg-secondary/80"
                onClick={async (e) => { e.preventDefault(); if (incoming && await persist(mergeData(data, incoming))) { setIncoming(null); setTab("exames"); } }}>
                Mesclar
              </AlertDialogAction>
            )}
            <AlertDialogAction onClick={async (e) => { e.preventDefault(); if (incoming && await persist(incoming)) { setIncoming(null); setTab("exames"); } }}>
              {empty ? "Importar" : "Substituir tudo"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent className="max-w-[92vw] rounded-2xl sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar todos os dados?</AlertDialogTitle>
            <AlertDialogDescription>Isso remove os exames do servidor. Exporte um backup antes, se quiser guardar.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { void persist(emptyData()); }}>Apagar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function InstallHint() {
  return (
    <div className="rounded-2xl border p-4 text-sm">
      <p className="font-medium">Instalar no iPhone</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
        <li>Abra este site no Safari.</li>
        <li>Toque em Compartilhar <Share className="inline size-4 align-text-bottom" />.</li>
        <li>Escolha <span className="font-medium text-foreground">Adicionar à Tela de Início</span>.</li>
      </ol>
    </div>
  );
}

function Onboarding({ onImport, onAdd }: { onImport: () => void; onAdd: () => void }) {
  return (
    <div className="space-y-4 pt-4">
      <div className="rounded-3xl bg-tone-green-soft p-5">
        <Logo className="size-12" />
        <h2 className="mt-4 text-2xl font-semibold">Seus exames, lado a lado</h2>
        <p className="mt-2 text-sm text-muted-foreground">Compare resultados entre datas. Os resultados revisados ficam no servidor protegido; os arquivos dos laudos são lidos no aparelho.</p>
        <div className="mt-5 flex flex-col gap-2">
          <Button size="lg" className="rounded-xl" onClick={onImport}><Upload className="size-4" /> Importar histórico JSON</Button>
          <Button size="lg" variant="outline" className="rounded-xl bg-background" onClick={onAdd}><Plus className="size-4" /> Adicionar exame</Button>
        </div>
      </div>
      <p className="flex gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-4 shrink-0 text-primary" /> Acesso individual protegido. Faça backups regulares em Cuidados.</p>
      <InstallHint />
    </div>
  );
}

function useRows(data: SaudeData, prevDate: string, curDate: string): Row[] {
  return useMemo(() => {
    const prev = data.history.find((h) => h.date === prevDate);
    const cur = data.history.find((h) => h.date === curDate);
    const names = [...data.markers.map((m) => m.n)];
    for (const e of [prev, cur]) if (e) for (const k of Object.keys(e.values)) if (!names.includes(k)) names.push(k);
    return names.map((n) => {
      const marker = data.markers.find((m) => m.n === n);
      return { name: n, marker, group: marker?.g || "Outros", prev: classify(marker, n, prev), cur: classify(marker, n, cur) };
    });
  }, [data, prevDate, curDate]);
}

function ExamsTab({ data }: { data: SaudeData }) {
  const dates = useMemo(() => [...new Set(data.history.map((h) => h.date))].sort(), [data.history]);
  // null means all dates, including exams added in the future.
  const [selection, setSelection] = useState<string[] | null>(null);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [reportOpen,setReportOpen]=useState(false);
  const [reportDates,setReportDates]=useState<string[]>([]);
  const [reportError,setReportError]=useState("");
  const [reportBusy,setReportBusy]=useState(false);
  const recentDates=dates;
  const [reportFile,setReportFile]=useState<File|null>(null);
  const [reportUrl,setReportUrl]=useState("");
  useEffect(()=>{
    if(!reportFile){setReportUrl("");return;}
    const url=URL.createObjectURL(reportFile);
    setReportUrl(url);
    return ()=>URL.revokeObjectURL(url);
  },[reportFile]);
  function openReport(){
    setReportDates(recentDates.slice(-4));
    setReportFile(null);
    setReportError("");
    setReportOpen(true);
  }
  function changeReportDates(dates:string[]){
    if(dates.length>4){setReportError("Selecione no máximo quatro exames por PDF.");return;}
    setReportDates(dates);
    setReportFile(null);
    setReportError("");
  }
  async function exportReport(){
    if(reportBusy)return;
    setReportBusy(true);
    setReportError("");
    try{
      const file=createExamReport(data,reportDates.filter(d=>recentDates.includes(d)));
      setReportFile(file);
      await shareExamReport(file);
    }catch(e){setReportError(e instanceof Error?e.message:"Não foi possível gerar o PDF.");}
    finally{setReportBusy(false);}
  }
  async function shareReport(){
    if(!reportFile)return;
    setReportError("");
    try{await shareExamReport(reportFile);}
    catch(e){setReportError(e instanceof Error?e.message:"Não foi possível compartilhar o PDF.");}
  }
  const [filter, setFilter] = useState<Filter>("todos");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const minimum = Math.min(1, dates.length);
  const selectedDates = useMemo(() => {
    const valid = selection === null ? dates : dates.filter((d) => selection.includes(d));
    return valid.length >= minimum ? valid : dates;
  }, [dates, selection, minimum]);
  const latestDate = selectedDates.at(-1) ?? "";

  function toggleDate(date: string) {
    const next = selectedDates.includes(date)
      ? selectedDates.filter((d) => d !== date)
      : dates.filter((d) => d === date || selectedDates.includes(d));
    if (next.length >= minimum) setSelection(next.length === dates.length ? null : next);
  }

  const rows = useMemo(() => {
    const byDate = new Map(data.history.map((h) => [h.date, h]));
    const entries = selectedDates.map((d) => byDate.get(d));
    const names = new Set<string>();
    const markers = new Map(data.markers.map((m) => [m.n, m]));
    for (const e of entries) if (e) for (const [k,v] of Object.entries(e.values)) if(hasResult(v)) names.add(k);
    return [...names].map((name) => {
      const marker = markers.get(name);
      const results = selectedDates.map((date, i) => ({ date, ...classify(marker, name, entries[i]) })).filter(r=>r.value!==undefined);
      return { name, marker, group: marker?.g || "Outros", results, cur: results.at(-1) ?? classify(marker, name, undefined) };
    });
  }, [data, selectedDates, latestDate]);

  const fanRows = rows.filter(r => /^FAN HEp-2 - /i.test(r.name));
  const fanDates = selectedDates.flatMap(date => {
    const parts = fanRows.flatMap(r => r.results.filter(v => v.date === date));
    if (!parts.length) return [];
    const negative = parts.every(v => /^não reagente$/i.test(v.value?.trim() || ""));
    const positive = parts.some(v => /^reagente$/i.test(v.value?.trim() || ""));
    const tone = positive ? "red" as const : negative && parts.length === 6 ? "green" as const : "gray" as const;
    return [{...parts[0], date, tone, label: tone === "green" ? "Normal" : tone === "red" ? "Alterado" : "Revisar", value: tone === "green" ? "Não reagente" : positive ? "Reagente" : "Ver componentes"}];
  });
  const displayRows = [...rows.filter(r => !fanRows.includes(r)), ...(fanDates.length ? [{name:"FAN HEp-2", group:"Autoimunidade", marker:undefined, results:fanDates, cur:fanDates[fanDates.length-1]!}] : [])];
  const nq = q.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const [category,setCategory]=useState("");
  const categories=[...new Set(displayRows.map(r=>r.group))].sort((a,b)=>a.localeCompare(b,"pt-BR"));
  const selectedGroup=categories.includes(category)?category:"";
  const filteredRows = filter==="interpretacao" ? displayRows.map(row=>{
    const results=row.results.filter(item=>matchFilter("interpretacao",item.tone));
    return {...row,results,cur:results.at(-1)??row.cur};
  }).filter(row=>row.results.length>0) : displayRows;
  const shown = filteredRows.filter((r) => (!selectedGroup||r.group===selectedGroup)&&matchFilter(filter, r.cur.tone) &&
    (r.name + " " + r.group).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().includes(nq));
  const blueCount=shown.reduce((count,row)=>count+row.results.length,0);
  const groups = [...new Set(shown.map((r) => r.group))];

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => setDatePickerOpen(true)} disabled={!dates.length}
        aria-label="Selecionar datas para comparação" className="w-full rounded-xl border px-3 py-2.5 text-left disabled:opacity-60">
        <span className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Datas para comparação</span>
          <span className="flex items-center gap-1 text-xs font-medium text-primary">{selectedDates.length} {selectedDates.length === 1 ? "exame" : "exames"} <ChevronDown className="size-4" /></span>
        </span>
        <span className="mt-2 flex flex-wrap gap-1.5">
          {selectedDates.map((d) => <span key={d} className="rounded-lg bg-muted px-2 py-1 text-xs font-medium tabular-nums">{formatDate(d)}</span>)}
          {!selectedDates.length && <span className="text-sm text-muted-foreground">Nenhum exame disponível</span>}
        </span>
      </button>
      <Sheet open={datePickerOpen} onOpenChange={setDatePickerOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] w-full max-w-lg mx-auto overflow-y-auto overscroll-contain rounded-t-3xl pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
          <SheetHeader className="text-left">
            <SheetTitle>Comparar exames</SheetTitle>
            <SheetDescription>{dates.length >= 2 ? "Selecione uma ou mais datas para visualizar ou comparar os exames." : "Selecione a data disponível."}</SheetDescription>
          </SheetHeader>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setSelection(null)}>Todos os exames</Button>
            {dates.length > 2 && <Button size="sm" variant="outline" onClick={() => setSelection(dates.slice(-2))}>2 mais recentes</Button>}
          </div>
          <div className="mt-3 max-h-[42dvh] space-y-1 overflow-y-auto overscroll-contain">
            {[...dates].reverse().map((d) => {
              const checked = selectedDates.includes(d);
              return <label key={d} className="flex items-center justify-between gap-3 rounded-xl border px-3 py-3 text-sm">
                <span>{formatDate(d)} {d === dates.at(-1) && <span className="ml-1 text-xs text-muted-foreground">Mais recente</span>}</span>
                <input type="checkbox" className="size-5 accent-primary" checked={checked} disabled={checked && selectedDates.length <= minimum} onChange={() => toggleDate(d)} />
              </label>;
            })}
          </div>
          <Button className="mt-4 w-full rounded-xl" onClick={() => setDatePickerOpen(false)}>Comparar {selectedDates.length} {selectedDates.length === 1 ? "exame" : "exames"}</Button>
        </SheetContent>
      </Sheet>
      <Button variant="outline" size="sm" className="h-9 w-full rounded-xl border-primary/30 text-primary" disabled={!dates.length} onClick={openReport}>
        <Download className="size-4" /> Exportar PDF
      </Button>
      <Sheet open={reportOpen} onOpenChange={o=>{setReportOpen(o);if(!o){setReportFile(null);setReportError("");}}}>
        <SheetContent side="bottom" className="max-h-[85dvh] w-full max-w-lg mx-auto overflow-y-auto overscroll-contain rounded-t-3xl pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
          <SheetHeader className="text-left">
            <SheetTitle>Exportar comparação em PDF</SheetTitle>
            <SheetDescription>Selecione até quatro exames por PDF. O PDF compara todos os marcadores em uma tabela compacta, mantendo as cores, independentemente dos filtros.</SheetDescription>
          </SheetHeader>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={()=>changeReportDates(recentDates.slice(-4))}>4 mais recentes</Button>
            {recentDates.length>2 && <Button size="sm" variant="outline" onClick={()=>changeReportDates(recentDates.slice(-2))}>2 mais recentes</Button>}
          </div>
          <div className="mt-3 space-y-1">
            {[...recentDates].reverse().map(d=><label key={d} style={{opacity:reportDates.length>=4&&!reportDates.includes(d)?0.25:1, backgroundColor:reportDates.includes(d)?"rgba(25,137,76,0.07)":undefined}} className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm transition-opacity ${reportDates.includes(d) ? "border-primary/40 bg-primary/5" : reportDates.length>=4 ? "opacity-30 cursor-not-allowed" : ""}`}> 
              <span>{formatDate(d)}</span>
              <input type="checkbox" className="size-5 accent-primary" checked={reportDates.includes(d)} disabled={!reportDates.includes(d)&&reportDates.length>=4} onChange={()=>changeReportDates(reportDates.includes(d)?reportDates.filter(x=>x!==d):[...reportDates,d])} />
            </label>)}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Relatório A4 com o menor número de páginas possível, sem cortar resultados. Gerado no aparelho.</p>
          <Button className="mt-3 w-full rounded-xl" disabled={reportBusy||!reportDates.length} onClick={()=>void exportReport()}>
            <FileText className="size-4" /> {reportBusy?"Gerando PDF…":"Gerar PDF ("+reportDates.length+" exame"+(reportDates.length===1?"":"s")+")"}
          </Button>
          {reportFile&&reportUrl&&<div className="mt-3 space-y-2">
            <p role="status" className="text-sm font-medium text-primary">PDF gerado.</p>
            <a href={reportUrl} download={reportFile.name} className="flex h-10 items-center justify-center gap-2 rounded-xl border border-primary/30 text-sm font-medium text-primary"><Download className="size-4"/> Baixar PDF</a>
            <Button variant="outline" className="w-full rounded-xl" onClick={()=>void shareReport()}><Share className="size-4"/> Compartilhar PDF</Button>
          </div>}
          {reportError && <p role="alert" className="mt-2 text-sm text-tone-red">{reportError}</p>}
        </SheetContent>
      </Sheet>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Buscar marcador" placeholder="Buscar marcador" value={q} onChange={(e) => setQ(e.target.value)} className="h-10 rounded-xl bg-muted pl-9" />
      </div>
      <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
        {FILTERS.map((f) => (
          <button key={f.id} onClick={() => setFilter(f.id)} aria-pressed={filter === f.id}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium ${filter === f.id ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground"}`}>
            {f.label}
          </button>
        ))}
      </div>
      <select aria-label="Filtrar por grupo" value={selectedGroup} onChange={e=>setCategory(e.target.value)} className="my-1 h-10 w-full rounded-xl border bg-background px-3 text-sm">
        <option value="">Todos os grupos</option>
        {categories.map(g=><option key={g} value={g}>{g}</option>)}
      </select>
      {latestDate && <p className="text-[11px] text-muted-foreground">{filter==="interpretacao" ? (blueCount===1?"1 balão azul":blueCount+" balões azuis")+" nas datas selecionadas" : "Status do último resultado disponível de cada marcador."}</p>}
      {shown.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">Nenhum marcador encontrado.</p>}
      {groups.map((g) => (
        <section key={g}>
          <h2 className="mb-1 mt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g}</h2>
          <ul className="divide-y rounded-xl border">
            {shown.filter((r) => r.group === g).map((r) => {
              const isOpen = open === r.name;
              return (
                <li key={r.name}>
                  <button className="flex min-h-10 w-full items-center gap-2 px-2.5 py-1.5 text-left" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.name)}>
                    <span className="shrink-0 [&>span]:size-7 [&>span]:rounded-lg [&_svg]:size-4"><GroupIcon group={r.group} name={r.name} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium leading-tight">{r.name}</span>
                      <span className={`block text-[11px] leading-tight ${toneText[r.cur.tone]}`}>{r.cur.label}</span>
                    </span>
                    <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`} />
                  </button>
                  <div className="flex flex-wrap items-stretch gap-1.5 px-2.5 pb-1.5">
                    {r.results.map((result) => (
                      <div key={result.date} title={result.label} className={`${result.value && !/^\s*[<>≤≥]?\s*-?\d/.test(result.value) ? "w-auto max-w-full" : "w-[calc((100%_-_12px)/3)] max-w-[5.5rem] min-[400px]:w-[calc((100%_-_18px)/4)]"} min-w-0 rounded-md border px-1 py-1 ${result.tone === "red" ? "border-tone-red/30 bg-tone-red-soft" : result.tone === "green" ? "border-tone-green/30 bg-tone-green-soft" : result.tone === "orange" ? "border-blue-400 bg-tone-orange-soft" : "border-blue-300 bg-blue-50 dark:bg-blue-950"}`}>
                        <p className="text-[10px] leading-tight tabular-nums text-muted-foreground">{formatDate(result.date)}</p>
                        <p className={`break-words text-xs leading-tight font-semibold tabular-nums ${toneText[result.tone]}`}>{result.value?.match(/^\s*[<>≤≥]?\s*-?\d+(?:[.,]\d+)*/)?.[0].trim() ?? result.value ?? "—"}</p>

                      </div>
                    ))}
                  </div>
                  {isOpen && (
                    <div className="space-y-2 px-3 pb-3 text-sm">
                      {r.name === "FAN HEp-2" ? <div className="space-y-2">{r.results.map(d => <div key={d.date}><p className="text-xs font-medium text-muted-foreground">{formatDate(d.date)}</p>{fanRows.map(part => { const v=part.results.find(x=>x.date===d.date); return v ? <div key={part.name} className="flex justify-between gap-2 border-b py-1 text-xs"><span>{part.name.replace(/^FAN HEp-2 - /i,"")}</span><span className={/^não reagente$/i.test(v.value||"") ? toneText.green : toneText[v.tone]}>{v.value}</span></div> : null; })}</div>)}</div> : <>{r.results.map(item=>{
                        const ref=data.history.find(h=>h.date===item.date)?.references?.[r.name]??r.marker?.r;
                        return <div key={item.date} className="rounded-lg bg-muted/40 p-2 text-xs">
                          <p className="font-medium">{formatDate(item.date)} · {item.label}</p>
                          {data.history.find(h=>h.date===item.date)?.bySex?.[r.name]&&data.profile.sex&&<p>Sexo no perfil · {data.profile.sex}</p>}
                          <p className="mt-1">{ref?.replace(/^Contexto: /,"").replace(/^Depende da fase hormonal · /,"Faixas por fase hormonal · ")||"Referência não identificada no laudo"}</p>
                          {ref && /^(vitamina d|tsh|shbg)/i.test(r.name)&&<p>Faixa geral. Condições específicas podem ter outros limites.</p>}
                        </div>;
                      })}{personalRange(data,r.name)}</>}
                      <p><span className="text-muted-foreground">Orientação: </span>{examGuidance(r.name, r.cur, r.marker?.guidance)}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function SummaryTab({ data }: { data: SaudeData }) {
  const [selectedTone,setSelectedTone]=useState<Tone | "all" | null>(null);
  const last = data.history.at(-1)?.date ?? "";
  const rows = useMemo(() => {
    const entries = [...data.history].sort((a,b)=>b.date.localeCompare(a.date));
    const names = new Set<string>();
    for(const e of entries) for(const [name,value] of Object.entries(e.values)) if(hasResult(value)) names.add(name);
    const result = [...names].filter(name=>!/^FAN HEp-2 - /i.test(name)).map(name=>{
      const marker=data.markers.find(m=>m.n===name);
      const entry=entries.find(e=>hasResult(e.values[name]));
      const cur=classify(marker,name,entry);
      return {name,cur:cur.tone==="gray"?{...cur,tone:"orange" as const}:cur};
    });
    const fan=entries.find(e=>Object.keys(e.values).some(n=>/^FAN HEp-2 - /i.test(n)&&hasResult(e.values[n])));
    if(fan){const parts=Object.entries(fan.values).filter(([n,v])=>/^FAN HEp-2 - /i.test(n)&&hasResult(v));const negative=parts.length===6&&parts.every(([,v])=>/^não reagente$/i.test(v.trim()));const positive=parts.some(([,v])=>/^reagente$/i.test(v.trim()));const base=classify(undefined,parts[0][0],fan);result.push({name:"FAN HEp-2",cur:{...base,tone:negative?"green":positive?"red":"orange",value:negative?"Não reagente":positive?"Reagente":"Ver componentes"}});}
    return result;
  }, [data]);
  const fanEntry=[...data.history].sort((a,b)=>b.date.localeCompare(a.date)).find(e=>Object.entries(e.values).some(([n,v])=>/^FAN HEp-2 - /i.test(n)&&hasResult(v)));
  const fanParts=Object.entries(fanEntry?.values??{}).filter(([n,v])=>/^FAN HEp-2 - /i.test(n)&&hasResult(v));
  const count = (t: Tone | "all") => rows.filter((r) => r.cur.value !== undefined && (t==="all"||r.cur.tone === t)).length;
  const tiles: [Tone | "all", string][] = [["green", "Na referência"], ["orange", "Interpretação médica"], ["red", "Prioridades"], ["all", "Total de exames"]];
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{last ? `Resumo geral · Última coleta: ${formatDate(last)}` : "Nenhum exame salvo ainda."}</p>
      <div className="grid grid-cols-2 gap-2">
        {tiles.map(([t, l]) => (
          <button type="button" key={t} aria-pressed={selectedTone===t} onClick={()=>setSelectedTone(old=>old===t?null:t)} className={`rounded-2xl p-4 text-left transition-opacity ${toneBg[t==="all"?"gray":t]} ${selectedTone===t?"ring-2 ring-current":selectedTone?"opacity-50":""}`}>
            <p className="text-3xl font-semibold tabular-nums">{count(t)}</p>
            <p className="text-xs font-medium">{l}</p>
          </button>
        ))}
      </div>
      {selectedTone !== null && (
        <div className="rounded-2xl border p-4">
          <p className="text-sm font-medium">{tiles.find(([t])=>t===selectedTone)?.[1]} · {count(selectedTone)}</p>
          {count(selectedTone)===0 && <p className="mt-2 text-sm text-muted-foreground">Nenhum resultado nesta classificação.</p>}
          <ul className="mt-2 space-y-1 text-sm">
            {rows.filter((r) => r.cur.value !== undefined && (selectedTone==="all"||r.cur.tone === selectedTone)).map((r) => (
              <li key={r.name}><div className="flex justify-between gap-2"><span className="min-w-0">{r.name}</span><span className={`shrink-0 font-semibold ${toneText[r.cur.tone]}`}>{r.cur.value}</span></div>{r.name==="FAN HEp-2"&&<ul className="ml-2 mt-2 mb-3 space-y-1 border-l pl-2 text-xs">{fanParts.map(([name,value])=><li key={name} className="flex justify-between gap-2"><span>{name.replace(/^FAN HEp-2 - /i,"")}</span><span className={`shrink-0 font-medium ${toneText[/^não reagente$/i.test(value.trim())?"green":/^reagente$/i.test(value.trim())?"red":"orange"]}`}>{value}</span></li>)}</ul>}</li>
            ))}
          </ul>
        </div>
      )}
      {(data.profile.name || data.profile.clinicalHistory) && (
        <div className="rounded-2xl border p-4 text-sm">
          <p className="font-medium">{data.profile.name || "Perfil"}</p>
          {data.profile.clinicalHistory && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{data.profile.clinicalHistory}</p>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Este app não faz diagnóstico. Cores vêm dos laudos importados ou de faixas numéricas simples.</p>
    </div>
  );
}

function HistoryTab({ data, onDelete }: { data: SaudeData; onDelete: (dates: string[]) => Promise<boolean> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const valid = selected.filter(d=>data.history.some(h=>h.date===d));
  return (
    <div className="space-y-2">
      {data.history.length>0 && <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{valid.length} selecionado(s)</span>
        <Button variant="outline" size="sm" disabled={!valid.length||busy} className="text-destructive" onClick={()=>setConfirm(true)}><Trash2 className="size-4"/> Excluir selecionados</Button>
      </div>}
      {[...data.history].reverse().map(h=>(
        <div key={h.date} className="rounded-2xl border">
          <div className="flex items-center gap-2 pl-4">
            <input type="checkbox" aria-label={"Selecionar exame de "+formatDate(h.date)} className="size-5 shrink-0 accent-primary" checked={valid.includes(h.date)} disabled={busy} onChange={e=>setSelected(s=>e.target.checked?[...s,h.date]:s.filter(d=>d!==h.date))}/>
            <button className="flex min-w-0 flex-1 items-center justify-between p-3 text-left" aria-expanded={open===h.date} onClick={()=>setOpen(open===h.date?null:h.date)}>
              <span><span className="block font-medium">{formatDate(h.date)}</span><span className="text-xs text-muted-foreground">{Object.values(h.values).filter(hasResult).length} valores</span></span>
              <ChevronDown className="size-4 text-muted-foreground"/>
            </button>
          </div>
          {open===h.date && <div className="border-t p-4"><ul className="space-y-1 text-sm">{Object.entries(h.values).filter(([,v])=>hasResult(v)).map(([k,v])=>{const result=classify(data.markers.find(m=>m.n===k),k,h);return <li key={k} className="flex justify-between gap-2"><span>{k}</span><span className={toneText[result.tone]}>{v}</span></li>;})}</ul></div>}
        </div>
      ))}
      {!data.history.length && <p className="py-10 text-center text-sm text-muted-foreground">Nenhum exame salvo.</p>}
      <AlertDialog open={confirm} onOpenChange={o=>{if(!busy)setConfirm(o);}}>
        <AlertDialogContent className="max-w-[92vw] rounded-2xl sm:max-w-md">
          <AlertDialogHeader><AlertDialogTitle>Excluir {valid.length} exame(s)?</AlertDialogTitle><AlertDialogDescription>Somente os resultados das datas selecionadas serão removidos do seu perfil: {valid.map(formatDate).join(", ")}.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel><AlertDialogAction disabled={busy||!valid.length} className="bg-destructive text-destructive-foreground" onClick={async e=>{e.preventDefault();setBusy(true);try{if(await onDelete(valid)){setSelected([]);setConfirm(false);}}finally{setBusy(false);}}}>Excluir</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function examGuidance(name: string, result: Classification, custom?: string): string {
  if(result.tone==="orange") return "A interpretação deste resultado depende da avaliação do médico em conjunto com o histórico e o laudo.";
  if(custom?.trim()) return custom;
  if(result.tone==="green") return "Resultado dentro da referência informada. Mantenha o acompanhamento habitual conforme orientação médica.";
  if(result.tone==="gray") return "Confirme a referência aplicável no laudo com seu médico antes de interpretar este resultado.";
  const n=name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  if(/creatinina|egfr|ureia/.test(n)) return "Converse com seu médico sobre a função renal e a evolução dos resultados. Não altere medicamentos ou ingestão de líquidos por conta própria.";
  if(/potassio|sodio|calcio|magnesio|fosforo/.test(n)) return "Solicite avaliação médica do desequilíbrio e da necessidade de repetir o exame. Não use suplementos nem altere a dieta ou medicamentos sem orientação. Se houver palpitações, desmaio ou fraqueza intensa, procure atendimento urgente.";
  if(/hemoglobina|hemacias|hematocrito|vcm|hcm|chcm|rdw/.test(n)) return "Avalie o hemograma em conjunto com seu médico para investigar a causa da alteração. Não inicie ferro ou vitaminas por conta própria.";
  if(/leucocitos|neutrofilos|linfocitos|plaquetas/.test(n)) return "Converse com seu médico sobre a contagem de células sanguíneas e a necessidade de investigação ou repetição do exame.";
  return "Resultado fora da referência do laboratório. Leve o laudo ao médico para avaliar a causa, a evolução e a necessidade de acompanhamento.";
}

function CareTab({ data, onExport, onImport, onClear }: { data: SaudeData; onExport: () => void; onImport: () => void; onClear: () => void }) {
  const entries = [...data.history].sort((a,b)=>b.date.localeCompare(a.date));
  const names = [...new Set(entries.flatMap(e=>Object.keys(e.values)))];
  const rows = names.filter(n=>!/^FAN HEp-2 - /i.test(n)).flatMap(name=>{
    const marker=data.markers.find(m=>m.n===name);
    const available=entries.filter(e=>hasResult(e.values[name]));
    if(!available.length)return [];
    return [{name,marker,date:available[0].date,cur:classify(marker,name,available[0]),prev:available[1]?{date:available[1].date,...classify(marker,name,available[1])}:null}];
  });
  const topics = [
    {title:"Fígado e vias biliares",pattern:/gama|\bggt\b|\balt\b|\bast\b|\btgo\b|\btgp\b|transaminase|fosfatase alcalina|bilirrubina/,advice:"Pergunte se o conjunto das enzimas e bilirrubinas precisa de investigação ou repetição. Leve a lista de medicamentos e suplementos. Evite automedicação.",warning:"Procure atendimento se aparecerem pele ou olhos amarelados, dor abdominal intensa ou confusão."},
    {title:"Rins e equilíbrio mineral",pattern:/creatinina|ureia|egfr|filtracao|potassio|sodio|calcio|fosforo|magnesio|\bpth\b|paratormonio/,advice:"Revise a função renal e o equilíbrio mineral em conjunto. Pergunte quais metas são adequadas ao seu histórico. Não altere líquidos, dieta ou suplementos sem orientação."},
    {title:"Coração e metabolismo",pattern:/colesterol|\bldl\b|\bhdl\b|triglicer|homocisteina|glicose|glicemia|glicada|\ba1c\b/,advice:"Converse sobre risco cardiovascular individual, metas de colesterol e controle glicêmico. Pergunte se há necessidade de acompanhamento adicional."},
    {title:"Sangue e coagulação",pattern:/hemoglobina|hemacias|hematocrito|plaquetas|leucocitos|neutrofilos|linfocitos|fibrinogenio|ferritina|\bferro\b/,advice:"Leve o hemograma e os exames de coagulação para avaliação conjunta. Informe sangramentos, hematomas ou cansaço persistente. Não inicie ferro por conta própria.",warning:"Sangramento intenso ou desmaio requer atendimento urgente."},
    {title:"Hormônios e tireoide",pattern:/\btsh\b|\bt3\b|\bt4\b|estradiol|\bfsh\b|\blh\b|testosterona|cortisol|\bshbg\b|\bdht\b|prolactina|progesterona|\bacth\b|igf/,advice:"Informe horário da coleta, medicamentos hormonais e, quando aplicável, fase do ciclo. Pergunte quais referências se aplicam ao seu caso."},
    {title:"Vitaminas e outros marcadores",pattern:/vitamina|folato|zinco|selenio|chumbo|mercurio|\bck\b|\bcpk\b/,advice:"Revise alimentação, suplementos e possíveis exposições com o profissional. Não inicie ou aumente doses de suplementos com base apenas no resultado."}
  ];
  const norm=(n:string)=>n.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  const attention=rows.filter(r=>r.cur.tone!=="green");
  const assigned=new Set<string>();
  const cards=topics.map(topic=>({...topic,items:attention.filter(r=>{if(assigned.has(r.name)||!topic.pattern.test(norm(r.name)))return false;assigned.add(r.name);return true;})})).filter(t=>t.items.length);
  const others=attention.filter(r=>!assigned.has(r.name));
  const fan=entries.find(e=>Object.entries(e.values).some(([n,v])=>/^FAN HEp-2 - /i.test(n)&&hasResult(v)));
  const fanParts=Object.entries(fan?.values??{}).filter(([n,v])=>/^FAN HEp-2 - /i.test(n)&&hasResult(v));
  const fanNegative=fanParts.length===6&&fanParts.every(([,v])=>/^não reagente$/i.test(v.trim()));
  const renderItem=(r:typeof rows[number])=><li key={r.name} className="border-t py-2 text-sm"><div className="flex justify-between gap-2"><span>{r.name}</span><span className={`shrink-0 font-semibold ${toneText[r.cur.tone==="gray"?"orange":r.cur.tone]}`}>{r.cur.value}</span></div><p className="text-xs text-muted-foreground">{formatDate(r.date)} · {r.cur.tone==="gray"?"Referência a confirmar":r.cur.label}</p>{r.prev&&<p className="text-xs text-muted-foreground">Anterior: {r.prev.value} · {formatDate(r.prev.date)}</p>}</li>;
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border p-4">
        <h2 className="font-semibold">Acompanhamento de saúde</h2>
        <p className="mt-1 text-sm text-muted-foreground">Baseado no último resultado disponível de cada marcador, em todas as coletas.</p>
        <p className="mt-2 text-sm">{attention.length} marcadores para revisar · {rows.length} marcadores avaliados (FAN separado)</p>
        <p className="mt-2 text-xs text-muted-foreground">As cores indicam classificação laboratorial, não gravidade clínica. Este painel não substitui consulta.</p>
      </section>
      {cards.map(t=><section key={t.title} className="rounded-2xl border p-4 space-y-2"><h2 className="font-semibold">{t.title}</h2><ul>{t.items.map(renderItem)}</ul><p className="text-sm font-medium">O que conversar na consulta</p><p className="text-sm text-muted-foreground">{t.advice}</p>{t.warning&&<p className="text-xs text-muted-foreground">{t.warning}</p>}</section>)}
      {others.length>0&&<section className="rounded-2xl border p-4"><h2 className="font-semibold">Outros resultados para avaliação</h2><ul>{others.map(renderItem)}</ul><p className="text-sm text-muted-foreground">Confirme as referências e a necessidade de acompanhamento com seu médico.</p></section>}
      {fanParts.length>0&&<section className="rounded-2xl border p-4"><h2 className="font-semibold">Autoimunidade · FAN HEp-2</h2><p className={fanNegative?toneText.green:toneText.orange}>{fanNegative?"Componentes não reagentes":"Avaliar componentes com o médico"}</p><p className="text-sm text-muted-foreground">O FAN isolado não confirma nem exclui doenças autoimunes. A interpretação depende dos sintomas e demais exames.</p></section>}
      <section className="rounded-2xl border p-4"><h2 className="font-semibold">Prepare sua próxima consulta</h2><p className="mt-2 text-sm text-muted-foreground">Leve os laudos, a lista de medicamentos e suplementos, sintomas recentes e datas das coletas. Pergunte quais exames precisam ser repetidos e em qual prazo.</p></section>
      <details className="space-y-2">
        <summary className="text-sm font-semibold cursor-pointer">Conta e segurança</summary><Button variant="outline" className="w-full justify-start rounded-xl" onClick={async()=>{try{const r=await fetch("/api/logout",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});if(!r.ok)throw Error(); location.reload();}catch{alert("Não foi possível sair. Tente novamente.");}}}>Sair da conta</Button>
        <p className="flex gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-4 shrink-0 text-primary" /> Resultados guardados no servidor protegido. Exporte backups regularmente.</p>
        <Button variant="outline" className="w-full justify-start rounded-xl" onClick={onExport}><Download className="size-4" /> Exportar backup JSON</Button>
        <Button variant="outline" className="w-full justify-start rounded-xl" onClick={onImport}><Upload className="size-4" /> Importar backup JSON</Button>
        <Button variant="ghost" className="w-full justify-start rounded-xl text-destructive" onClick={onClear}><Trash2 className="size-4" /> Apagar todos os dados</Button>
      </details>
      <InstallHint />
    </div>
  );
}

