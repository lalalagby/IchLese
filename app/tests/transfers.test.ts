import Database from 'better-sqlite3';
import yazl from 'yazl';
import fsPromises from 'node:fs/promises';
import {createWriteStream,appendFileSync} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {createHash} from 'node:crypto';
import {checkZip,manifestBytes,validateManifest,writeZip,verifyZip,manifestByteLimit,manifestFileLimit,type BackupManifest} from '../main/library/transfers.js';
import {test,expect,vi} from 'vitest';
import {mkdirSync,mkdtempSync,readFileSync,existsSync,readdirSync,realpathSync,renameSync,writeFileSync,statSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setImmediate as tick} from 'node:timers/promises';
import {notesFixture} from './notes-fixture.js';
vi.mock('../main/library/files.js',async original=>{const actual=await original<typeof import('../main/library/files.js')>();return {...actual,
 inspectStorageDirectory:async(root:string)=>{actual.noLinks(root);return realpathSync(root);},
 inspectDirectory:async(root:string)=>{actual.noLinks(root);const directory=realpathSync(root),entries=readdirSync(directory);if(entries.length&&!entries.includes('library.sqlite'))throw Error('unrelated-content');return {directory,kind:entries.length?'existing' as const:'new-empty' as const};},
 publishDatabase:(source:string,target:string)=>{if(existsSync(target))throw Error('already-exists');renameSync(source,target);}};});
import {LibraryService} from '../main/library/service.js';
import {LibraryStore} from '../main/library/store.js';
import {ActivePointer} from '../main/library/files.js';
import {acquireImageDecoder} from '../main/library/converter-runtime.js';
import {archivePath,assertEmptyTarget,overlappingPaths,copyChecked} from '../main/library/transfers.js';
const setup=async()=>{const f=notesFixture(),id=randomUUID(),p=f.store.createPage(f.store.read().revision,id,{kind:'free'}).state;f.store.savePage(p.workspace.revision,id,0,randomUUID(),{title:'迁移页面',document:{format:1,blocks:[{id:randomUUID(),type:'paragraph',text:'保存正文'}]},imageTokens:[]});const before=f.store.read();f.store.close();const profile=mkdtempSync(path.resolve('artifacts/s6-profile-')),target=mkdtempSync(path.resolve('artifacts/s6-target-')),service=new LibraryService(profile),ready=await service.activate(f.root,'open');return {f,id,before,profile,target,service,ready};};
const finished=async(service:LibraryService,id:string)=>{const start=Date.now();while(Date.now()-start<15000){const state=service.getTransfer(id);if(state.phase!=='running')return state;await tick();}throw Error('transfer timeout');};
test('cold library verification waits for the shared decoder while active books remain readable and writable',async()=>{
 const {service,ready,f}=await setup(),damaged=notesFixture();
 const bytes=Buffer.from('undecodable cover '+randomUUID()),sha256=createHash('sha256').update(bytes).digest('hex');
 mkdirSync(path.join(damaged.root,'resources/covers'));
 writeFileSync(path.join(damaged.root,'resources/covers',sha256+'.png'),bytes);
 damaged.store.changeBookCover(damaged.bookId,damaged.store.read().revision,{sha256,bytes:bytes.length,mediaType:'image/png'});
 damaged.store.close();
 const release=await acquireImageDecoder();
 try{
  const operations:Array<()=>Promise<unknown>>=[()=>service.inspect(damaged.root),()=>service.activate(damaged.root,'open'),()=>service.upgradeInfo(damaged.root)];
  const settled:string[]=[];
  const checks=operations.map((run,i)=>Promise.resolve().then(()=>run()).then(()=>settled.push('unexpected success'),error=>settled.push(i+':'+error.message)));
  await tick();
  expect(settled).toEqual([]);
  expect(service.getBook(ready.session,f.bookId).book.book_id).toBe(f.bookId);
  const saved=service.saveReader(ready.session,f.bookId,ready.revision,{position:f.p(2)});
  expect(saved.position).toEqual(f.p(2));
  release();
  await Promise.all(checks);
  expect(settled.sort()).toEqual(['0:corrupt','1:corrupt','2:corrupt']);
  expect(await service.inspect(f.root)).toMatchObject({kind:'existing'});
 }finally{release();service.close();}
},30000);

test('cancelling migration while verification waits for the decoder immediately releases the frozen session',async()=>{
 const {service,ready,target}=await setup(),choice=await service.chooseTransfer('migrate',{directory:target});
 const release=await acquireImageDecoder(),id=randomUUID();
 try{
  expect(await service.startTransfer(id,choice.selectionId,{session:ready.session,revision:ready.revision})).toMatchObject({phase:'running'});
  const deadline=Date.now()+10000;
  while(Date.now()<deadline){
   const state=service.getTransfer(id);
   if(state.phase!=='running'||state.step==='verifying')break;
   await tick();
  }
  expect(service.getTransfer(id)).toMatchObject({phase:'running',step:'verifying'});
  expect(()=>service.get(ready.session)).toThrow('busy');
  expect(service.cancelTransfer(id)).toBe('requested');
  expect(await finished(service,id)).toMatchObject({phase:'cancelled'});
  expect(service.get(ready.session)).toEqual(ready);
  expect(existsSync(path.join(target,'library.sqlite'))).toBe(false);
  release();
  expect(await service.upgradeInfo()).toMatchObject({libraryId:ready.libraryId});
 }finally{release();service.close();}
},30000);

