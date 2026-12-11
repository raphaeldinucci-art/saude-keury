import { classify } from "./classify";
import type { SaudeData, Tone } from "./types";

const W = 1684, H = 1190, M = 64;
const colors: Record<Tone,string> = { green:"#187a43", orange:"#a65a13", red:"#b42335", gray:"#64716b" };
const dateLabel = (d:string) => d.split("-").reverse().join("/");
const encoder = new TextEncoder();
const bytes = (s:string) => encoder.encode(s);

function pdfFromImages(images: Uint8Array[]): Blob {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let size=0;
  function add(b:Uint8Array){ chunks.push(b); size+=b.byteLength; }
  function obj(n:number,body:string,stream?:Uint8Array){
    offsets[n]=size; add(bytes(n+" 0 obj\n"+body));
    if(stream){add(bytes("\nstream\n"));add(stream);add(bytes("\nendstream"));}
    add(bytes("\nendobj\n"));
  }
  add(bytes("%PDF-1.4\n"));
  obj(1,"<< /Type /Catalog /Pages 2 0 R >>");
  obj(2,"<< /Type /Pages /Count "+images.length+" /Kids ["+images.map((_,i)=>(3+i*3)+" 0 R").join(" ")+"] >>");
  images.forEach((img,i)=>{
    const n=3+i*3;
    obj(n,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im0 "+(n+1)+" 0 R >> >> /Contents "+(n+2)+" 0 R >>");
    obj(n+1,"<< /Type /XObject /Subtype /Image /Width "+W+" /Height "+H+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+img.length+" >>",img);
    const draw=bytes("q 842 0 0 595 0 0 cm /Im0 Do Q");
    obj(n+2,"<< /Length "+draw.length+" >>",draw);
  });
  const xref=size;
  add(bytes("xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n"));
  return new Blob(chunks.map(x=>x.buffer.slice(x.byteOffset,x.byteOffset+x.byteLength) as ArrayBuffer),{type:"application/pdf"});
}

export function createExamReport(data:SaudeData, requestedDates:string[]): File {
  const dates=[...new Set(requestedDates)].filter(d=>data.history.some(h=>h.date===d)).sort().slice(-6);
  if(!dates.length)throw Error("Selecione ao menos um exame.");
  const entries=dates.map(d=>data.history.find(h=>h.date===d));
  const markers=new Map(data.markers.map(m=>[m.n,m]));
  const names=new Set(data.markers.map(m=>m.n));
  for(const e of entries) if(e) for(const n of Object.keys(e.values))names.add(n);
  const rows=[...names].map(name=>{
    const marker=markers.get(name);
    return {name,group:marker?.g||"Outros",reference:marker?.r||"Não informada",results:entries.map(e=>classify(marker,name,e))};
  }).filter(r=>r.results.some(v=>v.value!==undefined));
  if(!rows.length)throw Error("Os exames selecionados não têm resultados.");
  const groups=[...new Set(rows.map(r=>r.group))];
  const last=dates.length-1;
  const counts:Record<Tone,number>={green:0,orange:0,red:0,gray:0};
  for(const r of rows) if(r.results[last].value!==undefined) counts[r.results[last].tone]++;
  const canvas=document.createElement("canvas");canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext("2d");if(!ctx)throw Error("Não foi possível preparar o PDF.");
  const pages:Uint8Array[]=[];
  const total=W-M*2, nameW=dates.length>4?330:400, refW=dates.length>4?250:320, valueW=(total-nameW-refW)/dates.length;
  let y=0, page=0;
  const font=(size:number,bold=false)=>{ctx.font=(bold?"600 ":"400 ")+size+"px Arial, sans-serif";};
  function rect(x:number,y:number,w:number,h:number,fill:string){ctx.fillStyle=fill;ctx.fillRect(x,y,w,h);}
  function text(s:string,x:number,y:number,color="#20382c"){ctx.fillStyle=color;ctx.fillText(s,x,y);}
  function wrap(s:string,width:number):string[]{
    const words=s.replace(/\s+/g," ").trim().split(" ");const out:string[]=[];let line="";
    for(let word of words){
      if(line && ctx.measureText(line+" "+word).width>width){out.push(line);line="";}
      while(ctx.measureText(word).width>width && word.length>1){
        let n=1;while(n<word.length&&ctx.measureText(word.slice(0,n+1)).width<=width)n++;
        out.push(word.slice(0,n));word=word.slice(n);
      }
      line+=(line?" ":"")+word;
    }
    if(line||!out.length)out.push(line);
    return out;
  }
  function lines(list:string[],x:number,top:number,step:number,color:string){list.forEach((l,i)=>text(l,x,top+i*step,color));}
  function start(){
    page++;rect(0,0,W,H,"#ffffff");
    rect(M,46,12,66,"#198b50");
    font(36,true);text("Saúde em Dia",M+28,78,"#173c29");
    font(19);text("Relatório comparativo de exames",M+28,106,"#53675b");
    const person=data.profile.name.trim()||"Perfil pessoal";
    font(22,true);lines(wrap(person,total-600).slice(0,2),M,148,25,"#173c29");
    font(17);text(dates.length+" exame(s) • "+dateLabel(dates[0])+" a "+dateLabel(dates[last]),M,200,"#53675b");
    y=224;
    if(page===1){
      const stats:[string,number,Tone][]=[["Na referência",counts.green,"green"],["Alterados / acompanhar",counts.orange,"orange"],["Prioridades",counts.red,"red"],["Sem classificação",counts.gray,"gray"]];
      font(16,true);text("Resumo do último exame selecionado: "+dateLabel(dates[last]),M,y+17,"#53675b");y+=28;
      const bw=(total-36)/4;
      stats.forEach(([label,n,t],i)=>{const x=M+i*(bw+12);rect(x,y,bw,70,"#f1f6f2");font(29,true);text(String(n),x+14,y+32,colors[t]);font(16);text(label,x+14,y+56,colors[t]);});
      y+=88;
    }
    rect(M,y,total,42,"#e5f1e8");font(17,true);text("Marcador",M+12,y+27);text("Referência cadastrada",M+nameW+10,y+27);
    dates.forEach((d,i)=>text(dateLabel(d),M+nameW+refW+i*valueW+8,y+27));
    y+=42;
  }
  function finish(){
    rect(M,H-66,total,1,"#dce5df");font(15);text("— = não informado. Classificações conforme dados cadastrados; não substituem avaliação médica.",M,H-42,"#53675b");
    font(15,true);const label="Página "+page;text(label,W-M-ctx.measureText(label).width,H-42,"#53675b");
    const raw=atob(canvas.toDataURL("image/jpeg",0.94).split(",")[1]);pages.push(Uint8Array.from(raw,c=>c.charCodeAt(0)));
  }
  function groupHeader(g:string){rect(M,y,total,31,"#f0f5f1");font(17,true);text(g,M+10,y+21,"#245a39");y+=31;}
  start();
  for(const g of groups){
    let first=true;
    for(const r of rows.filter(r=>r.group===g)){
      font(20,true);const ns=wrap(r.name,nameW-24);
      font(16);const rs=wrap(r.reference,refW-20);
      const vs=r.results.map(v=>{font(20,true);const value=wrap(v.value??"—",valueW-16);font(15);const status=v.value===undefined?[]:wrap(v.label,valueW-16);return {value,status,tone:v.tone};});
      const h=Math.max(55,ns.length*24+20,rs.length*20+20,...vs.map(v=>v.value.length*24+v.status.length*19+20));
      if(y+h+(first?31:0)>H-88){finish();start();first=true;}
      if(first){groupHeader(g);first=false;}
      font(20,true);lines(ns,M+12,y+24,24,"#20382c");
      font(16);lines(rs,M+nameW+10,y+23,20,"#53675b");
      vs.forEach((v,i)=>{const x=M+nameW+refW+i*valueW+8;font(20,true);lines(v.value,x,y+24,24,colors[v.tone]);font(15);lines(v.status,x,y+24+v.value.length*24,19,colors[v.tone]);});
      rect(M,y+h-1,total,1,"#e0e7e2");y+=h;
    }
  }
  finish();
  return new File([pdfFromImages(pages)],"Saude-em-Dia-comparativo-"+dates[last]+".pdf",{type:"application/pdf"});
}

export async function shareExamReport(file:File){
  if(navigator.canShare?.({files:[file]})){
    try{await navigator.share({files:[file],title:"Resumo comparativo de exames"});return;}
    catch(e){if(e instanceof Error && e.name==="AbortError")return;}
  }
  const url=URL.createObjectURL(file);const a=document.createElement("a");a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
