import {getDocument,GlobalWorkerOptions,type PDFDocumentProxy,type PDFDocumentLoadingTask} from 'pdfjs-dist';

GlobalWorkerOptions.workerSrc='ichlese://bundle/pdf/pdf.worker.min.mjs';

function loadManagedPdf(data:Uint8Array) {
  return getDocument({data,cMapUrl:'ichlese://bundle/pdf/cmaps/',standardFontDataUrl:'ichlese://bundle/pdf/standard_fonts/',wasmUrl:'ichlese://bundle/pdf/wasm/',useWasm:false,disableFontFace:true,stopAtErrors:true});
}

/** Both readers load one managed original and destroy its loading task on unmount. */
export function openManagedPdf(session:string,bookId:string,onOpen:(pdf:PDFDocumentProxy)=>void,
  onError:(limit:boolean)=>void,beforeOpen?:(bytes:Uint8Array)=>Promise<void>){
  let active=true,task:PDFDocumentLoadingTask|undefined;
  void (async()=>{
    try{
      const result=await window.ichlese.getOriginalPdf(session,bookId);
      if(!active)return;
      if(!result.ok){onError(result.code==='pdf-size-limit');return;}
      if(beforeOpen){await beforeOpen(result.value);if(!active)return;}
      task=loadManagedPdf(result.value);
      const document=await task.promise;
      if(active)onOpen(document);
    }catch{if(active)onError(false);}
  })();
  return ()=>{active=false;void task?.destroy();};
}
export const originalPdfLimitMessage='原版 PDF 超过 256 MiB，无法在应用内打开。';