test('migration retains full identity and old library, freezes writes, commits pointer strictly and survives restart',async()=>{
 const {f,id,before,profile,target,service,ready}=await setup(),choice=await service.chooseTransfer('migrate',{directory:target}),operationId=randomUUID(),source={session:ready.session,revision:ready.revision};
 try{expect(await service.startTransfer(operationId,choice.selectionId,source)).toMatchObject({phase:'running'});expect(()=>service.save(ready.session,ready.revision,ready.snapshot)).toThrow('busy');const state=await finished(service,operationId);expect(state).toMatchObject({phase:'succeeded',result:{kind:'migrate',workspace:{libraryId:ready.libraryId,directory:target,startupLocationSaved:true}}});expect(service.current().session).not.toBe(ready.session);expect(()=>service.get(ready.session)).toThrow('stale-session');expect(service.getPage(service.current().session,id).page.title).toBe('迁移页面');// Every three-reply ordering must retain the same terminal result and migrated session.
 const migratedSession=service.current().session;
 for(let mask=0;mask<8;mask++){
   for(let index=0;index<3;index++){
     const reply=(mask & (1<<index)) ? await service.startTransfer(operationId,choice.selectionId,source) : service.getTransfer(operationId);
     expect(reply).toEqual(state);
     expect(service.current().session).toBe(migratedSession);
   }
 }
 await expect(service.startTransfer(operationId,choice.selectionId,null)).rejects.toThrow('identity-conflict');expect(new ActivePointer(profile).read()).toEqual({libraryId:ready.libraryId,directory:target});const old=LibraryStore.open(f.root);expect(old.read()).toEqual(before);old.close();service.close();const restarted=new LibraryService(profile);expect(await restarted.start()).toMatchObject({kind:'ready',libraryId:ready.libraryId,directory:target});restarted.close();}finally{service.close();}
});
test('pointer rejection preserves old session and startup pointer; completed target is never treated as migration success',async()=>{
 const {profile,target,service,ready}=await setup(),choice=await service.chooseTransfer('migrate',{directory:target}),operationId=randomUUID(),baseline=readFileSync(path.join(profile,'active-library.json'),'utf8');const spy=vi.spyOn(ActivePointer.prototype,'write').mockImplementation(()=>{throw Error('write denied');});
 try{await service.startTransfer(operationId,choice.selectionId,{session:ready.session,revision:ready.revision});expect(await finished(service,operationId)).toMatchObject({phase:'failed',code:'io-failed'});expect(service.current()).toEqual(ready);expect(readFileSync(path.join(profile,'active-library.json'),'utf8')).toBe(baseline);expect(existsSync(path.join(target,'library.sqlite'))).toBe(true);expect(service.get(ready.session)).toEqual(ready);}finally{spy.mockRestore();service.close();}
});
test('pointer published then acknowledgement lost freezes old writes and restart resolves actual target path',async()=>{
 const {profile,target,service,ready}=await setup(),choice=await service.chooseTransfer('migrate',{directory:target}),id=randomUUID(),write=ActivePointer.prototype.write;const spy=vi.spyOn(ActivePointer.prototype,'write').mockImplementation(function(this:ActivePointer,pointer){write.call(this,pointer);throw Error('lost reply after commit');});
 try{await service.startTransfer(id,choice.selectionId,{session:ready.session,revision:ready.revision});expect(await finished(service,id)).toMatchObject({phase:'failed',code:'outcome-unknown'});expect(()=>service.save(ready.session,ready.revision,ready.snapshot)).toThrow('busy');expect(new ActivePointer(profile).read()?.directory).toBe(target);spy.mockRestore();service.close();const restarted=new LibraryService(profile);expect(await restarted.start()).toMatchObject({kind:'ready',directory:target,libraryId:ready.libraryId});restarted.close();}finally{spy.mockRestore();service.close();}
});
test('prepublication cancellation leaves no published database and old pointer/session unchanged',async()=>{
 const {profile,target,service,ready}=await setup(),choice=await service.chooseTransfer('migrate',{directory:target}),id=randomUUID(),baseline=readFileSync(path.join(profile,'active-library.json'),'utf8');try{await service.startTransfer(id,choice.selectionId,{session:ready.session,revision:ready.revision});expect(service.cancelTransfer(id)).toBe('requested');expect(await finished(service,id)).toMatchObject({phase:'cancelled'});expect(existsSync(path.join(target,'library.sqlite'))).toBe(false);expect(service.current()).toEqual(ready);expect(readFileSync(path.join(profile,'active-library.json'),'utf8')).toBe(baseline);}finally{service.close();}
});
test('path and stream integrity boundaries reject protected descendants, aliases and invalid digest without replacing data',async()=>{
 const f=notesFixture(),inner=path.join(f.root,'resources','empty');mkdirSync(inner);expect(()=>assertEmptyTarget(inner,[f.root])).toThrow('unsafe-path');expect(overlappingPaths(f.root,inner)).toBe(true);expect(overlappingPaths(f.root,f.root+'2')).toBe(false);for(const name of ['../escape','resources/A:ads','resources/CON.txt','resources/a./b','resources/a\\b','/absolute','resources/COM¹'])expect(()=>archivePath(name)).toThrow();
 const target=mkdtempSync(path.resolve('artifacts/s6-copy-')),source=path.join(target,'source');writeFileSync(source,'actual');await expect(copyChecked(source,path.join(target,'output'),{path:'output',bytes:6,sha256:'0'.repeat(64)},{check:()=>{},step:()=>{}})).rejects.toThrow('corrupt');expect(readFileSync(source,'utf8')).toBe('actual');f.store.close();
});
const control={check:()=>{},step:()=>{}};
const rows=(root:string)=>{const db=new Database(path.join(root,'library.sqlite'),{readonly:true});try{return Object.fromEntries((db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as {name:string}[]).map(({name})=>[name,db.prepare('SELECT * FROM '+name+' ORDER BY 1').all()]));}finally{db.close();}};
const resourceHashes=async(root:string)=>{const actual=await import('../main/library/transfers.js'),files=[];for await(const relative of actual.resourceFiles(root))files.push({...await actual.digestFile(path.join(root,relative),control),path:relative});return files.sort((a,b)=>a.path.localeCompare(b.path));};
async function backupFixture(historicalFormat?:5|6|7){
 const f=notesFixture(undefined,undefined,historicalFormat===5?6:historicalFormat??8),noteId=randomUUID();f.store.createNote(f.store.read().revision,f.bookId,noteId,randomUUID(),{start:f.p(0),end:f.p(3)},{kind:'thought',thoughtId:randomUUID(),text:'备份主想法'});f.store.addThought(f.store.read().revision,f.bookId,noteId,randomUUID(),'reply','备份回复');
 const pageId=randomUUID(),resourceId=randomUUID(),page=f.store.createPage(f.store.read().revision,pageId,{kind:'from-note',noteId}).state;
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64'),imagePath=path.join(f.root,'resources/page-images',pageId);mkdirSync(imagePath,{recursive:true});writeFileSync(path.join(imagePath,resourceId+'.png'),png);
 f.store.savePage(page.workspace.revision,pageId,0,randomUUID(),{title:'备份图片页',document:{format:1,blocks:[{id:randomUUID(),type:'image',resourceId,alt:'图片替代文字'},{id:randomUUID(),type:'paragraph',text:'原正文'}]},imageTokens:[randomUUID()]},'fixture',[{resourceId,pageId,mediaType:'image/png',byteLength:png.length,width:1,height:1,sha256:createHash('sha256').update(png).digest('hex')}]);
 f.store.saveReader(f.bookId,f.store.read().revision,{position:f.p(2),settings:{mode:'scrolling',fontSize:18,lineHeight:1.8,margin:'standard',font:'system',theme:'light'}});f.store.close();
 const base=mkdtempSync(path.resolve('artifacts/s6-backup-')),profile=path.join(base,'profile');
 if(historicalFormat){
  const historical=new Database(path.join(f.root,'library.sqlite'));
  try{if(historicalFormat===5)historical.exec('DROP TABLE book_presentation; PRAGMA user_version=5');await historical.backup(path.join(base,'legacy.sqlite'));}finally{historical.close();}
  await LibraryStore.upgrade(f.root);
 }
 mkdirSync(profile);const service=new LibraryService(profile,'0.1.0-beta.1'),ready=await service.activate(f.root,'open'),file=path.join(base,'完整备份.zip'),choice=await service.chooseTransfer('backup',{file}),id=randomUUID(),source={session:ready.session,revision:ready.revision},baseline=rows(f.root),hashes=await resourceHashes(f.root),pointer=readFileSync(path.join(profile,'active-library.json'),'utf8');
 await service.startTransfer(id,choice.selectionId,source);expect(await finished(service,id)).toMatchObject({phase:'succeeded',result:{kind:'backup',backupId:id,locationLabel:file}});const {manifest}=await checkZip(file,control);expect(manifest.applicationVersion).toBe('0.1.0-beta.1');return {f,base,profile,service,ready,file,id,manifest,source,baseline,hashes,pointer,pageId,noteId};
}
test('format 8 backup restores a removed book and retains an independent page image after purge',async()=>{
 const f=await backupFixture(),{service,ready}=f,id=f.f.bookId;
 try{
  const removed=service.changeRemoval(ready.session,id,ready.revision,'remove');
  const source={session:ready.session,revision:removed.workspace.revision},archive=path.join(f.base,'removed.zip');
  const backup=await service.chooseTransfer('backup',{file:archive}),op=randomUUID();
  await service.startTransfer(op,backup.selectionId,source);expect((await finished(service,op)).phase).toBe('succeeded');
  const target=path.join(f.base,'removed-restore');mkdirSync(target);
  const restore=await service.chooseTransfer('restore',{file:archive,directory:target}),op2=randomUUID();
  await service.startTransfer(op2,restore.selectionId,source);expect((await finished(service,op2)).phase).toBe('succeeded');
  const restored=await service.activate(target,'open');
  expect(service.listBooks(restored.session)).toEqual([]);
  expect(service.removalImpact(restored.session,id).pages.map(p=>p.page_id)).toEqual([f.pageId]);
  const image=f.hashes.find(file=>file.path.startsWith('resources/page-images/'))!;
  service.setPageLink(restored.session,restored.revision,f.noteId,f.pageId,false);
  const result=service.changeRemoval(restored.session,id,service.current().revision,'purge');
  expect(result.pending).toBe(0);expect(service.getPage(restored.session,f.pageId).sourceCount).toBe(0);
  expect(createHash('sha256').update(readFileSync(path.join(target,image.path))).digest('hex')).toBe(image.sha256);
  expect(existsSync(path.join(f.f.root,'resources/books',id,'original.docx'))).toBe(true);
 }finally{service.close();}
},30000);

