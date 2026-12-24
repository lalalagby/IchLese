import React,{useEffect,useMemo,useRef,useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {Content} from '../shared/content.js';
import type {Position} from '../shared/reader.js';
import {pdfRasterScale} from '../shared/pdf-geometry.js';
import {openManagedPdf,originalPdfLimitMessage} from './managed-pdf.js';

type Props={session:string;bookId:string;content:Content;initial:Position|null;onPosition:(p:Position)=>void;onPending:(completion:Promise<void>)=>void};

export default function IllustratedPdfReader({session,bookId,content,initial,onPosition,onPending}:Props) {
  const [pdf,setPdf]=useState<PDFDocumentProxy>(),[failure,setFailure]=useState(''),[attempt,setAttempt]=useState(0);
  const [zoom,setZoom]=useState(1),[painted,setPainted]=useState(false);
  const units=content.identity.units;
  const [request,setRequest]=useState(()=>({id:initial?.unitId??units[0].id}));
  const desired=useRef(request);
  const byId=useMemo(()=>new Map(units.map(unit=>[unit.id,unit])),[units]);
  const starts=useMemo(()=>{
    const pages=new Map<number,string>();
    for(const unit of units){const page=unit.source_map?.page;if(page&&!pages.has(page))pages.set(page,unit.id);}
    return pages;
  },[units]);
  const unit=byId.get(request.id)!,pageNumber=unit.source_map!.page,node=content.document.children[unit.node_index];
  const point='pdfPoint' in node?node.pdfPoint:undefined;
  const scroller=useRef<HTMLDivElement>(null),surface=useRef<HTMLDivElement>(null),marker=useRef<HTMLSpanElement>(null);
  const menu=useRef<HTMLDetailsElement>(null),complete=useRef<(()=>void)|null>(null);
  const savePosition=useRef(onPosition);savePosition.current=onPosition;
  function go(id:string|undefined) {
    if(!pdf||!id)return;
    const next={id};desired.current=next;
    complete.current?.();
    const pending=new Promise<void>(resolve=>{complete.current=resolve;});
    onPending(pending);setPainted(false);setRequest(next);
    if(menu.current?.open){menu.current.open=false;menu.current.querySelector('summary')?.focus();}
  }
  useEffect(()=>()=>{complete.current?.();complete.current=null;},[]);
  useEffect(()=>{
    setFailure('');setPdf(undefined);setPainted(false);
    return openManagedPdf(session,bookId,setPdf,limit=>setFailure(limit?originalPdfLimitMessage:'无法打开受管 PDF 原件。'));
  },[session,bookId,attempt]);
  useEffect(()=>{
    if(!pdf)return;
    let active=true,render:ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']>|undefined;
    setPainted(false);setFailure('');
    void(async()=>{
      try{
        const page=await pdf.getPage(pageNumber);if(!active)return;
        const view=page.getViewport({scale:zoom}),canvas=document.createElement('canvas'),ratio=pdfRasterScale(view.width,view.height,window.devicePixelRatio||1);
        canvas.width=Math.max(1,Math.floor(view.width*ratio));canvas.height=Math.max(1,Math.floor(view.height*ratio));
        canvas.style.width=view.width+'px';canvas.style.height=view.height+'px';canvas.setAttribute('aria-label','PDF 原版第 '+pageNumber+' 页');
        render=page.render({canvas,viewport:view,transform:ratio===1?undefined:[ratio,0,0,ratio,0,0]});
        await render.promise;if(!active||request!==desired.current||!scroller.current||!surface.current||!marker.current)return;
        surface.current.replaceChildren(canvas);
        marker.current.hidden=!point;
        const scroll=scroller.current;
        scroll.scrollTop=0;scroll.scrollLeft=0;
        if(point){
          const [x,y]=view.convertToViewportPoint(point[0],point[1]);
          const origin=surface.current.getBoundingClientRect(),box=scroll.getBoundingClientRect();
          marker.current.style.left=x+'px';marker.current.style.top=y+'px';
          scroll.scrollTop=origin.top-box.top+y-20;scroll.scrollLeft=origin.left-box.left+x-20;
        }
        setPainted(true);
        if(complete.current)savePosition.current({contentId:content.identity.content_id,unitId:request.id,offset:0});
      }catch{if(active&&request===desired.current)setFailure('PDF 页面渲染失败，请重试。');}
      finally{if(active&&request===desired.current){complete.current?.();complete.current=null;}}
    })();
    return()=>{active=false;render?.cancel();};
  },[pdf,request,zoom,point,pageNumber,content.identity.content_id]);
  return <><header className="reader-heading pdf-book-heading">
    <details ref={menu} className="reader-directory" onKeyDown={e=>{if(e.key==='Escape'&&menu.current){menu.current.open=false;menu.current.querySelector('summary')?.focus();}}}><summary aria-label="目录">目录</summary>
      <aside className="reader-outline" aria-label="章节目录"><h2>目录</h2>{content.outline.length?content.outline.map(entry=><button key={entry.unitId} className="outline-link" disabled={!pdf} aria-current={request.id===entry.unitId?'location':undefined} style={{paddingLeft:8+12*(entry.level-1)}} onClick={()=>go(entry.unitId)}>{entry.title}</button>):<p>本书没有内置目录，可按页码导航。</p>}</aside></details>
    <button disabled={!pdf||pageNumber===1} onClick={()=>go(starts.get(pageNumber-1))}>上一页</button>
    <label>页码<select value={pageNumber} disabled={!pdf} onChange={e=>go(starts.get(Number(e.target.value)))}>{Array.from(starts.keys(),n=><option key={n} value={n}>{n}</option>)}</select> / {content.pageCount}</label>
    <button disabled={!pdf||pageNumber===content.pageCount} onClick={()=>go(starts.get(pageNumber+1))}>下一页</button>
    <label>原版缩放<select value={zoom} disabled={!pdf} onChange={e=>setZoom(Number(e.target.value))}>{[.5,.75,1,1.25,1.5,2].map(n=><option key={n} value={n}>{Math.round(n*100)}%</option>)}</select></label></header>
    {failure&&<p role="alert" className="error">{failure}<button onClick={()=>{if(pdf)go(request.id);else setAttempt(n=>n+1);}}>重试读取</button></p>}
    <div ref={scroller} className="pdf-book-scroll" aria-busy={!painted&&!failure} tabIndex={0} aria-label="PDF 原版阅读" onKeyDown={e=>{if(e.key==='PageDown'||e.key==='PageUp'){e.preventDefault();go(starts.get(pageNumber+(e.key==='PageDown'?1:-1)));}}}>
      <div className="pdf-book-sheet"><div ref={surface}/><span ref={marker} className="pdf-destination" hidden aria-label="目录目标位置"/></div></div>
    <span className="pdf-book-page-status" role="status">{failure?'':painted?'原版第 '+pageNumber+' 页':'正在读取原版…'}</span></>;
}
