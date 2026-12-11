// Browser-only: called from event handlers, libraries loaded on demand.
export async function extractPdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const rows: {y:number; items:{x:number;w:number;s:string}[]}[]=[];
    for(const item of content.items){
      if(!("str" in item)||!item.str.trim())continue;
      const [,,,,x,y]=item.transform;
      let row=rows.find(r=>Math.abs(r.y-y)<=5);
      if(!row){row={y,items:[]};rows.push(row);}
      row.items.push({x,w:item.width,s:item.str.trim()});
    }
    const lines=rows.sort((a,b)=>b.y-a.y).map(row=>{
      let end=-Infinity;
      return row.items.sort((a,b)=>a.x-b.x).map(item=>{
        const gap=item.x-end;end=item.x+item.w;
        return (gap>15?"\t":" ")+item.s;
      }).join("").trim();
    });
    pages.push(lines.join("\n"));
  }
  return pages.join("\n");
}

export async function extractImageText(file: File, onProgress: (p: number) => void): Promise<string> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("por", 1, {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress(m.progress);
    },
  });
  try {
    const { data } = await worker.recognize(file);
    return data.text;
  } finally {
    await worker.terminate();
  }
}