test('real backup/restore round trip preserves all rows/resources, new identity, source B0 and explicit activation',async()=>{
 const f=await backupFixture(),target=path.join(f.base,'恢复 新库');mkdirSync(target);try{
 const choice=await f.service.chooseTransfer('restore',{file:f.file,directory:target}),id=randomUUID();await f.service.startTransfer(id,choice.selectionId,f.source);expect(()=>f.service.save(f.ready.session,f.ready.revision,f.ready.snapshot)).toThrow('busy');const state=await finished(f.service,id);expect(state.phase).toBe('succeeded');if(state.phase!=='succeeded'||state.result.kind!=='restore')throw Error('expected restore');
 expect(state.result.libraryId).not.toBe(f.ready.libraryId);expect(f.service.current()).toEqual(f.ready);expect(readFileSync(path.join(f.profile,'active-library.json'),'utf8')).toBe(f.pointer);expect(rows(f.f.root)).toEqual(f.baseline);expect(await resourceHashes(f.f.root)).toEqual(f.hashes);
 const restored=rows(target);expect(restored.library_meta).toEqual([{singleton:1,library_id:state.result.libraryId}]);for(const key of Object.keys(f.baseline).filter(k=>k!=='library_meta'))expect(restored[key]).toEqual(f.baseline[key]);expect(await resourceHashes(target)).toEqual(f.hashes);
 const ready=await f.service.activate(state.result.selection.directory,'open');expect(ready.libraryId).toBe(state.result.libraryId);expect(f.service.getPage(ready.session,f.pageId).page.title).toBe('备份图片页');expect(f.service.getNote(ready.session,f.f.bookId,f.noteId).replies.items[0].text).toBe('备份回复');expect((await f.service.searchLibrary(ready.session,'图片替代文字',null,()=>true)).items[0]).toMatchObject({kind:'page',pageId:f.pageId});
 }finally{f.service.close();}
});
test.each(['missing original','changed page image'])('backup rejects %s after the library was opened',async fault=>{
 const f=await backupFixture();
 try{
  const entry=f.manifest.files.find(item=>fault==='missing original'?item.path.endsWith('/original.docx'):item.path.startsWith('resources/page-images/'))!;
  const resource=path.join(f.f.root,entry.path);
  if(fault==='missing original')renameSync(resource,path.join(f.base,'set-aside.docx'));
  else writeFileSync(resource,Buffer.alloc(entry.bytes,1));
  const file=path.join(f.base,'second.zip'),choice=await f.service.chooseTransfer('backup',{file}),id=randomUUID();
  await f.service.startTransfer(id,choice.selectionId,f.source);
  expect(await finished(f.service,id)).toMatchObject({phase:'failed'});
  expect(existsSync(file)).toBe(false);
 }finally{f.service.close();}
});
async function customZip(file:string,manifest:unknown,parts:{name:string;bytes:Buffer;mode?:number}[],compress=false){const zip=new yazl.ZipFile(),complete=pipeline(zip.outputStream,createWriteStream(file,{flags:'wx'}));zip.addBuffer(Buffer.isBuffer(manifest)?manifest:Buffer.from(JSON.stringify(manifest)),'manifest.json',{compress});for(const part of parts)zip.addBuffer(part.bytes,part.name,{compress,mode:part.mode??0o100600});zip.end({forceZip64Format:true,comment:''});await complete;}
test('corrupt, missing, extra, linked, compressed and unsupported ZIPs fail without publishing or changing source B0',async()=>{
 const f=await backupFixture();try{const parts=f.manifest.files.map(entry=>({name:entry.path,bytes:readFileSync(entry.path==='library.sqlite'?path.join(f.f.root,'.pending',f.id,'library.sqlite'):path.join(f.f.root,entry.path))}));
 const cases=[{name:'version',manifest:{...f.manifest,backupFormatVersion:2},parts},{name:'missing',manifest:f.manifest,parts:parts.slice(1)},{name:'extra',manifest:f.manifest,parts:[...parts,{name:'resources/extra',bytes:Buffer.from('extra')}]},{name:'corrupt',manifest:f.manifest,parts:parts.map((p,i)=>i===1?{...p,bytes:Buffer.alloc(p.bytes.length)}:p)},{name:'link',manifest:f.manifest,parts:parts.map((p,i)=>i===1?{...p,mode:0o120777}:p)},{name:'compressed',manifest:f.manifest,parts,compress:true}];
 for(const sample of cases){const file=path.join(f.base,sample.name+'.zip'),target=path.join(f.base,sample.name);mkdirSync(target);await customZip(file,sample.manifest,sample.parts,sample.compress);const choice=await f.service.chooseTransfer('restore',{file,directory:target}),id=randomUUID();await f.service.startTransfer(id,choice.selectionId,f.source);expect(await finished(f.service,id),sample.name).toMatchObject({phase:'failed'});expect(existsSync(path.join(target,'library.sqlite'))).toBe(false);expect(rows(f.f.root)).toEqual(f.baseline);expect(readFileSync(path.join(f.profile,'active-library.json'),'utf8')).toBe(f.pointer);expect(f.service.current()).toEqual(f.ready);}
 }finally{f.service.close();}
});
test('restore refuses a database with an unexpected user table before publication',async()=>{
 const f=await backupFixture();
 try{
  const file=path.join(f.base,'extra-table.zip'),target=path.join(f.base,'extra-table-target');
  const snapshot=path.join(f.f.root,'.pending',f.id,'library.sqlite');
  const db=new Database(snapshot);
  try{db.exec('CREATE TABLE sqliteMetadata (label TEXT)');}finally{db.close();}
  const parts=f.manifest.files.map(entry=>({name:entry.path,bytes:readFileSync(
    entry.path==='library.sqlite'?snapshot:path.join(f.f.root,entry.path))}));
  const files=parts.map(part=>({path:part.name,bytes:part.bytes.length,sha256:createHash('sha256').update(part.bytes).digest('hex')}));
  await customZip(file,{...f.manifest,files},parts);
  mkdirSync(target);
  const choice=await f.service.chooseTransfer('restore',{file,directory:target}),id=randomUUID();
  await f.service.startTransfer(id,choice.selectionId,f.source);
  expect(await finished(f.service,id)).toMatchObject({phase:'failed',code:'corrupt'});
  expect(existsSync(path.join(target,'library.sqlite'))).toBe(false);
  expect(f.service.current()).toEqual(f.ready);
 }finally{f.service.close();}
});
test('restore from no current library returns a usable new selection without changing startup pointer',async()=>{
 const f=await backupFixture(),profile=path.join(f.base,'empty-profile'),target=path.join(f.base,'empty-context-target');mkdirSync(profile);mkdirSync(target);const service=new LibraryService(profile);try{expect(await service.start()).toEqual({kind:'needs-directory'});const choice=await service.chooseTransfer('restore',{file:f.file,directory:target}),id=randomUUID();await service.startTransfer(id,choice.selectionId,null);expect(await finished(service,id)).toMatchObject({phase:'succeeded',result:{kind:'restore'}});expect(existsSync(path.join(profile,'active-library.json'))).toBe(false);expect(await service.start()).toEqual({kind:'needs-directory'});}finally{service.close();f.service.close();}
});
test('restore rejects protected inner directories, nonempty targets, changed selected package and oversized metadata',async()=>{
 const f=await backupFixture();try{const inner=path.join(f.f.root,'resources/inner-empty');mkdirSync(inner);await expect(f.service.chooseTransfer('restore',{file:f.file,directory:inner})).rejects.toThrow('unsafe-path');const nonempty=path.join(f.base,'nonempty');mkdirSync(nonempty);writeFileSync(path.join(nonempty,'keep'),'keep');await expect(f.service.chooseTransfer('restore',{file:f.file,directory:nonempty})).rejects.toThrow();
 const oversized=path.join(f.base,'oversized.zip');await customZip(oversized,Buffer.alloc(manifestByteLimit+1,32),[]);const target=path.join(f.base,'oversized-target');mkdirSync(target);const choice=await f.service.chooseTransfer('restore',{file:oversized,directory:target}),id=randomUUID();await f.service.startTransfer(id,choice.selectionId,f.source);expect(await finished(f.service,id)).toMatchObject({phase:'failed',code:'backup-metadata-budget'});expect(readdirSync(target)).toEqual([]);
 const changedTarget=path.join(f.base,'changed-target');mkdirSync(changedTarget);const changed=await f.service.chooseTransfer('restore',{file:f.file,directory:changedTarget});writeFileSync(f.file,Buffer.from('changed'));await expect(f.service.startTransfer(randomUUID(),changed.selectionId,f.source)).rejects.toThrow('directory-changed');
 expect(()=>validateManifest({...f.manifest,files:Array(manifestFileLimit+1).fill(f.manifest.files[0])},Number.MAX_SAFE_INTEGER)).toThrow();expect(()=>manifestBytes({...f.manifest,files:[{path:'resources/'+'x'.repeat(manifestByteLimit),bytes:0,sha256:'a'.repeat(64)}]})).toThrow('backup-metadata-budget');
 expect(rows(f.f.root)).toEqual(f.baseline);
 }finally{f.service.close();}
});
test('backup publication acknowledgement loss reconciles the actual same-operation ZIP without rewriting',async()=>{
 const f=await backupFixture(),files=await import('../main/library/files.js'),publish=files.publishDatabase,file=path.join(f.base,'lost-reply.zip'),choice=await f.service.chooseTransfer('backup',{file}),id=randomUUID();const spy=vi.spyOn(files,'publishDatabase').mockImplementation((source,target)=>{publish(source,target);if(target===file)throw Error('lost publication acknowledgement');});try{await f.service.startTransfer(id,choice.selectionId,f.source);expect(await finished(f.service,id)).toMatchObject({phase:'succeeded',result:{backupId:id}});await verifyZip(file,{...f.manifest,backupId:id,createdAt:(await checkZip(file,control)).manifest.createdAt},control);expect(rows(f.f.root)).toEqual(f.baseline);}finally{spy.mockRestore();f.service.close();}
});

