import React,{useEffect,useRef,useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {openManagedPdf,originalPdfLimitMessage} from './managed-pdf.js';
import type {SourceMap} from '../shared/content.js';
import {pdfRasterScale,sourcePdfPoint} from '../shared/pdf-geometry.js';

export default function OriginalPdf({session,bookId,source,onReturn}:{session:string;bookId:string;source:SourceMap;onReturn:()=>void}) {
  const [pdf,setPdf]=useState<PDFDocumentProxy>(),[zoom,setZoom]=useState(1),[error,setError]=useState(''),[rendered,setRendered]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null),dialog=useRef<HTMLDialogElement>(null),region=useRef<HTMLDivElement>(null);
  const media=useRef({x:0,y:0,width:0,height:0});
  const [geometry,setGeometry]=useState({width:0,height:0,left:0,top:0,boxWidth:0,boxHeight:0});
  const [outsideCrop,setOutsideCrop]=useState(false);
  useEffect(()=>{
    dialog.current?.showModal();
    return openManagedPdf(session,bookId,setPdf,limit=>setError(limit?originalPdfLimitMessage:'无法打开受管 PDF 原版，请检查资料库资源。'),async bytes=>{
      const {PDFDocument}=await import('pdf-lib');
      const document=await PDFDocument.load(bytes,{updateMetadata:false});
      media.current=document.getPage(source.page-1).getMediaBox();
    });
  },[session,bookId]);
  useEffect(()=>{
    if(!pdf||!canvas.current)return;let active=true,render:ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']>|undefined;setRendered(false);
    void(async()=>{
      try {
        const page=await pdf.getPage(source.page);if(!active)return;
        const view=page.getViewport({scale:zoom}),target=canvas.current!,ratio=pdfRasterScale(view.width,view.height,window.devicePixelRatio||1);
        const [x0,y0,x1,y1]=source.bbox,points=[[x0,y0],[x1,y0],[x0,y1],[x1,y1]].map(([x,y])=>{
          const point=sourcePdfPoint(x,y,media.current,page.rotate);return view.convertToViewportPoint(point[0],point[1]);
        });
        const left=Math.min(...points.map(p=>p[0])),top=Math.min(...points.map(p=>p[1])),right=Math.max(...points.map(p=>p[0])),bottom=Math.max(...points.map(p=>p[1]));
        setGeometry({width:view.width,height:view.height,left,top,boxWidth:right-left,boxHeight:bottom-top});
        setOutsideCrop(left<0||top<0||right>view.width||bottom>view.height);
        // A reused canvas may still have the previous page's tall backing store.
        target.height=0;
        target.width=Math.max(1,Math.floor(view.width*ratio));target.height=Math.max(1,Math.floor(view.height*ratio));target.style.width=view.width+'px';target.style.height=view.height+'px';
        render=page.render({canvas:target,viewport:view,transform:ratio===1?undefined:[ratio,0,0,ratio,0,0]});await render.promise;
        if(active){setRendered(true);region.current?.scrollIntoView({block:'center',inline:'center'});}
      }catch(e){if(active&&(e as Error).name!=='RenderingCancelledException')setError('PDF 页面渲染失败，请返回后重试。');}
    })();return()=>{active=false;render?.cancel();};
  },[pdf,source.page,zoom]);
  return <dialog ref={dialog} className="original-pdf" aria-label="PDF 原版" onCancel={e=>{e.preventDefault();onReturn();}}>
    <header><h2>PDF 原版 · 来源第 {source.page} 页</h2><label>原版缩放<select value={zoom} onChange={e=>setZoom(Number(e.target.value))}>{[.5,.75,1,1.25,1.5,2].map(n=><option key={n} value={n}>{n*100}%</option>)}</select></label><button onClick={onReturn}>返回阅读</button></header>
    {error?<p role="alert" className="error">{error}</p>:<><p role="status">{rendered?(outsideCrop?'原版已显示；来源区域部分或全部位于原文件裁剪范围外。':'原版已显示，蓝框为来源区域'):'正在读取原版…'}</p><div className="pdf-scroll"><div className="pdf-page" style={{width:geometry.width,height:geometry.height,overflow:'hidden'}}><canvas ref={canvas} aria-label={`PDF 原版第 ${source.page} 页`}/><div ref={region} className="pdf-source" aria-label="来源区域" style={{left:geometry.left,top:geometry.top,width:geometry.boxWidth,height:geometry.boxHeight}}/></div></div></>}
  </dialog>;
}
