import {test,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {setImmediate as tick} from 'node:timers/promises';
import type {Bridge} from '../shared/bridge.js';

test('opening a book can commit its navigation while a visible cover is decoding',async()=>{
  const channels:string[]=[];
  let finishCover!:()=>void,bridge!:Bridge;
  const ipcRenderer={on(){},invoke(channel:string) {
    channels.push(channel);
    if(channel==='library:cover')return new Promise(resolve=>{finishCover=()=>resolve({ok:true,value:'thumbnail'});});
    return Promise.resolve({ok:true,value:{}});
  }};
  const contextBridge={exposeInMainWorld(_name:string,value:Bridge){bridge=value;}};
  vm.runInNewContext(readFileSync('dist-main/main/preload.cjs','utf8'),{exports:{},require:()=>({ipcRenderer,contextBridge}),window:{addEventListener(){}},queueMicrotask});
  const cover=bridge.getBookCover('test-session','first','a'.repeat(64));
  await tick();
  const open=bridge.saveWorkspace('test-session',1,{tabs:[{kind:'book',objectId:'second'}],activeTab:{kind:'book',objectId:'second'},readerPanels:{outlineCollapsed:false,knowledgeCollapsed:false,outlineWidth:264,knowledgeWidth:424}},'second');
  await tick();
  try{expect(channels).toContain('library:save');}finally{finishCover();}
  await Promise.all([cover,open]);
});

test('only cancellation of the current close request releases ordinary reads',async()=>{
  const handlers=new Map<string,(event:unknown,id:string)=>void>();
  let bridge!:Bridge;
  const ipcRenderer={
    on:(name:string,cb:(event:unknown,id:string)=>void)=>handlers.set(name,cb),
    invoke:(channel:string)=>Promise.resolve({ok:true,value:channel}),
  };
  const contextBridge={exposeInMainWorld:(_name:string,value:Bridge)=>{bridge=value;}};
  vm.runInNewContext(readFileSync('dist-main/main/preload.cjs','utf8'),{
    exports:{},require:()=>({ipcRenderer,contextBridge}),window:{addEventListener(){}},queueMicrotask,
  });
  const event=(name:string,id:string)=>handlers.get('reader:close-'+name)!(null,id);
  const read=()=>bridge.listPages('session',{titleQuery:'',excludeLinkedNoteId:null},null);
  for(const total of [2,3,7]){
    for(const release of ['event','reply']){
      const ids=Array.from({length:total},(_,i)=>release+'-'+i);
      ids.forEach(id=>event('request',id));
      for(const stale of ids.slice(0,-1).reverse()){
        event('cancelled',stale);
        await bridge.completeClose(stale,'cancel');
        expect(await read()).toMatchObject({ok:false,code:'closing'});
      }
      const current=ids[ids.length-1];
      if(release==='event')event('cancelled',current);
      else await bridge.completeClose(current,'cancel');
      expect(await read()).toMatchObject({ok:true});
    }
  }
});

test('a fresh notes query supersedes only waiting requests for its own session and book',async()=>{
  let bridge!:Bridge;
  const sent:string[]=[];
  const ipcRenderer={on(){},invoke:(channel:string,session:string,query:{query:string})=>{
    if(channel==='notes:list')sent.push(session+'/'+query.query);
    return Promise.resolve({ok:true,value:null});
  }};
  const contextBridge={exposeInMainWorld:(_name:string,value:Bridge)=>{bridge=value;}};
  vm.runInNewContext(readFileSync('dist-main/main/preload.cjs','utf8'),{
    exports:{},require:()=>({ipcRenderer,contextBridge}),window:{addEventListener(){}},queueMicrotask,
  });
  for(const session of ['original','switched']){
    for(const bookId of [null,'A','B']){
      for(const nextSession of ['original','switched']){
        for(const nextBook of [null,'A','B']){
          sent.length=0;
          const first=bridge.listNotes(session,{bookId,filter:'all',query:'old'},null);
          const next=bridge.listNotes(nextSession,{bookId:nextBook,filter:'marked',query:'new'},null);
          const same=session===nextSession && bookId===nextBook;
          expect(await first).toMatchObject(same?{ok:false,code:'superseded'}:{ok:true});
          expect(await next).toMatchObject({ok:true});
          expect(sent).toEqual(same?[nextSession+'/new']:[session+'/old',nextSession+'/new']);
        }
      }
    }
  }
});