test('restore cancellation and publication failure retain the source, pointer and invalid incomplete target',async()=>{
 const f=await backupFixture();try{
 const cancelled=path.join(f.base,'cancel-target');mkdirSync(cancelled);const choice=await f.service.chooseTransfer('restore',{file:f.file,directory:cancelled}),id=randomUUID();await f.service.startTransfer(id,choice.selectionId,f.source);expect(f.service.cancelTransfer(id)).toBe('requested');expect(await finished(f.service,id)).toMatchObject({phase:'cancelled'});expect(existsSync(path.join(cancelled,'library.sqlite'))).toBe(false);
 const target=path.join(f.base,'publish-denied');mkdirSync(target);const selected=await f.service.chooseTransfer('restore',{file:f.file,directory:target}),next=randomUUID(),files=await import('../main/library/files.js');const spy=vi.spyOn(files,'publishDatabase').mockImplementation(()=>{throw Error('publish denied');});try{await f.service.startTransfer(next,selected.selectionId,f.source);expect(await finished(f.service,next)).toMatchObject({phase:'failed'});}finally{spy.mockRestore();}
 expect(existsSync(path.join(target,'library.sqlite'))).toBe(false);await expect(f.service.inspect(target)).rejects.toThrow();expect(rows(f.f.root)).toEqual(f.baseline);expect(await resourceHashes(f.f.root)).toEqual(f.hashes);expect(readFileSync(path.join(f.profile,'active-library.json'),'utf8')).toBe(f.pointer);expect(f.service.current()).toEqual(f.ready);
 }finally{f.service.close();}
});
test('actual image decoding prevents freeze; an unused completed image candidate does not block backup',async()=>{
 const f=await backupFixture(),file=path.join(f.base,'after-stage.zip'),choice=await f.service.chooseTransfer('backup',{file}),image=f.hashes.find(item=>item.path.includes('page-images'))!;try{
 const stage=f.service.stagePageImage(f.ready.session,f.pageId,path.join(f.f.root,image.path));await expect(f.service.startTransfer(randomUUID(),choice.selectionId,f.source)).rejects.toThrow('busy');await stage;
 const id=randomUUID();await f.service.startTransfer(id,choice.selectionId,f.source);expect(await finished(f.service,id)).toMatchObject({phase:'succeeded'});expect(rows(f.f.root)).toEqual(f.baseline);
 }finally{f.service.close();}
});
test('committed migration with unavailable target enters repair on restart and never resumes old writes',async()=>{
 const {profile,target,service,ready}=await setup(),choice=await service.chooseTransfer('migrate',{directory:target}),id=randomUUID(),write=ActivePointer.prototype.write;const spy=vi.spyOn(ActivePointer.prototype,'write').mockImplementation(function(this:ActivePointer,pointer){write.call(this,pointer);throw Error('acknowledgement lost after commit');});try{
 await service.startTransfer(id,choice.selectionId,{session:ready.session,revision:ready.revision});expect(await finished(service,id)).toMatchObject({phase:'failed',code:'outcome-unknown'});expect(()=>service.get(ready.session)).toThrow('busy');spy.mockRestore();service.close();
 // Windows holds the candidate database open during pointer publication. Simulate a disk
 // becoming unavailable between sessions, after the file handle has closed.
 const unavailable=target+'-unavailable';
 expect(path.dirname(target)).toBe(path.resolve('artifacts'));
 expect(path.dirname(unavailable)).toBe(path.resolve('artifacts'));
 renameSync(target,unavailable);
 const restarted=new LibraryService(profile);expect(await restarted.start()).toMatchObject({kind:'repair-required'});expect(new ActivePointer(profile).read()?.directory).toBe(target);restarted.close();
 }finally{spy.mockRestore();service.close();}
});

