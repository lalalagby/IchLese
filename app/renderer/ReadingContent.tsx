import {observeReaderImages} from './reader-images.js';
import {TableCellContent} from './TableCellContent.js';
import React,{forwardRef,memo,useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import type {Content,SourceMap} from '../shared/content.js';
import {unitIndexFor,type ReaderSettings} from '../shared/reader.js';

const groupSize=100;
type Span={first:number;end:number};
export type ReadingContentHandle={
  showOffset:(offset:number)=>number;
  showUnit:(id:string)=>Promise<HTMLElement|null>;
  setSelecting:(active:boolean)=>void;
};
type OpenSource=(source:SourceMap,opener:HTMLButtonElement)=>void;
type Props={onTableSource:OpenSource;content:Content;session:string;bookId:string;onImageError:(code:string)=>void;settings:ReaderSettings;width:number;height:number;initialUnit?:string;
  onLayout:(hasStart:boolean,hasEnd:boolean,shifted:boolean)=>void};

const UnitGroup=memo(function UnitGroup({content,observeImage,index,onTableSource}:{onTableSource:OpenSource;content:Content;observeImage:ReturnType<typeof observeReaderImages>;index:number}){
  return <>{content.identity.units.slice(index*groupSize,(index+1)*groupSize).map(unit=>{
    const attrs={'data-unit':unit.id,key:unit.id},node=content.document.children[unit.node_index];
    if(unit.text!==undefined) {
      if(unit.kind==='title')return <h1 {...attrs}>{unit.text}</h1>;
      if(unit.kind==='heading')return React.createElement('h'+Math.min(6,(node.type==='heading'?node.level??1:1)+1),attrs,unit.text);
      if(unit.kind==='list_item')return <p {...attrs} className="reader-list-item" data-marker={unit.ordered?`${(unit.item_index??0)+1}.`:'•'}>{unit.text}</p>;
      return <p {...attrs}>{unit.text}</p>;
    }
    if(unit.kind==='image')return <figure {...attrs}><img data-book-image={unit.ref} ref={observeImage} alt="书籍图片"/></figure>;
    return <div {...attrs} className="reader-table" tabIndex={0}><table data-pdf-table={unit.source_map ? true : undefined}><tbody>{unit.rows?.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}><div tabIndex={0}><TableCellContent cell={cell} observeImage={observeImage}/></div></td>)}</tr>)}</tbody></table>{unit.source_map&&<button className="pdf-table-source" onClick={e=>onTableSource(unit.source_map!,e.currentTarget)}>查看图表来源 · 第 {unit.source_map.page} 页</button>}</div>;
  })}</>;
});
export const ReadingContent=memo(forwardRef<ReadingContentHandle,Props>(function ReadingContent({content,session,bookId,onImageError,settings,width,height,initialUnit,onLayout,onTableSource},ref) {
  const article=useRef<HTMLElement>(null),notify=useRef(onLayout);notify.current=onLayout;
  const observeImage=useMemo(()=>observeReaderImages(session,bookId,onImageError),[session,bookId,onImageError]);
  const groupFor=(id:string|undefined)=>Math.floor(unitIndexFor(content,id)/groupSize);
  const count=Math.ceil(content.identity.units.length/groupSize),paginated=settings.mode==='paginated';
  const [span,setSpan]=useState<Span>(()=>{
    const center=Math.max(0,groupFor(initialUnit));
    return {first:Math.max(0,center-1),end:Math.min(count,center+2)};
  });
  const committed=useRef(span),selecting=useRef(false),bounds=useRef<number[]>([]);
  const widths=useRef(new Map<number,number>()),generation=useRef(0),lastInteraction=useRef(0);
  const preferences=JSON.stringify([settings,width,height]);
  function showNearby(offset:number) {
    if(!article.current||!paginated)return;
    const ends=bounds.current;
    const match=ends.findIndex(end=>end>offset),index=match<0?ends.length-1:match;
    for(const [i,element] of Array.from(article.current.children).entries()){
      const style=(element as HTMLElement).style,value=selecting.current||Math.abs(i-index)<=1?'visible':'hidden';
      if(style.contentVisibility!==value)style.contentVisibility=value;
    }
  }
  // A contiguous span keeps native Selection endpoints and every intervening text node in the DOM.
  function extend(first:number,end:number) {
    const old=committed.current,root=article.current;
    if(!root)return;
    const next={first:Math.max(0,Math.min(old.first,first)),end:Math.min(count,Math.max(old.end,end))};
    if(old.first===next.first&&old.end===next.end)return;
    const view=root.parentElement!,anchor=next.first<old.first?root.firstElementChild:null;
    const coordinate=()=>paginated?anchor!.getBoundingClientRect().left:anchor!.getBoundingClientRect().top;
    const before=anchor?coordinate():0;
    flushSync(()=>setSpan(next));
    if(anchor?.isConnected){
      const delta=coordinate()-before;
      if(paginated)view.scrollLeft+=delta;else view.scrollTop+=delta;
      notify.current(next.first===0,next.end===count,true);
    }
  }
  function measure(){
    const root=article.current;if(!root)return;
    if(paginated&&width>0){
      const groups=Array.from(root.children) as HTMLElement[];
      const missing=groups.filter(el=>!widths.current.has(Number(el.dataset.group)));
      for(const el of missing)el.style.contentVisibility='visible';
      const sizes=missing.map(el=>Math.max(1,Math.ceil((el.firstElementChild as HTMLElement).scrollWidth/width))*width);
      missing.forEach((el,i)=>{widths.current.set(Number(el.dataset.group),sizes[i]);el.style.width=sizes[i]+'px';});
      let end=0;bounds.current=groups.map(el=>{
        const size=widths.current.get(Number(el.dataset.group))!;
        if(el.style.width!==size+'px')el.style.width=size+'px';
        return end+=size;
      });
      showNearby(root.parentElement!.scrollLeft);
    }
    notify.current(committed.current.first===0,committed.current.end===count,false);
  }
  useLayoutEffect(()=>{widths.current.clear();},[preferences]);
  useLayoutEffect(()=>{committed.current=span;measure();},[span,preferences]);
  useEffect(()=>{
    const root=article.current;if(!root)return;
    let active=true;
    const resize=()=>{if(active){widths.current.clear();measure();}};
    if(document.fonts.status==='loading')void document.fonts.ready.then(resize);
    const imageLoad=(event:Event)=>{
      const node=event.target;
      if(!(node instanceof HTMLImageElement)||node.src.startsWith('data:image/svg+xml,'))return;
      const group=node.closest<HTMLElement>('[data-group]');
      if(group)widths.current.delete(Number(group.dataset.group));
      measure();
    };
    root.addEventListener('load',imageLoad,true);
    return()=>{active=false;root.removeEventListener('load',imageLoad,true);};
  },[preferences]);
  useEffect(()=>{
    if(span.first===0&&span.end===count)return;
    const view=article.current?.parentElement;
    if(!view)return;
    const wheel=(event:WheelEvent)=>{
      if(paginated||!event.deltaY)return;
      if(event.deltaY<0&&span.first>0&&view.scrollTop<view.clientHeight)extend(span.first-2,span.end);
      if(event.deltaY>0&&span.end<count&&view.scrollHeight-view.scrollTop<2*view.clientHeight)extend(span.first,span.end+2);
    };
    view.addEventListener('wheel',wheel,{passive:true});
    const insufficient=paginated?view.scrollWidth<=view.clientWidth:view.scrollHeight<=view.clientHeight;
    // Yield between commits so pointer, keyboard, and save events can run while the rest mounts.
    let timer:ReturnType<typeof setTimeout>,idle=0;
    const scheduledAt=performance.now();
    const schedule=()=>{
      // Let a turn or selection paint before laying out unrelated pages. Navigation at a span edge expands on demand.
      const delay=Math.max(0,100-(performance.now()-lastInteraction.current));
      timer=setTimeout(()=>{
        idle=requestIdleCallback(deadline=>{
          if(performance.now()-lastInteraction.current<100||(!deadline.didTimeout&&deadline.timeRemaining()<8&&performance.now()-scheduledAt<160)){schedule();return;}
          extend(span.first-1,span.end+1);
        },{timeout:160});
      },insufficient?0:Math.max(24,delay));
    };
    schedule();
    return()=>{clearTimeout(timer);cancelIdleCallback(idle);view.removeEventListener('wheel',wheel);};
  },[span,count,preferences]);
  useImperativeHandle(ref,()=>({
    showOffset(offset){
      lastInteraction.current=performance.now();
      const view=article.current?.parentElement;if(!view)return offset;
      const before=view.scrollLeft,range=committed.current;
      if(paginated&&(offset<0||offset>=view.scrollWidth))extend(range.first-(offset<0?1:0),range.end+(offset>=view.scrollWidth?1:0));
      const next=Math.max(0,Math.min(view.scrollWidth-view.clientWidth,offset+view.scrollLeft-before));
      showNearby(next);return next;
    },
    async showUnit(id){
      const root=article.current,group=groupFor(id),intent=++generation.current;
      if(!root||group<0)return null;
      if(group<committed.current.first||group>=committed.current.end){
        await Promise.resolve();
        if(!root.isConnected||intent!==generation.current)return null;
        const selection=window.getSelection();
        if(!selecting.current&&(!selection?.anchorNode||selection.isCollapsed||!root.contains(selection.anchorNode))){
          flushSync(()=>setSpan({first:Math.max(0,group-1),end:Math.min(count,group+2)}));
        }else{
          // Preserve a live selection, yielding before each intervening batch on a long jump.
          while(group<committed.current.first||group>=committed.current.end){
            if(!root.isConnected||intent!==generation.current)return null;
            const current=committed.current;
            extend(Math.max(group-1,current.first-2),Math.min(group+2,current.end+2));
            await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
          }
        }
      }
      const node=root.querySelector<HTMLElement>('[data-unit="'+CSS.escape(id)+'"]');
      if(paginated&&node){const i=group-committed.current.first;showNearby(i?bounds.current[i-1]:0);}
      return node;
    },
    setSelecting(active){
      if(active)lastInteraction.current=performance.now();
      const root=article.current;if(!root)return;
      const node=window.getSelection()?.focusNode?.parentElement?.closest<HTMLElement>('[data-unit]');
      const group=node&&root.contains(node)?groupFor(node.dataset.unit):undefined;
      if(active&&group!==undefined&&group>=0){const r=committed.current;if(group===r.first||group===r.end-1)extend(group-1,group+2);}
      if(selecting.current!==active){selecting.current=active;showNearby(root.parentElement!.scrollLeft);}
    }
  }));
  const groups=[];
  for(let i=span.first;i<span.end;i++){
    const children=<UnitGroup key={i} content={content} observeImage={observeImage} index={i} onTableSource={onTableSource}/>;
    groups.push(paginated?<div className="reader-page-group" data-group={i} key={i}><div className="reader-page-flow">{children}</div></div>:children);
  }
  return <article ref={article} className="reader-content" style={{fontSize:settings.fontSize,lineHeight:settings.lineHeight,fontFamily:settings.font==='bundled'?'"Noto Serif SC",serif':undefined,...{'--page-width':width+'px','--page-height':height+'px','--margin':{narrow:18,standard:34,wide:60}[settings.margin]+'px'}} as React.CSSProperties}>{(!paginated||width>0&&height>0)&&groups}</article>;
}));
