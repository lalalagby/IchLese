import {readSavedNotes,savedThoughts} from './paged-assertions.js';
import {test,expect} from 'vitest';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
import {mkdirSync,mkdtempSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {notesFixture} from './notes-fixture.js';
import {LibraryStore} from '../main/library/store.js';
test('worker stops on rollback failure instead of keeping a ready service on a closed connection',async()=>{
 const {root,store,bookId,p}=notesFixture();store.close();
 mkdirSync('artifacts',{recursive:true});const profile=mkdtempSync(path.resolve('artifacts/notes-worker-'));
 const workerUrl=pathToFileURL(path.resolve('dist-main/main/library/worker.js')).href;
 const source=`import {createRequire,syncBuiltinESMExports} from 'node:module';const require=createRequire(${JSON.stringify(path.resolve('package.json'))});// The Windows drive inspector is an OS boundary; SQLite and worker remain real.
if(process.platform!=='win32'){const child=require('node:child_process'),original=child.execFile;child.execFile=(...args)=>original(...args);child.execFile[Symbol.for('nodejs.util.promisify.custom')]=async(file,...args)=>{if(file==='powershell.exe')return {stdout:'ok',stderr:''};return require('node:util').promisify(original)(file,...args);};syncBuiltinESMExports();}
const Database=require('better-sqlite3');const probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;prototype.run=function(...args){if(this.source==='ROLLBACK')throw Error('rollback-injected');const r=run.apply(this,args);if(this.source.startsWith('INSERT INTO reading_notes'))throw Error('write-injected');return r;};await import(${JSON.stringify(workerUrl)});`;
 const worker=new Worker(new URL('data:text/javascript,'+encodeURIComponent(source)),{workerData:{profile}});
 const errors:unknown[]=[];worker.on('error',e=>errors.push(e));let id=0;
 const request=async(command:string,args:unknown[])=>{const reply=once(worker,'message');worker.postMessage({id:++id,command,args});return (await reply)[0].result;};
 try {
  const activated=await request('activate',[root,'open']);expect(activated,JSON.stringify(activated)).toMatchObject({ok:true});
  const stopped=once(worker,'exit');
  worker.postMessage({id:++id,command:'notes-create',args:[activated.value.session,0,bookId,randomUUID(),randomUUID(),{start:p(0),end:p(2)},{kind:'marker',marker:{style:'wave',color:'red'}}]});
  expect((await stopped)[0]).toBe(1);expect(errors).toEqual([]);
  const reopened=LibraryStore.open(root);expect(readSavedNotes(reopened,bookId)).toMatchObject({workspace:{revision:0},notes:[]});reopened.close();
 }finally{await worker.terminate();}
},30000);