test('transfer resource proofs cannot replace domain digests or authorize changed files',async()=>{
 const f=await backupFixture();f.service.close();const proof=new Map(f.hashes.map(file=>{const info=statSync(path.join(f.f.root,file.path));return [file.path,{bytes:info.size,sha256:file.sha256,ino:info.ino,mtimeMs:info.mtimeMs}];}));
 const opened=LibraryStore.open(f.f.root,f.ready.libraryId,false,true,proof);opened.close();const original=f.hashes.find(file=>file.path.includes('/original.'))!;
 const wrong=new Map(proof);wrong.set(original.path,{...proof.get(original.path)!,sha256:'0'.repeat(64)});expect(()=>LibraryStore.open(f.f.root,f.ready.libraryId,false,true,wrong)).toThrow('corrupt');
 const stale=new Map(proof);stale.set(original.path,{...proof.get(original.path)!,mtimeMs:proof.get(original.path)!.mtimeMs-1});expect(()=>LibraryStore.open(f.f.root,f.ready.libraryId,false,true,stale)).toThrow('corrupt');
});

test('ZIP DOS directory/reparse flags on an apparent manifest file are rejected before extraction',async()=>{
 const f=await backupFixture();try{for(const attribute of [0x10,0x400]){const bytes=Buffer.from(readFileSync(f.file)),central=bytes.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));expect(central).toBeGreaterThan(0);bytes.writeUInt32LE((bytes.readUInt32LE(central+38)|attribute)>>>0,central+38);const file=path.join(f.base,'dos-'+attribute+'.zip');writeFileSync(file,bytes);await expect(checkZip(file,control)).rejects.toThrow('invalid-backup');}}finally{f.service.close();}
});

