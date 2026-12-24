import {createContext,useContext,useLayoutEffect,useRef,useState,type ChangeEvent,type CompositionEvent} from 'react';
type Field=HTMLInputElement|HTMLTextAreaElement;
export const PageFieldDrafts=createContext<{drafts:Map<string,string>;update:(id:string,text?:string)=>void}|undefined>(undefined);
/** Ordinary rejection restores selection; an invalid completed composition stays editable. */
export function usePlainField<T extends Field>(value:string,onChange:(text:string)=>boolean|void,id:string){
 const owner=useContext(PageFieldDrafts),ref=useRef<T>(null),composing=useRef(false),invalid=useRef(owner?.drafts.has(id)??false),epoch=useRef(0),selection=useRef({start:0,end:0,direction:'none' as 'none'|'forward'|'backward'}),[draft,setDraft]=useState(owner?.drafts.get(id)??value);
 useLayoutEffect(()=>{if(!composing.current&&!invalid.current)setDraft(value);},[value]);
 const capture=()=>{if(composing.current)return;const el=ref.current;if(el)selection.current={start:el.selectionStart??0,end:el.selectionEnd??0,direction:el.selectionDirection??'none'};epoch.current++;};
 const publish=(text:string,completedComposition=false)=>{if(onChange(text)!==false){invalid.current=false;owner?.update(id);setDraft(text);return;}if(completedComposition||invalid.current){invalid.current=true;owner?.update(id,text);setDraft(text);return;}setDraft(value);const saved={...selection.current},current=epoch.current;requestAnimationFrame(()=>{const el=ref.current;if(el&&document.activeElement===el&&epoch.current===current)el.setSelectionRange(saved.start,saved.end,saved.direction);});};
 const props={ref,value:draft,onBeforeInput:capture,onPointerDownCapture:capture,onKeyDownCapture:capture,onBlur:()=>{epoch.current++;},onChange:(event:ChangeEvent<T>)=>{if(composing.current)setDraft(event.currentTarget.value);else publish(event.currentTarget.value);},onCompositionStart:()=>{capture();composing.current=true;},onCompositionEnd:(event:CompositionEvent<T>)=>{composing.current=false;publish(event.currentTarget.value,true);}};
 return {props,composing,invalid};
}
