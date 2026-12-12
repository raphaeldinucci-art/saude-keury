export type Tone = "green" | "orange" | "red" | "gray";
export type Status = "ok" | "high" | "low" | "conditional" | "watch" | "missing" | "neutral";
export interface Marker {
  g: string;
  n: string;
  r: string;
  guidance?: string;
}
export interface HistoryEntry {
  date: string;
  values: Record<string, string>;
  bySex?: Record<string,{Feminino:string;Masculino:string}>;
  references?: Record<string, string>;
  status: Record<string, Status>;
  tone: Record<string, Tone>;
}
export interface CareEvent { id:string; kind:"consulta"|"exame"|"medicacao"; title:string; professional:string; date:string; time:string; notes:string; dose:string; frequency:string; endDate:string; done:boolean }
export interface SaudeData {
  agenda?: CareEvent[];
  schema: "saude-local-v1";
  profile: { name: string; clinicalHistory: string; sex?: string; height?: string; weight?: string; age?: string; compareFree?:string; compareIron?:string; compareLDL?:string; compareNonHDL?:string };
  markers: Marker[];
  history: HistoryEntry[];
}
export const emptyData = (): SaudeData => ({
  schema: "saude-local-v1",
  profile: { name: "", clinicalHistory: "" },
  markers: [],
  history: [],
});
