import { classify } from "./classify";
import type { SaudeData, Tone } from "./types";

const tone: Record<Tone,string> = { green:"#138346", orange:"#c57120", red:"#b42335", gray:"#68766e" };
const dateLabel=(d:string)=>d.split("-").reverse().join("/");
const normalize=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();

// Package the rendered comparison cards into a single standard A4 PDF.
function makePdf(images:Uint8Array[],pixelW:number,pixelH:number):Blob{
  const enc=new TextEncoder(),chunks:Uint8Array[]=[],offsets:number[]=[0];let size=0;
  function add(b:Uint8Array){chunks.push(b);size+=b.byteLength;}
  function str(s:string){add(enc.encode(s));}
  function obj(n:number,body:string,stream?:Uint8Array){
    offsets[n]=size;str(n+" 0 obj\n"+body);
    if(stream){str("\nstream\n");add(stream);str("\nendstream");}
    str("\nendobj\n");
  }
  str("%PDF-1.4\n");
  obj(1,"<< /Type /Catalog /Pages 2 0 R >>");
  obj(2,"<< /Type /Pages /Count "+images.length+" /Kids ["+images.map((_,i)=>(3+i*3)+" 0 R").join(" ")+"] >>");
  images.forEach((img,i)=>{
    const n=3+i*3;
    obj(n,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 "+(n+1)+" 0 R >> >> /Contents "+(n+2)+" 0 R >>");
    obj(n+1,"<< /Type /XObject /Subtype /Image /Width "+pixelW+" /Height "+pixelH+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+img.length+" >>",img);
    const draw=enc.encode("q 595.28 0 0 841.89 0 0 cm /Im0 Do Q");
    obj(n+2,"<< /Length "+draw.length+" >>",draw);
  });
  const xref=size;
  str("xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n");
  return new Blob(chunks.map(x=>x.buffer.slice(x.byteOffset,x.byteOffset+x.byteLength) as ArrayBuffer),{type:"application/pdf"});
}

export function createExamReport(data:SaudeData,requestedDates:string[]): File {
  const dates=[...new Set(requestedDates)].filter(d=>data.history.some(h=>h.date===d)).sort().slice(-6);
  if(!dates.length)throw Error("Selecione ao menos um exame.");
  const entries=dates.map(d=>data.history.find(h=>h.date===d));
  const markers=new Map(data.markers.map(m=>[m.n,m]));
  const names=new Set(data.markers.map(m=>m.n));
  for(const e of entries)if(e)for(const n of Object.keys(e.values))names.add(n);
  const rows=[...names].map(name=>{
    const marker=markers.get(name);
    const results=entries.map(e=>classify(marker,name,e));
    return {name,group:marker?.g||"Outros",results,cur:results[results.length-1]};
  });
  if(!rows.some(r=>r.results.some(v=>v.value!==undefined)))throw Error("Os exames selecionados não têm resultados.");
  const groups=[...new Set(rows.map(r=>r.group))];
  const W=Math.max(640,dates.length*132+76), M=26, inner=W-2*M, gap=8;
  const tileW=Math.min(130,Math.floor((inner-24-(dates.length-1)*gap)/dates.length));
  // A4 portrait, with crisp 2x rendering and rows kept together.
  const maxH=Math.round(W*841.89/595.28), scale=2;
  const canvas=document.createElement("canvas");canvas.width=W;canvas.height=1;
  const measure=canvas.getContext("2d");if(!measure)throw Error("Não foi possível gerar o PDF.");
  let ctx:CanvasRenderingContext2D=measure;
  function font(size:number,bold=false){ctx.font=(bold?"600 ":"400 ")+size+"px -apple-system, BlinkMacSystemFont, Arial, sans-serif";}
  function wrap(s:string,width:number):string[]{
    const out:string[]=[];let line="";
    for(let word of s.replace(/\s+/g," ").trim().split(" ")){
      if(line&&ctx.measureText(line+" "+word).width>width){out.push(line);line="";}
      while(ctx.measureText(word).width>width&&word.length>1){
        let n=1;while(n<word.length&&ctx.measureText(word.slice(0,n+1)).width<=width)n++;
        out.push(word.slice(0,n));word=word.slice(n);
      }
      line+=(line?" ":"")+word;
    }
    if(line||!out.length)out.push(line);
    return out;
  }
  function text(s:string,x:number,y:number,color="#182d22"){ctx.fillStyle=color;ctx.fillText(s,x,y);}
  function round(x:number,y:number,w:number,h:number,r:number,fill:string,border?:string){
    const radius=Math.min(r,w/2,h/2);
    ctx.beginPath();ctx.moveTo(x+radius,y);ctx.arcTo(x+w,y,x+w,y+h,radius);ctx.arcTo(x+w,y+h,x,y+h,radius);ctx.arcTo(x,y+h,x,y,radius);ctx.arcTo(x,y,x+w,y,radius);ctx.closePath();
    ctx.fillStyle=fill;ctx.fill();if(border){ctx.strokeStyle=border;ctx.lineWidth=1.2;ctx.stroke();}
  }
  function line(x1:number,y1:number,x2:number,y2:number,color:string){ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.strokeStyle=color;ctx.lineWidth=1;ctx.stroke();}
  const heart="M19.5 12.572 12 20l-7.5-7.428C2.833 10.741 2 9.148 2 7.5 2 4.462 4.462 2 7.5 2c1.74 0 3.41.81 4.5 2.09C13.09 2.81 14.76 2 16.5 2 19.538 2 22 4.462 22 7.5c0 1.648-.833 3.241-2.5 5.072Z M3.5 12H8l2-4 4 8 2-4h4.5";
  const iconPaths:Record<string,string>={
    drop:"M12 2C9 7 5 11 5 15a7 7 0 0 0 14 0c0-4-4-8-7-13Z",
    heart,
    pill:"M8 3a6 6 0 0 1 6 6v6a6 6 0 0 1-12 0V9a6 6 0 0 1 6-6Z M2 12h12",
    zap:"M13 2 4 14h7l-1 8 10-12h-7l1-8Z",
    flask:"M9 3h6 M10 3v7L4 19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2l-6-9V3 M7 15h10",
    activity:"M2 12h5l3-8 4 16 3-8h5",
    tube:"M7 3h10 M9 3v14a3 3 0 0 0 6 0V3 M9 13h6",
  };
  function icon(path:string,x:number,y:number,size:number,color:string){
    ctx.save();ctx.translate(x,y);ctx.scale(size/24,size/24);ctx.strokeStyle=color;ctx.lineWidth=1.75;ctx.lineJoin="round";ctx.lineCap="round";ctx.stroke(new Path2D(path));ctx.restore();
  }
  function groupIcon(group:string,name:string){
    const k=normalize(group+" "+name);
    return /hemo|sangue|hemat|plaq|leuc/.test(k)?"drop":/lipid|colest|cardio|triglic|hdl|ldl/.test(k)?"heart":/vitamin|b12|ferrit|ferro/.test(k)?"pill":/tireo|tsh|t4|hormon/.test(k)?"zap":/urina|renal|creat|ureia|rins/.test(k)?"tube":/glic|insul|hba1c|metab/.test(k)?"activity":"flask";
  }
  const prepared=groups.flatMap(group=>rows.filter(r=>r.group===group).map(r=>{
    font(24,true);const nameLines=wrap(r.name,inner-75);
    const headerH=Math.max(48,nameLines.length*28+24);
    const values=r.results.map(v=>{font(22,true);return wrap(v.value??"—",tileW-14);});
    const tileH=Math.max(50,25+Math.max(...values.map(v=>v.length))*25);
    return {...r,nameLines,headerH,values,tileH,h:headerH+tileH+14};
  }));
  type Item=(typeof prepared)[number];
  const batches:{items:Item[];height:number}[]=[];
  const headerH=144, footerH=56;
  let batch:Item[]=[],used=headerH,prev="";
  for(const item of prepared){
    let extra=item.group===prev?0:36;
    if(batch.length&&used+extra+item.h+footerH>maxH){batches.push({items:batch,height:used+footerH});batch=[];used=headerH;prev="";extra=36;}
    if(item.h+headerH+36+footerH>maxH)throw Error("Um resultado está longo demais para gerar um PDF legível.");
    batch.push(item);used+=extra+item.h;prev=item.group;
  }
  if(batch.length)batches.push({items:batch,height:used+footerH});
  const images:Uint8Array[]=[];
  batches.forEach(({items},page)=>{
    const height=maxH;
    canvas.width=W*scale;canvas.height=height*scale;ctx=canvas.getContext("2d")!;ctx.scale(scale,scale);
    ctx.fillStyle="#fff";ctx.fillRect(0,0,W,height);
    round(M,22,56,56,28,"#19894c");icon(heart,M+12,34,32,"#fff");
    font(30,true);text("Saúde em Dia",M+70,46);
    font(18);text(data.profile.name.trim()||"Perfil pessoal",M+70,70,"#68766e");
    font(20,true);text("Comparação de exames",M,105);
    font(17);text(dates.length+" exame"+(dates.length===1?"":"s")+" • "+dateLabel(dates[0])+" a "+dateLabel(dates[dates.length-1]),M,128,"#68766e");
    let y=headerH,group="";
    for(const r of items){
      if(group!==r.group){
        group=r.group;font(18,true);text(group.toUpperCase(),M,y+24,"#68766e");y+=36;
      }
      round(M,y,inner,r.h-4,15,"#fff","#dfe5e1");
      round(M+12,y+9,42,42,15,"#e1f5e6");icon(iconPaths[groupIcon(r.group,r.name)],M+21,y+18,24,"#19894c");
      font(24,true);r.nameLines.forEach((v,i)=>text(v,M+64,y+24+i*28));
      font(17);text(r.cur.label,M+64,y+24+r.nameLines.length*28-5,tone[r.cur.tone]);
      r.results.forEach((v,i)=>{
        const x=M+12+i*(tileW+gap),top=y+r.headerH+2,latest=i===r.results.length-1;
        round(x,top,tileW,r.tileH,9,latest?"#eff9f2":"#fff",latest?"#b1dac0":"#dfe5e1");
        font(16);text(dateLabel(dates[i]),x+7,top+17,"#68766e");
        font(22,true);r.values[i].forEach((val,j)=>text(val,x+7,top+42+j*25,tone[v.tone]));
      });
      y+=r.h;
    }
    line(M,height-45,W-M,height-45,"#dfe5e1");font(15);text("— = não informado. Não substitui avaliação médica.",M,height-24,"#68766e");
    if(batches.length>1){font(14,true);const label=(page+1)+"/"+batches.length;text(label,W-M-ctx.measureText(label).width,height-24,"#68766e");}
    const encoded=canvas.toDataURL("image/jpeg",0.96).split(",")[1];if(!encoded)throw Error("Não foi possível gerar a página do PDF.");
    const raw=atob(encoded);images.push(Uint8Array.from(raw,v=>v.charCodeAt(0)));
  });
  canvas.width=1;canvas.height=1;
  return new File([makePdf(images,W*scale,maxH*scale)],"Saude-em-Dia-comparativo-"+dates[dates.length-1]+".pdf",{type:"application/pdf"});
}

export async function shareExamReport(file:File){
  if(navigator.canShare?.({files:[file]})){
    try{await navigator.share({files:[file],title:"Comparação de exames"});return;}
    catch(e){if(e instanceof Error&&e.name==="AbortError")return;}
  }
  const url=URL.createObjectURL(file);const a=document.createElement("a");a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
