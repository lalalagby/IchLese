import {useEffect,useRef,useState} from 'react';
import type {Ready,Result} from '../shared/bridge.js';
import type {PageCursor,PageData} from '../shared/notes.js';
export function usePaged<T,P extends PageData<T>&{workspace:Ready}>(key:string,read:(cursor:PageCursor|null)=>Promise<Result<P>>,accept:(ready:Ready)=>boolean|void,enabled=true,refresh=0) {
 const [,setPage]=useState<P>(),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const state=useRef<{key:string;generation:number;page?:P;busy:boolean;error:boolean;enabled:boolean}>({key,generation:0,busy:false,error:false,enabled});
 const callbacks=useRef({read,accept});callbacks.current={read,accept};
 if(state.current.key!==key||state.current.enabled!==enabled){state.current={key,generation:state.current.generation+1,page:state.current.key===key?state.current.page:undefined,busy:false,error:false,enabled};}
 const invalidate=()=>{state.current.generation++;state.current.busy=false;};
 async function load(reset=false,restore=0) {
  const current=state.current;if(!current.enabled||current.busy||!reset&&(current.error||current.page&&!current.page.next))return;
  const generation=current.generation,scope=current.key;
  current.busy=true;setLoading(true);setError('');current.error=false;
  const valid=()=>state.current===current&&current.generation===generation&&current.key===scope&&current.enabled;
  try {
   let accumulated=reset?undefined:current.page;
   do {
    const cursor=accumulated?.next??null,result=await callbacks.current.read(cursor);
    if(!valid())return;
    if(!result.ok){if(result.code==='stale-page'){current.busy=false;current.generation++;void load(true,Math.max(restore,accumulated?.items.length??0));return;}throw Error(result.code);}
    const value=result.value;
    if(cursor&&(cursor.version!==value.version||cursor.offset!==accumulated!.items.length))throw Error('invalid-page');
    if(!Number.isSafeInteger(value.workspace.revision)||value.workspace.revision<0||callbacks.current.accept(value.workspace)===false)throw Error('invalid-page');
    accumulated={...value,items:[...(accumulated?.items??[]),...value.items]};
    // Publish a rebuilt prefix together so stale tails cannot survive a reset.
   }while(accumulated.next&&accumulated.items.length<restore);
   current.page=accumulated;setPage(accumulated);
  }catch{if(valid()){current.error=true;setError('读取未完成，请重试。');}}
  finally{if(valid()){current.busy=false;setLoading(false);}}
 }
 useEffect(()=>{const current=state.current;current.generation++;current.busy=false;setError('');setLoading(false);if(enabled)void load(true,current.page?.items.length??0);return()=>{current.generation++;};},[key,enabled,refresh]);
 return {page:state.current.page,error,loading,more:()=>load(),retry:()=>load(true,state.current.page?.items.length??0),invalidate};
}
