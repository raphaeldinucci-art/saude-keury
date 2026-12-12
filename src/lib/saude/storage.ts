import { validateData } from "./schema";
import { emptyData, type SaudeData } from "./types";
let revision=0;
export async function loadData():Promise<SaudeData>{
 const r=await fetch("/api/history",{cache:"no-store"});
 if(r.status===401){location.reload();throw Error("Sessão expirada.");}
 if(!r.ok)throw Error("Servidor indisponível.");
 const j=await r.json();revision=j.revision;
 if(j.data===null)return emptyData();
 const valid=validateData(j.data);
 if(!valid.ok)throw Error("Dados armazenados inválidos; não sobrescreva. "+valid.errors.slice(0,2).join(" "));
 return valid.data;
}
export async function saveData(d:SaudeData){
 const r=await fetch("/api/history",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({revision,data:d})});
 if(r.status===409)throw Error("Histórico atualizado em outro aparelho. Exporte seu backup se necessário e recarregue antes de salvar.");
 if(r.status===401)throw Error("Sessão expirada. Reabra o aplicativo e entre novamente.");
 if(!r.ok)throw Error("Não foi possível confirmar o salvamento no servidor.");
 const j=await r.json(); revision=j.revision;
}