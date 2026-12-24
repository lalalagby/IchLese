import React,{useLayoutEffect,useMemo,useRef,useState,useEffect} from 'react';
import {oversizedBookImageMessage} from '../shared/content.js';
import type {ContentNode,Preview} from '../shared/content.js';
import {TableCellContent} from './TableCellContent.js';

const groupSize=48;

export function visibleImageRefs(preview:Preview|undefined,groups:number[]) {
  const refs=new Set<string>();
  for(const group of groups){
    const nodes=preview?.content.document.children.slice(group*groupSize,(group+1)*groupSize)??[];
    for(const node of nodes){
      if(node.type==='image'&&node.ref)refs.add(node.ref);
      if(node.type==='table')for(const row of node.rows??[])for(const cell of row){
        if(Array.isArray(cell))for(const part of cell)if(typeof part!=='string')refs.add(part.ref);
      }
    }
  }
  return [...refs];
}

/** The desktop bridge accepts one operation at a time, including during a rapid scroll or cancel. */
export function usePreviewImages(session:string,preview:Preview|undefined,groups:number[],busy:boolean) {
  const token=preview?.token,refs=useMemo(()=>visibleImageRefs(preview,groups),[preview,groups]);
  const cache=useMemo(()=>new Map<string,string|null>(),[session,token]);
  useLayoutEffect(()=>()=>cache.clear(),[cache]);
  const work=useRef(Promise.resolve());
  const [attempt,setAttempt]=useState(0);
  const [result,setResult]=useState<{token?:string;refs:string[];error:string}>({refs:[],error:''});
  useEffect(()=>{
    let active=true;
    async function load(){
      if(!active||busy||!token)return;
      const wanted=new Set(refs);
      for(const key of cache.keys())if(!wanted.has(key))cache.delete(key);
      let error='';
      try{
        for(const ref of refs){
          if(cache.has(ref))continue;
          const reply=await window.ichlese.image(session,token,ref,true);
          if(!active)return;
          if(!reply.ok){
            if(reply.code==='book-image-size-limit'){cache.set(ref,null);continue;}
            throw Error();
          }
          cache.set(ref,reply.value);
        }
      }catch{error='预览图片读取失败，请重试。';}
      if(active)setResult({token,refs,error});
    }
    work.current=work.current.then(load);
    return()=>{active=false;};
  },[session,token,refs,cache,busy,attempt]);
  const images=Object.fromEntries(cache);
  return {images,ready:refs.every(ref=>Object.hasOwn(images,ref)),error:result.token===token&&result.refs===refs?result.error:'',
    retry:()=>setAttempt(n=>n+1),settled:()=>work.current};
}

function PreviewNode({node,images}:{node:ContentNode;images:Record<string,string|null>}) {
  return <section>
    {node.type==='title' ? <h2>{node.text}</h2> : node.type==='heading' ? <h3>{node.text}</h3> : node.type==='paragraph' ? <p>{node.text}</p> : node.type==='list' ? (node.ordered ? <ol>{node.items?.map((text,i)=><li key={i}>{text}</li>)}</ol> : <ul>{node.items?.map((text,i)=><li key={i}>{text}</li>)}</ul>) : node.type==='table' ? <div className="table-scroll"><table data-pdf-table={node.source_map ? true : undefined}><tbody>{node.rows?.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}><TableCellContent cell={cell} images={images}/></td>)}</tr>)}</tbody></table></div> : node.type==='image' && node.ref && images[node.ref] ? <img src={images[node.ref]??undefined} alt="文档图片"/> : <p role="status">{node.type==='image'&&images[node.ref]===null?oversizedBookImageMessage:'正在读取图片…'}</p>}
    {node.source_map&&<small className="source-page">来源页 {node.source_map.page}</small>}
  </section>;
}

export function ContentPreview({preview,groups,setGroups,images}:{preview:Preview;groups:number[];
  setGroups:React.Dispatch<React.SetStateAction<number[]>>;images:Record<string,string|null>}) {
  const {content}=preview,nodes=content.document.children,count=Math.ceil(nodes.length/groupSize);
  const frame=useRef<HTMLElement>(null),heights=useRef(new Map<number,number>());
  useLayoutEffect(()=>{
    const root=frame.current;
    if(!root||count<=1||content.layout==='original-pdf')return;
    const observer=new IntersectionObserver(entries=>{
      const changes=entries.map(entry=>{
        const el=entry.target as HTMLElement,index=Number(el.dataset.group);
        if(el.childElementCount)heights.current.set(index,el.getBoundingClientRect().height);
        const selection=window.getSelection();
        return {index,keep:entry.isIntersecting||!!(selection&&!selection.isCollapsed&&selection.containsNode(el,true))};
      });
      setGroups(previous=>{
        const next=new Set(previous);
        for(const {index,keep} of changes){if(keep)next.add(index);else next.delete(index);}
        return next.size===previous.length&&previous.every(i=>next.has(i))?previous:[...next].sort((a,b)=>a-b);
      });
    },{root,rootMargin:'350px 0px'});
    for(const child of root.children)observer.observe(child);
    return()=>observer.disconnect();
  },[count,content.layout,setGroups]);
  return <div className="content-preview">
    <aside><strong>结构预览</strong>{content.outline.length?content.outline.map((item,index)=><div key={index} className={item.level>1?'outline-child':''}>{item.title}</div>):<p>无可靠目录</p>}</aside>
    <article ref={frame} tabIndex={0} aria-label="正文预览">{content.layout==='original-pdf'?<p>按原版阅读，共 {content.pageCount} 页。可按页码或内置目录导航。</p>:Array.from({length:count},(_,i)=>{
      const start=i*groupSize,end=Math.min(start+groupSize,nodes.length),visible=groups.includes(i);
      return <div key={i} data-group={i} style={visible?{display:'flow-root'}:{height:heights.current.get(i)??(end-start)*56}}>{visible&&nodes.slice(start,end).map((node,j)=><PreviewNode key={start+j} node={node} images={images}/>)}</div>;
    })}</article>
  </div>;
}