test('actual storage boundary rejects a double-dot-prefix child of a declared sync root before OS probing',async()=>{
 const root=mkdtempSync(path.resolve('artifacts/s6-sync-root-')),child=path.join(root,'..notes');mkdirSync(child);const files=await vi.importActual<typeof import('../main/library/files.js')>('../main/library/files.js');await expect(files.inspectStorageDirectory(child,true,[root])).rejects.toThrow('synced');
});

test('stream hashing binds the initial file size and ZIP writing stops when changed input exceeds admitted output',async()=>{
 const root=mkdtempSync(path.resolve('artifacts/s6-growth-')),file=path.join(root,'growing');writeFileSync(file,Buffer.alloc(131072));let changed=false;const transfer=await import('../main/library/transfers.js');await expect(transfer.digestFile(file,{check:()=>{if(!changed){changed=true;appendFileSync(file,Buffer.alloc(1048576));}},step:()=>{}})).rejects.toThrow('directory-changed');
 const database=path.join(root,'library.sqlite'),target=path.join(root,'partial.zip');writeFileSync(database,Buffer.alloc(262144));const manifest:BackupManifest={backupFormatVersion:1,backupId:randomUUID(),applicationVersion:'0.1.0',databaseFormatVersion:5,sourceLibraryId:randomUUID(),revision:0,createdAt:new Date().toISOString(),files:[{path:'library.sqlite',bytes:4,sha256:createHash('sha256').update('orig').digest('hex')}]};await expect(writeZip(root,manifest,target,control,database)).rejects.toThrow('directory-changed');expect(statSync(target).size).toBeLessThan(statSync(database).size);
});

test('cancelling an active ZIP stream settles output before the operation returns',async()=>{
 const root=mkdtempSync(path.resolve('artifacts/s6-zip-cancel-')),database=path.join(root,'library.sqlite'),target=path.join(root,'cancelled.partial');writeFileSync(database,Buffer.alloc(8*1048576,17));
 const manifest:BackupManifest={backupFormatVersion:1,backupId:randomUUID(),applicationVersion:'0.1.0',databaseFormatVersion:5,sourceLibraryId:randomUUID(),revision:0,createdAt:new Date().toISOString(),files:[{path:'library.sqlite',bytes:statSync(database).size,sha256:createHash('sha256').update(readFileSync(database)).digest('hex')}]};let interrupted=false;
 await expect(writeZip(root,manifest,target,{check:()=>{if(existsSync(target)&&statSync(target).size>=65536){interrupted=true;throw new Error('cancel-stream');}},step:()=>{}},database)).rejects.toThrow('cancel-stream');expect(interrupted).toBe(true);const size=statSync(target).size;await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));expect(statSync(target).size).toBe(size);expect(size).toBeLessThan(statSync(database).size);
});

