import {useEffect,useRef,useState} from 'react';
import type {Content} from '../shared/content.js';
import type {Ready} from '../shared/bridge.js';
import type {AnchorHint,NoteRange,PageCursor} from '../shared/notes.js';
/** Both layouts keep their direct blocks in book order. Skip blocks outside this viewport. */
export function viewportUnits(root:HTMLElement,box:DOMRect):HTMLElement[] {
 const article=root.querySelector<HTMLElement>('.reader-content');
 if(!article)return [];
 const blocks=article.children,pages=root.dataset.mode==='paginated';
 let low=0,high=blocks.length;
 while(low<high){
  const mid=Math.floor((low+high)/2),r=blocks[mid].getBoundingClientRect();
  if(pages?r.right<=box.left:r.bottom<=box.top)low=mid+1;else high=mid;
 }
 const units:HTMLElement[]=[];
 for(let i=low;i<blocks.length;i++){
  const block=blocks[i] as HTMLElement,r=block.getBoundingClientRect();
  if(pages?r.left>=box.right:r.top>=box.bottom)break;
  if(pages){if(block.style.contentVisibility!=='hidden')units.push(...block.querySelectorAll<HTMLElement>('[data-unit]'));}
  else units.push(block);
 }
 return units;
}
// Inspect actual glyph rectangles, not the extent of a long paragraph or hidden DOM.
export function visibleWindow(root:HTMLElement,content:Content):NoteRange|null {
 const box=root.getBoundingClientRect(),found:{unitId:string;start:number;end:number}[]=[];
 const intersects=(r:DOMRect)=>r.width>0&&r.height>0&&r.right>box.left&&r.left<box.right&&r.bottom>box.top&&r.top<box.bottom;
 const elements=viewportUnits(root,box);
 for(const element of elements) {
  const text=element.firstChild;if(text?.nodeType!==Node.TEXT_NODE||!Array.from(element.getClientRects()).some(intersects))continue;
  const chars=Array.from(text.textContent??''),offsets=[0];for(const c of chars)offsets.push(offsets.at(-1)!+c.length);
  const range=new Range();
  // Only the first and last intersecting glyph define the anchor window. Stop each
  // traversal at its first leaf while retaining fragment checks for columns and bidi.
  const edge=(from:number,to:number,reverse:boolean):number|null=>{
   if(from===to)return null;
   range.setStart(text,offsets[from]);range.setEnd(text,offsets[to]);
   if(!Array.from(range.getClientRects()).some(intersects))return null;
   if(to-from===1)return from;
   const middle=Math.floor((from+to)/2);
   return reverse ? edge(middle,to,true)??edge(from,middle,true)
                  : edge(from,middle,false)??edge(middle,to,false);
  };
  const first=edge(0,chars.length,false);
  if(first!==null)found.push({unitId:element.dataset.unit!,start:first,end:edge(0,chars.length,true)!+1});
 }
 if(!found.length)return null;
 const first=found[0],last=found.at(-1)!,contentId=content.identity.content_id;
 return {start:{contentId,unitId:first.unitId,offset:first.start},end:{contentId,unitId:last.unitId,offset:last.end}};
}
export function useVisibleAnchors(root:React.RefObject<HTMLDivElement|null>,content:Content|undefined,session:string,bookId:string,layout:string,epoch:number,blocked:boolean,accept:(ready:Ready)=>boolean|void) {
 const [anchors,setAnchors]=useState<AnchorHint[]>([]),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const generation=useRef(0),acceptRef=useRef(accept);acceptRef.current=accept;
 const invalidate=()=>{generation.current++;};
 useEffect(()=>{
  const element=root.current;if(!element||!content||blocked)return;
  let active=true,frame=0,busy=false,pending:NoteRange|null=null,last='';
  async function read(window:NoteRange){
   if(busy){pending=window;return;}busy=true;const id=generation.current;let cursor:PageCursor|null=null;const staged:AnchorHint[]=[];let version='';
   try {
    do{
     const result=await windowBridge(window,cursor);
     if(!active||id!==generation.current)return;
     if(!result.ok){if(result.code==='stale-page'){pending=window;generation.current++;return;}throw Error(result.code);}
     if(version&&version!==result.value.version)throw Error('stale-page');version=result.value.version;
     staged.push(...result.value.items);cursor=result.value.next;if(result.value.workspace.revision<0||acceptRef.current(result.value.workspace)===false)throw Error('stale-session');
    }while(cursor);
    setAnchors(staged);setError('');
   }catch{if(active&&id===generation.current)setError('原文标记读取未完成。');}
   finally{busy=false;if(active&&pending){const next=pending;pending=null;void read(next);}}
  }
  const windowBridge=(window:NoteRange,cursor:PageCursor|null)=>globalThis.window.ichlese.listNoteAnchors(session,bookId,window,cursor);
  const sample=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{const window=visibleWindow(element,content!);const key=JSON.stringify(window);if(key===last)return;last=key;generation.current++;if(window)void read(window);else {pending=null;setAnchors([]);}});};
  sample();element.addEventListener('scroll',sample);const resize=new ResizeObserver(sample);resize.observe(element);
  const changes=new MutationObserver(sample);const article=element.querySelector('.reader-content');if(article)changes.observe(article,{subtree:true,childList:true,attributes:true,characterData:true});
  return()=>{active=false;generation.current++;cancelAnimationFrame(frame);element.removeEventListener('scroll',sample);resize.disconnect();changes.disconnect();};
 },[content,session,bookId,layout,epoch,blocked,retry]);
 return {anchors,error,invalidate,retry:()=>setRetry(n=>n+1)};
}
