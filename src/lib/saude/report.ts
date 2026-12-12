import { classify } from "./classify";
import type { SaudeData, Tone } from "./types";

const color:Record<Tone,string>={green:"#15763f",orange:"#a65b14",red:"#b42335",gray:"#69746e"};
const dateLabel=(d:string)=>d.split("-").reverse().join("/");
function makePdf(images:Uint8Array[],w:number,h:number,pw:number,ph:number):Blob{
  const enc=new TextEncoder(),chunks:Uint8Array[]=[],offsets:number[]=[0];let size=0;
  const add=(b:Uint8Array)=>{chunks.push(b);size+=b.byteLength;};const str=(s:string)=>add(enc.encode(s));
  function obj(n:number,body:string,stream?:Uint8Array){offsets[n]=size;str(n+" 0 obj\n"+body);if(stream){str("\nstream\n");add(stream);str("\nendstream");}str("\nendobj\n");}
  str("%PDF-1.4\n");obj(1,"<< /Type /Catalog /Pages 2 0 R >>");obj(2,"<< /Type /Pages /Count "+images.length+" /Kids ["+images.map((_,i)=>(3+i*3)+" 0 R").join(" ")+"] >>");
  images.forEach((img,i)=>{const n=3+i*3;obj(n,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "+pw+" "+ph+"] /Resources << /XObject << /Im0 "+(n+1)+" 0 R >> >> /Contents "+(n+2)+" 0 R >>");obj(n+1,"<< /Type /XObject /Subtype /Image /Width "+w+" /Height "+h+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+img.length+" >>",img);const draw=enc.encode("q "+pw+" 0 0 "+ph+" 0 0 cm /Im0 Do Q");obj(n+2,"<< /Length "+draw.length+" >>",draw);});
  const xref=size;str("xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n");
  return new Blob(chunks.map(x=>x.buffer.slice(x.byteOffset,x.byteOffset+x.byteLength) as ArrayBuffer),{type:"application/pdf"});
}

export function createExamReport(data:SaudeData,requestedDates:string[]):File{
  const dates=[...new Set(requestedDates)].filter(d=>data.history.some(h=>h.date===d)).sort();
  if(dates.length>4)throw Error("Selecione no máximo quatro exames por PDF.");
  if(!dates.length)throw Error("Selecione ao menos um exame.");
  const entries=dates.map(d=>data.history.find(h=>h.date===d));const markers=new Map(data.markers.map(m=>[m.n,m]));const names=new Set(data.markers.map(m=>m.n));
  for(const e of entries)if(e)for(const n of Object.keys(e.values))names.add(n);
  const rows=[...names].map(name=>({name,group:markers.get(name)?.g||"Outros",values:entries.map(e=>classify(markers.get(name),name,e))})).filter(r=>r.values.some(v=>v.value!==undefined));
  if(!rows.some(r=>r.values.some(v=>v.value!==undefined)))throw Error("Os exames selecionados não têm resultados.");
  const ordered=[...new Set(rows.map(r=>r.group))].flatMap(g=>rows.filter(r=>r.group===g));
  const canvas=document.createElement("canvas");canvas.width=1;canvas.height=1;let ctx=canvas.getContext("2d")!;if(!ctx)throw Error("Não foi possível gerar o PDF.");
  const M=20,GAP=12,BOTTOM=23,HEAD=15,scale=3;
  const profile=data.profile;
  const demographics=[`Sexo: ${profile.sex||"Não informado"}`,`Idade: ${profile.age?profile.age+" anos":"Não informada"}`,`Altura: ${profile.height?profile.height+" cm":"Não informada"}`,`Peso: ${profile.weight?profile.weight+" kg":"Não informado"}`].join("  |  ");
  const clinical="Doenças ou comorbidades: "+(profile.clinicalHistory.trim()||"Não informadas");
  const font=(s:number,bold=false)=>{ctx.font=(bold?"600 ":"400 ")+s+"px Arial, sans-serif";};
  function wrap(s:string,w:number):string[]{
    const out:string[]=[];let part="";for(let word of s.trim().split(/\s+/)){
      if(part&&ctx.measureText(part+" "+word).width>w){out.push(part);part="";}
      while(word.length>1&&ctx.measureText(word).width>w){let n=1;while(n<word.length&&ctx.measureText(word.slice(0,n+1)).width<=w)n++;out.push(word.slice(0,n));word=word.slice(n);}
      part+=(part?" ":"")+word;
    }if(part||!out.length)out.push(part);return out;
  }
  font(9);const profileLines=[...wrap(demographics,545),...wrap(clinical,545)];
  const TOP=81+profileLines.length*11;
  function prepare(W:number,H:number,cols:number,size:number){
    const pw=(W-2*M-(cols-1)*GAP)/cols;
    const nw=Math.min(225,Math.max(175,pw*0.35));const vw=(pw-nw)/dates.length;
    if(nw<110)return null;
    const lh=size*1.18,gh=size+5,capacity=H-TOP-BOTTOM-HEAD;
    const items=ordered.map(r=>{font(size);const name=wrap(r.name,nw-8);font(size,true);const values=r.values.map(v=>wrap(v.value?.match(/^\s*[<>≤≥]?\s*-?\d+(?:[.,]\d+)*/)?.[0].trim() ?? v.value ?? "—",vw-5));return {...r,nameLines:name,valueLines:values,height:Math.max(name.length,...values.map(v=>v.length))*lh+3};});
    type Item=(typeof items)[number];
    function usedHeight(arr:Item[]){let h=0,g="";for(const r of arr){if(r.group!==g){h+=gh;g=r.group;}h+=r.height;}return h;}
    const panels:Item[][]=[];let panel:Item[]=[],used=0,g="";
    for(const r of items){let h=r.height+(g===r.group?0:gh);if(panel.length&&used+h>capacity){panels.push(panel);panel=[];used=0;g="";h=r.height+gh;}if(h>capacity)return null;panel.push(r);used+=h;g=r.group;}
    if(panel.length)panels.push(panel);
    if(panels.length===2){let best=Infinity,split=0;for(let k=1;k<items.length;k++){const a=usedHeight(items.slice(0,k)),b=usedHeight(items.slice(k));const score=Math.abs(a-b)+(items[k-1].group===items[k].group?80:0);if(a<=capacity&&b<=capacity&&score<best){best=score;split=k;}}if(split)panels.splice(0,2,items.slice(0,split),items.slice(split));}
    return {W,H,cols,size,pw,vw,nw,lh,gh,panels,pages:Math.ceil(panels.length/cols)};
  }
  // One full-width vertical table per portrait page, with exam dates in chronological columns.
  const layouts=[];for(const size of [11,10.5,10,9.5,9]){const p=prepare(595.28,841.89,1,size);if(p)layouts.push(p);}
  layouts.sort((a,b)=>a.pages-b.pages||b.size-a.size||a.W-b.W||a.cols-b.cols);const p=layouts[0];if(!p)throw Error("Há resultados longos demais para um relatório legível.");
  const {W,H,cols,size,pw,vw,nw,lh,gh,panels,pages}=p;const images:Uint8Array[]=[];
  function rect(x:number,y:number,w:number,h:number,c:string){ctx.fillStyle=c;ctx.fillRect(x,y,w,h);}
  function text(s:string,x:number,y:number,c="#20382b"){ctx.fillStyle=c;ctx.fillText(s,x,y);}
  function right(s:string,x:number,y:number,c="#20382b"){text(s,x-ctx.measureText(s).width,y,c);}
  function center(s:string,x:number,y:number,c="#20382b"){text(s,x-ctx.measureText(s).width/2,y,c);}
  for(let page=0;page<pages;page++){
    canvas.width=Math.ceil(W*scale);canvas.height=Math.ceil(H*scale);ctx=canvas.getContext("2d")!;ctx.scale(canvas.width/W,canvas.height/H);rect(0,0,W,H,"#fff");
    rect(M,15,4,27,"#19894c");font(16,true);text("Saúde em Dia • Relatório comparativo",M+10,27,"#18432c");font(9);text((data.profile.name.trim()||"Perfil pessoal")+"  |  "+dates.length+" exame(s)  |  "+dateLabel(dates[0])+" a "+dateLabel(dates.at(-1)!),M+10,41,"#53675b");
    font(9);profileLines.forEach((line,i)=>text(line,M,54+i*11,"#53675b"));
    const shift=8+profileLines.length*11;
    font(8.5,true);let lx=M;for(const [label,c] of [["Normal",color.green],["Alterado / acompanhar",color.orange],["Fora da referência",color.red],["Sem classificação",color.gray]]){rect(lx,53+shift,5,5,c);text(label,lx+8,58+shift,c);lx+=ctx.measureText(label).width+18;}
    font(8);text("— = não informado  •  Resultados conforme classificação cadastrada",M,68+shift,"#59685f");
    for(let col=0;col<cols;col++){
      const panel=panels[page*cols+col];if(!panel)continue;const x=M+col*(pw+GAP);let y=TOP,g="",rowIndex=0;
      rect(x,y,pw,HEAD,"#e8f2eb");font(8.5,true);text("Marcador",x+4,y+11,"#24563a");dates.forEach((d,i)=>center(dateLabel(d),x+nw+(i+0.5)*vw,y+11,"#24563a"));for(let i=0;i<dates.length;i++)rect(x+nw+i*vw,y,0.55,HEAD,"#b8cbbd");y+=HEAD;
      for(const r of panel){
        if(g!==r.group){g=r.group;rect(x,y,pw,gh,"#f0f5f1");font(size,true);text(g.toUpperCase(),x+4,y+size+1,"#24563a");y+=gh;}
        rect(x,y,pw,r.height,rowIndex++%2===0?"#ffffff":"#f3f6f4");rect(x+nw+(dates.length-1)*vw,y,vw,r.height,"#eaf5ed");font(size);r.nameLines.forEach((s,i)=>text(s,x+4,y+size+0.5+i*lh));font(size,true);r.valueLines.forEach((v,i)=>v.forEach((s,j)=>center(s,x+nw+(i+0.5)*vw,y+size+0.5+j*lh,color[r.values[i].tone])));for(let i=0;i<dates.length;i++)rect(x+nw+i*vw,y,0.45,r.height,"#cbd8cf");rect(x,y+r.height-0.55,pw,0.55,"#cbd8cf");y+=r.height;
      }
    }
    rect(M,H-20,W-2*M,0.5,"#dce5df");font(8);text("Resumo de resultados cadastrados. Não substitui avaliação médica.",M,H-9,"#69746e");right("Página "+(page+1)+" / "+pages,W-M,H-9,"#69746e");
    const raw=atob(canvas.toDataURL("image/jpeg",0.96).split(",")[1]);images.push(Uint8Array.from(raw,c=>c.charCodeAt(0)));
  }
  const w=canvas.width,h=canvas.height;canvas.width=1;canvas.height=1;
  return new File([makePdf(images,w,h,W,H)],"Saude-em-Dia-comparativo-"+dates.at(-1)+".pdf",{type:"application/pdf"});
}
export async function shareExamReport(file:File){
  if(navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file],title:"Comparação de exames"});return;}catch(e){if(e instanceof Error&&e.name==="AbortError")return;}}
  const url=URL.createObjectURL(file);const a=document.createElement("a");a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