test('ZIP checks and cancelled extraction settle only after the real input descriptor closes',async()=>{
 const f=await backupFixture();f.service.close();let opened:{closed:boolean;done:Promise<void>}|undefined;const open=fsPromises.open;
 const spy=vi.spyOn(fsPromises,'open').mockImplementation(async(...args)=>{const file=await open(...args),close=file.close.bind(file);let complete!:()=>void;const record={closed:false,done:new Promise<void>(resolve=>{complete=resolve;})};opened=record;file.close=async()=>{await close();record.closed=true;complete();};return file;});
 try{
  await checkZip(f.file,control);expect(opened!.closed).toBe(true);
  await verifyZip(f.file,f.manifest,control);expect(opened!.closed).toBe(true);
  const target=path.join(f.base,'read-cancelled');mkdirSync(target);const transfer=await import('../main/library/transfers.js');
  await expect(transfer.extractZip(f.file,target,f.manifest,{check:()=>{const database=path.join(target,'library.sqlite');if(existsSync(database)&&statSync(database).size>0)throw Error('cancel-extraction');},step:()=>{}})).rejects.toThrow('cancel-extraction');expect(opened!.closed).toBe(true);expect(existsSync(path.join(target,'library.sqlite'))).toBe(true);
 }finally{spy.mockRestore();await opened?.done;f.service.close();}
});

test('ZIP close failure rejects the operation instead of reporting completion or emitting an uncaught error',async()=>{
 const f=await backupFixture();f.service.close();const open=fsPromises.open;
 // Release the real descriptor, then reject its close Promise at the filesystem boundary.
 const spy=vi.spyOn(fsPromises,'open').mockImplementationOnce(async(...args)=>{const file=await open(...args),close=file.close.bind(file);file.close=async()=>{await close();throw new Error('close-failed');};return file;});
 try{await expect(checkZip(f.file,control)).rejects.toThrow('close-failed');}finally{spy.mockRestore();f.service.close();}
});

test('restore reaches a failed terminal and releases the source freeze for read, close, and combined ZIP faults',async()=>{
 const f=await backupFixture(),bytes=Buffer.from(readFileSync(f.file)),central=bytes.lastIndexOf(Buffer.from([0x50,0x4b,0x01,0x02]));expect(central).toBeGreaterThan(0);bytes.writeUInt32LE(0,central);const broken=path.join(f.base,'broken-central.zip');writeFileSync(broken,bytes);
 try{for(const mode of ['read','close','combined']){
  const target=path.join(f.base,'fault-'+mode);mkdirSync(target);const choice=await f.service.chooseTransfer('restore',{file:mode==='close'?f.file:broken,directory:target}),id=randomUUID();let completed!:()=>void;const closed=new Promise<void>(resolve=>{completed=resolve;}),open=fsPromises.open;let released=false;
  const spy=vi.spyOn(fsPromises,'open').mockImplementationOnce(async(...args)=>{const file=await open(...args),close=file.close.bind(file);file.close=async()=>{await close();released=true;completed();if(mode!=='read')throw new Error('close-failed');};return file;});
  try{await f.service.startTransfer(id,choice.selectionId,f.source);await closed;await tick();await tick();expect(released,mode).toBe(true);expect(f.service.getTransfer(id),mode).toMatchObject({phase:'failed',code:'io-failed'});expect(f.service.get(f.ready.session)).toEqual(f.ready);expect(readdirSync(target)).toEqual([]);expect(readFileSync(path.join(f.profile,'active-library.json'),'utf8')).toBe(f.pointer);}finally{spy.mockRestore();}
 }expect(rows(f.f.root)).toEqual(f.baseline);expect(await resourceHashes(f.f.root)).toEqual(f.hashes);}finally{f.service.close();}
});

test('ZIP initialization faults close the owned handle once and preserve both read and close errors',async()=>{
 const f=await backupFixture();f.service.close();const invalid=path.join(f.base,'not-a-zip');writeFileSync(invalid,'invalid');const open=fsPromises.open;
 try{for(const mode of ['invalid','read','read-close']){
  let released=false,calls=0;const spy=vi.spyOn(fsPromises,'open').mockImplementationOnce(async(...args)=>{const file=await open(...args),close=file.close.bind(file);if(mode!=='invalid')file.read=(async()=>{throw new Error('read-failed');}) as typeof file.read;file.close=async()=>{calls++;await close();released=true;if(mode==='read-close')throw new Error('close-failed');};return file;});
  try{const error=await checkZip(mode==='invalid'?invalid:f.file,control).then(()=>{throw Error('unexpected success');},error=>error);expect(released,mode).toBe(true);expect(calls,mode).toBe(1);if(mode==='read-close'){expect(error).toBeInstanceOf(AggregateError);expect(error.errors.map((e:Error)=>e.message)).toEqual(['read-failed','close-failed']);}else expect(error.message).toBe('invalid-backup');}finally{spy.mockRestore();}
 }}finally{f.service.close();}
});

