import {useLayoutEffect} from 'react';
import type {Content} from '../shared/content.js';
import type {AnchorHint} from '../shared/notes.js';
export function useNoteHighlights(container:React.RefObject<HTMLDivElement|null>,content:Content|undefined,notes:AnchorHint[],layout:string|undefined) {
 useLayoutEffect(()=>{
  if(!content||!container.current)return;
  const groups=new Map<string,Range[]>(),thoughts:Range[]=[];
  const root=container.current;
  const ranks=new Map(notes.length?content.identity.units.map((u,i)=>[u.id,i]):[]);
  for(const note of notes) {
   const units=content.identity.units,from=units.findIndex(u=>u.id===note.range.start.unitId),to=units.findIndex(u=>u.id===note.range.end.unitId);
   const nodes=Array.from(root.querySelectorAll<HTMLElement>('[data-unit]')).filter(n=>{const i=ranks.get(n.dataset.unit!);return i!==undefined&&i>=from&&i<=to&&n.firstChild?.nodeType===Node.TEXT_NODE;});
   const start=nodes[0],end=nodes.at(-1);if(!start||!end)continue;
   const range=new Range();
   range.setStart(start.firstChild!,start.dataset.unit===note.range.start.unitId?Array.from(start.textContent??'').slice(0,note.range.start.offset).join('').length:0);
   range.setEnd(end!.firstChild!,end!.dataset.unit===note.range.end.unitId?Array.from(end!.textContent??'').slice(0,note.range.end.offset).join('').length:end!.textContent!.length);
   if(note.marker){const key='note-'+note.marker.style+'-'+note.marker.color;groups.set(key,[...(groups.get(key)??[]),range]);}
   if(note.hasThought||note.hasPageLinks)thoughts.push(range);
  }
  for(const [key,ranges] of groups)CSS.highlights.set(key,new Highlight(...ranges));
  // A separate lower border keeps the thought/page cue distinct from wave/solid markers.
  const overlay=document.createElement('div');overlay.className='note-thought-overlay';overlay.setAttribute('aria-hidden','true');root.append(overlay);
  let frame=0;
  const draw=()=>{
   const box=root.getBoundingClientRect();overlay.style.top=root.scrollTop+'px';overlay.style.left=root.scrollLeft+'px';
   const fragment=document.createDocumentFragment();
   for(const range of thoughts)for(const rect of range.getClientRects()){
    const left=Math.max(0,rect.left-box.left),right=Math.min(root.clientWidth,rect.right-box.left),top=rect.bottom-box.top+2;
    if(right<=left||top<0||top+2>root.clientHeight)continue;
    const cue=document.createElement('span');cue.className='note-thought-cue';Object.assign(cue.style,{left:left+'px',top:top+'px',width:right-left+'px'});fragment.append(cue);
   }
   overlay.replaceChildren(fragment);
  };
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);};
  draw();root.addEventListener('scroll',schedule);const resize=new ResizeObserver(schedule);resize.observe(root);
  const article=root.querySelector('.reader-content'),changes=new MutationObserver(schedule);if(article){resize.observe(article);changes.observe(article,{attributes:true,subtree:true});}
  return()=>{cancelAnimationFrame(frame);root.removeEventListener('scroll',schedule);resize.disconnect();changes.disconnect();overlay.remove();for(const key of groups.keys())CSS.highlights.delete(key);};
 },[container,content,notes,layout]);
}
