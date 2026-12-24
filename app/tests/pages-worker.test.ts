import {test,expect} from 'vitest';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
import {mkdtempSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {notesFixture} from './notes-fixture.js';
test('actual page worker preserves session boundaries and orders creation, write and complete snapshot inspection',async()=>{
 const f=notesFixture();f.store.close();const profile=mkdtempSync(path.resolve('artifacts/pages-worker-'));
 const workerUrl=pathToFileURL(path.resolve('dist-main/main/library/worker.js')).href;
 const source=`import {createRequire,syncBuiltinESMExports} from 'node:module';const require=createRequire(${JSON.stringify(path.resolve('package.json'))});
 if(process.platform!=='win32'){const child=require('node:child_process'),original=child.execFile;child.execFile=(...args)=>original(...args);child.execFile[Symbol.for('nodejs.util.promisify.custom')]=async(file,...args)=>{if(file==='powershell.exe')return {stdout:'ok',stderr:''};return require('node:util').promisify(original)(file,...args);};syncBuiltinESMExports();}await import(${JSON.stringify(workerUrl)});`;
 const worker=new Worker(new URL('data:text/javascript,'+encodeURIComponent(source)),{workerData:{profile}});let id=0;
 const request=async(command:string,args:unknown[])=>{const reply=once(worker,'message');worker.postMessage({id:++id,command,args});return (await reply)[0].result;};
 try{
  const activated=await request('activate',[f.root,'open']);expect(activated).toMatchObject({ok:true});const session=activated.value.session,pageId=randomUUID();
  expect(await request('pages-create',['wrong',0,pageId,{kind:'free'}])).toMatchObject({ok:false,code:'stale-session'});
  const created=await request('pages-create',[session,0,pageId,{kind:'free'}]);expect(created).toMatchObject({ok:true,value:{kind:'created',state:{documentRevision:0,page:{pageId,title:'未命名页面'}}}});
  const target={title:'worker',document:{format:1,blocks:[]},imageTokens:[]},saved=await request('pages-save',[session,1,pageId,0,randomUUID(),target]);expect(saved).toMatchObject({ok:true,value:{kind:'saved',state:{documentRevision:1,workspace:{revision:2}}}});
  expect(await request('pages-get',[session,pageId])).toMatchObject({ok:true,value:{documentRevision:1,page:{title:'worker'},workspace:{session,revision:2}}});
  expect(await request('pages-inspect',[session,{kind:'creation',pageId,source:{kind:'free'}}])).toMatchObject({ok:true,value:{kind:'creation',matches:true}});
 }finally{await worker.terminate();}
},30000);
