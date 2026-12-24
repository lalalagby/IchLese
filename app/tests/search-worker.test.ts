import {test,expect} from 'vitest';
import {Worker} from 'node:worker_threads';
import {pathToFileURL} from 'node:url';
import {mkdtempSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import Database from 'better-sqlite3';
import {notesFixture} from './notes-fixture.js';
test('real worker supersedes a running scan and queued intents while allowing current writes',async()=>{
 const f=notesFixture();const db=new Database(path.join(f.root,'library.sqlite'));db.transaction(()=>{const insert=db.prepare("INSERT INTO note_pages VALUES(?,'free',NULL,?,?,0,NULL,?,?)");for(let i=0;i<10000;i++)insert.run(randomUUID(),'page '+i,JSON.stringify({format:1,blocks:[]}),new Date().toISOString(),new Date().toISOString());})();db.close();f.store.close();const profile=mkdtempSync(path.resolve('artifacts/s6-worker-'));
 const url=pathToFileURL(path.resolve('dist-main/main/library/worker.js')).href;
 const source=`import {createRequire,syncBuiltinESMExports} from 'node:module';const require=createRequire(${JSON.stringify(path.resolve('package.json'))});if(process.platform!=='win32'){const child=require('node:child_process'),original=child.execFile;child.execFile=(...args)=>original(...args);child.execFile[Symbol.for('nodejs.util.promisify.custom')]=async(file,...args)=>file==='powershell.exe'?{stdout:'ok',stderr:''}:require('node:util').promisify(original)(file,...args);syncBuiltinESMExports();}await import(${JSON.stringify(url)});`;
 const worker=new Worker(new URL('data:text/javascript,'+encodeURIComponent(source)),{workerData:{profile}});let id=0;const pending=new Map<number,(r:any)=>void>();worker.on('message',m=>{pending.get(m.id)?.(m.result);pending.delete(m.id);});const request=(command:string,...args:unknown[])=>new Promise<any>(resolve=>{pending.set(++id,resolve);worker.postMessage({id,command,args});});
 let intent=0;const search=(...args:unknown[])=>{const generation=++intent;worker.postMessage({id:0,command:'search-intent',args:[generation]});return request('search-library',...args,generation);};
 try{const activated=await request('activate',f.root,'open');expect(activated.ok).toBe(true);const session=activated.value.session;
 const old=search(session,'absent',null);const replaced=search(session,'old-intent',null);const newest=search(session,'page',null);
 expect(await old).toMatchObject({ok:false,code:'superseded'});expect(await replaced).toMatchObject({ok:false,code:'superseded'});expect(await newest).toMatchObject({ok:true,value:{session}});
 const scanning=search(session,'absent',null),created=request('pages-create',session,0,randomUUID(),{kind:'free'});expect(await created).toMatchObject({ok:true});expect(await scanning).toMatchObject({ok:false,code:'stale-page'});
 const closing=search(session,'absent',null);await search(session,'',null);expect(await closing).toMatchObject({ok:false,code:'superseded'});
 }finally{await worker.terminate();}
},30000);
