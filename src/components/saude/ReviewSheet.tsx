import { useEffect, useState } from "react";
import { AlertCircle, Loader2, Plus, Trash2 } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { findDates, parseText, type ParsedRow } from "@/lib/saude/parse";
import type { SaudeData } from "@/lib/saude/types";
import { extractImageText, extractPdfText } from "./extract";
import { formatDate } from "./ui";

export type ReviewSource = { kind: "pdf" | "photo"; file: File } | { kind: "manual" };

interface Props {
  source: ReviewSource | null;
  data: SaudeData;
  onClose: () => void;
  onSave: (date: string, values: Record<string, string>) => Promise<void>;
}

export function ReviewSheet({ source, data, onClose, onSave }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [date, setDate] = useState("");
  const [dates, setDates] = useState<string[]>([]);
  const [confirming, setConfirming] = useState<string[] | null>(null);

  useEffect(() => {
    setText("");
    setRows([]);
    setDate("");
    setDates([]);
    setError(null);
    setConfirming(null);
    if (!source) return;
    if (source.kind === "manual") {
      setRows(data.markers.map((m) => ({ name: m.n, value: "", known: true, include: true })));
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        setBusy(source.kind === "pdf" ? "Lendo o PDF no aparelho…" : "Lendo a foto no aparelho…");
        const t =
          source.kind === "pdf"
            ? await extractPdfText(source.file)
            : await extractImageText(source.file, (p) => setBusy(`Lendo a foto… ${Math.round(p * 100)}%`));
        if (cancelled) return;
        setText(t);
        if (!t.trim()) setError("Nenhum texto encontrado. Se o PDF for uma imagem escaneada, use a opção Foto ou digite os valores.");
        analyze(t);
      } catch (e) {
        if (cancelled) return;
        console.error(e);
        setError(
          source.kind === "pdf"
            ? "Não foi possível ler este PDF. Cole o texto ou digite os valores abaixo."
            : "A leitura de fotos não está disponível agora (precisa de internet na primeira vez). Digite ou cole os valores abaixo.",
        );
        setRows(data.markers.map((m) => ({ name: m.n, value: "", known: true, include: true })));
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  function analyze(t: string) {
    const parsed = parseText(t, data.markers);
    setRows(parsed);
    setDates(findDates(t));
  }

  const update = (i: number, patch: Partial<ParsedRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const chosen = rows.filter((r) => r.include && r.name.trim() && r.value.trim());

  async function trySave() {
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError("Informe a data do exame.");
    if (!chosen.length) return setError("Marque ao menos um valor preenchido para salvar.");
    const existing = data.history.find((h) => h.date === date);
    const overwrites = existing
      ? chosen.filter((r) => existing.values[r.name.trim()] !== undefined && existing.values[r.name.trim()] !== r.value.trim())
          .map((r) => `${r.name.trim()}: ${existing.values[r.name.trim()]} → ${r.value.trim()}`)
      : [];
    if (overwrites.length && !confirming) return setConfirming(overwrites);
    try { await onSave(date, Object.fromEntries(chosen.map((r) => [r.name.trim(), r.value.trim()]))); } catch (e) { setError(e instanceof Error ? e.message : "Falha ao salvar."); }
  }

  return (
    <Sheet open={!!source} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="bottom" className="max-h-[92dvh] overflow-y-auto rounded-t-3xl pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
        <SheetHeader className="text-left">
          <SheetTitle>Revisar exame</SheetTitle>
          <SheetDescription>Confira cada valor antes de salvar. Apenas resultados revisados são enviados ao servidor.</SheetDescription>
        </SheetHeader>

        {busy && (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> {busy}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 flex gap-2 rounded-xl bg-tone-red-soft p-3 text-sm text-tone-red">
            <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
          </p>
        )}

        <div className="mt-4 space-y-2">
          <label htmlFor="exam-text" className="text-sm font-medium">Texto do laudo (pode colar aqui)</label>
          <Textarea id="exam-text" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Cole o texto do laudo…" />
          <Button variant="secondary" size="sm" disabled={!text.trim()} onClick={() => analyze(text)}>
            Ler valores do texto
          </Button>
        </div>

        <div className="mt-5 space-y-2">
          <label htmlFor="exam-date" className="text-sm font-medium">Data do exame</label>
          <Input id="exam-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          {dates.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Datas encontradas no texto:
              {dates.map((d) => (
                <button key={d} onClick={() => setDate(d)} className="rounded-full bg-secondary px-2.5 py-1 font-medium text-secondary-foreground">
                  {formatDate(d)}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-5">
          <p className="text-sm font-medium">Valores</p>
          {rows.length === 0 && !busy && (
            <p className="mt-2 text-sm text-muted-foreground">Nenhum valor ainda. Leia o texto ou adicione manualmente.</p>
          )}
          <ul className="mt-2 space-y-2">
            {rows.map((r, i) => (
              <li key={i} className="grid grid-cols-[auto_minmax(0,1fr)_6.5rem_auto] items-center gap-2">
                <input type="checkbox" aria-label={`Incluir ${r.name || "valor"}`} checked={r.include} onChange={(e) => update(i, { include: e.target.checked })} className="size-5 accent-primary" />
                <Input aria-label="Nome do marcador" value={r.name} onChange={(e) => update(i, { name: e.target.value })} placeholder="Marcador" />
                <Input aria-label={`Valor de ${r.name || "marcador"}`} value={r.value} onChange={(e) => update(i, { value: e.target.value, include: true })} placeholder="Valor" inputMode="decimal" />
                <Button variant="ghost" size="icon" aria-label="Remover linha" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                  <Trash2 className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => setRows((rs) => [...rs, { name: "", value: "", known: false, include: true }])}>
            <Plus className="size-4" /> Adicionar marcador
          </Button>
        </div>

        {confirming && (
          <div role="alert" className="mt-5 rounded-xl bg-tone-orange-soft p-3 text-sm">
            <p className="font-medium text-tone-orange">Já existe exame em {formatDate(date)}. Estes valores serão substituídos:</p>
            <ul className="mt-1 list-disc pl-5 text-foreground">
              {confirming.map((c) => <li key={c}>{c}</li>)}
            </ul>
          </div>
        )}

        <div className="mt-6 flex gap-2">
          <Button variant="outline" className="flex-1" onClick={onClose}>Cancelar</Button>
          <Button className="flex-1" disabled={!!busy} onClick={trySave}>
            {confirming ? "Confirmar e salvar" : `Salvar ${chosen.length} valor${chosen.length === 1 ? "" : "es"}`}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}