import {test,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {setImmediate as tick} from 'node:timers/promises';

test('real compiled preload bounds unsent searches and lets transfer controls bypass the active search',async()=>{
 const calls:{channel:string;args:unknown[];resolve:(value:unknown)=>void}[]=[],intents:unknown[][]=[];let bridge:any;
 const ipc={on:()=>{},removeListener:()=>{},send:(...args:unknown[])=>intents.push(args),invoke:(channel:string,...args:unknown[])=>channel==='library:search-context'?Promise.resolve({ok:true,value:'document-a'}):new Promise(resolve=>calls.push({channel,args,resolve}))};
 const electron={ipcRenderer:ipc,contextBridge:{exposeInMainWorld:(_name:string,value:unknown)=>{bridge=value;}},webUtils:{getPathForFile:()=>''}};
 vm.runInNewContext(readFileSync('dist-main/main/preload.cjs','utf8'),{exports:{},require:(name:string)=>{if(name!=='electron')throw Error('unexpected dependency');return electron;},window:{addEventListener:()=>{}},queueMicrotask});
 const first=bridge.searchLibrary('session','first',null);await tick();expect(calls.map(c=>c.channel)).toEqual(['library:search']);
 const second=bridge.searchLibrary('session','second',null),third=bridge.searchLibrary('session','third',null),last=bridge.searchLibrary('session','last',null);
 expect(await second).toMatchObject({ok:false,code:'superseded'});expect(await third).toMatchObject({ok:false,code:'superseded'});expect(calls.filter(c=>c.channel==='library:search')).toHaveLength(1);expect(intents).toHaveLength(4);expect(intents.every(args=>args.at(-1)==='document-a')).toBe(true);expect(calls[0].args.at(-1)).toBe('document-a');expect(bridge.searchLibrary('session','last',null)).toBe(last);expect(intents).toHaveLength(4);
 const status=bridge.getTransfer('op');expect(calls.at(-1)?.channel).toBe('transfer:get');calls.at(-1)!.resolve({ok:true,value:{phase:'running'}});expect(await status).toMatchObject({ok:true});
 calls[0].resolve({ok:false,code:'superseded'});await first;await tick();const latest=calls.at(-1)!;expect(latest.channel).toBe('library:search');expect(latest.args.slice(0,3)).toEqual(['session','last',null]);expect(bridge.searchLibrary('session','last',null)).toBe(last);expect(intents).toHaveLength(4);latest.resolve({ok:true,value:{items:[]}});expect(await last).toMatchObject({ok:true});
});