test('restore remains running until actual close completes, then reports combined failure and unfreezes',async()=>{
 const f=await backupFixture(),bytes=Buffer.from(readFileSync(f.file)),central=bytes.lastIndexOf(Buffer.from([0x50,0x4b,0x01,0x02]));bytes.writeUInt32LE(0,central);const broken=path.join(f.base,'gated-close.zip'),target=path.join(f.base,'gated-target');writeFileSync(broken,bytes);mkdirSync(target);const choice=await f.service.chooseTransfer('restore',{file:broken,directory:target}),id=randomUUID(),open=fsPromises.open;
 let entered!:()=>void,release!:()=>void,calls=0,closed=false;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 const spy=vi.spyOn(fsPromises,'open').mockImplementationOnce(async(...args)=>{const file=await open(...args),close=file.close.bind(file);file.close=async()=>{calls++;entered();await gate;await close();closed=true;throw new Error('close-failed');};return file;});
 try{await f.service.startTransfer(id,choice.selectionId,f.source);await started;expect(closed).toBe(false);expect(f.service.getTransfer(id)).toMatchObject({phase:'running'});expect(()=>f.service.get(f.ready.session)).toThrow('busy');release();expect(await finished(f.service,id)).toMatchObject({phase:'failed',code:'io-failed'});expect(closed).toBe(true);expect(calls).toBe(1);expect(f.service.get(f.ready.session)).toEqual(f.ready);expect(readdirSync(target)).toEqual([]);expect(readFileSync(path.join(f.profile,'active-library.json'),'utf8')).toBe(f.pointer);}finally{release();spy.mockRestore();f.service.close();}
});

test('format 7 ZIP and migration carry only the currently referenced cover and preserve its bytes',async()=>{
 const {f,profile,target,service,ready}=await setup();
 try{
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==','base64');
  const sourceFile=path.join(profile,'custom.png');writeFileSync(sourceFile,png);
  await service.changeBookCover(ready.session,f.bookId,ready.revision,sourceFile);
  const source={session:ready.session,revision:service.current().revision};
  const cover='resources/covers/'+createHash('sha256').update(png).digest('hex')+'.png';
  const orphan='resources/covers/'+'d'.repeat(64)+'.png';writeFileSync(path.join(f.root,orphan),'obsolete cover');
  const archive=path.join(profile,'cover.zip'),choice=await service.chooseTransfer('backup',{file:archive}),backupId=randomUUID();
  await service.startTransfer(backupId,choice.selectionId,source);expect(await finished(service,backupId)).toMatchObject({phase:'succeeded'});
  const {manifest}=await checkZip(archive,control);expect(manifest.databaseFormatVersion).toBe(8);
  expect(manifest.files.filter(file=>file.path.startsWith('resources/covers/')).map(f=>f.path)).toEqual([cover]);
  const restored=mkdtempSync(path.resolve('artifacts/restored-cover-')),restoreChoice=await service.chooseTransfer('restore',{file:archive,directory:restored}),restoreId=randomUUID();
  await service.startTransfer(restoreId,restoreChoice.selectionId,source);expect(await finished(service,restoreId)).toMatchObject({phase:'succeeded'});
  const move=await service.chooseTransfer('migrate',{directory:target}),moveId=randomUUID();
  await service.startTransfer(moveId,move.selectionId,source);expect(await finished(service,moveId)).toMatchObject({phase:'succeeded'});
  for(const directory of [restored,target]){expect(readFileSync(path.join(directory,cover))).toEqual(png);expect(existsSync(path.join(directory,orphan))).toBe(false);const copy=LibraryStore.open(directory);try{expect(copy.coverPaths()).toEqual(new Set([cover.slice(10)]));}finally{copy.close();}}
  expect(existsSync(path.join(f.root,orphan))).toBe(true);
  writeFileSync(path.join(target,cover),'damaged');expect(()=>LibraryStore.open(target)).toThrow('corrupt');
  const badFile=path.join(profile,'damaged.zip'),bad=await service.chooseTransfer('backup',{file:badFile}),badId=randomUUID(),current=service.current();
  await service.startTransfer(badId,bad.selectionId,{session:current.session,revision:current.revision});expect(await finished(service,badId)).toMatchObject({phase:'failed'});expect(existsSync(badFile)).toBe(false);
 }finally{service.close();}
},30000);

test.each([5,6,7] as const)('restore checks the original format %i database and rejects a mismatched archive version',async historicalFormat=>{
 const f=await backupFixture(historicalFormat);
 try{
  const legacyPath=path.join(f.base,'legacy.sqlite');
  const bytes=readFileSync(legacyPath),database={path:'library.sqlite',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  const files=f.manifest.files.map(e=>e.path==='library.sqlite'?database:e);
  const parts=files.map(e=>({name:e.path,bytes:e.path==='library.sqlite'?bytes:readFileSync(path.join(f.f.root,e.path))}));
  for(const declared of [historicalFormat,8] as const){
   const archive=path.join(f.base,'legacy-declared-'+declared+'.zip'),target=path.join(f.base,'target-'+declared);
   await customZip(archive,{...f.manifest,databaseFormatVersion:declared,files},parts);mkdirSync(target);
   const before=readFileSync(archive),choice=await f.service.chooseTransfer('restore',{file:archive,directory:target}),id=randomUUID();
   await f.service.startTransfer(id,choice.selectionId,f.source);const outcome=await finished(f.service,id);
   if(declared===historicalFormat){
    expect(outcome).toMatchObject({phase:'succeeded'});const after=rows(target);
    for(const table of Object.keys(f.baseline).filter(k=>k!=='library_meta'))expect(after[table]).toEqual(f.baseline[table]);
    const opened=LibraryStore.open(target);try{expect(opened.formatVersion).toBe(8);expect(opened.libraryId).not.toEqual(f.ready.libraryId);expect(opened.getPage(f.pageId).sourceCount).toBe(1);}finally{opened.close();}
    expect(await resourceHashes(target)).toEqual(f.hashes);
   }else{expect(outcome).toMatchObject({phase:'failed'});expect(existsSync(path.join(target,'library.sqlite'))).toBe(false);}
   expect(readFileSync(archive)).toEqual(before);expect(f.service.current()).toEqual(f.ready);
  }
 }finally{f.service.close();}
},45000);
