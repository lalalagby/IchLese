import {readSavedNotes,savedThoughts} from './paged-assertions.js';
import {test,expect,vi} from 'vitest';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readdirSync,readFileSync,existsSync,copyFileSync,constants} from 'node:fs';
import path from 'node:path';
import {notesFixture,format6Fixture} from './notes-fixture.js';
import {LibraryStore} from '../main/library/store.js';
import * as files from '../main/library/files.js';
test('failed rollback stops connection; reopening recovers original rows',()=>{
 const {root,store,bookId,p}=notesFixture(),probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;
 const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){
  if(this.source==='ROLLBACK')throw Error('rollback-injected');
  const result=run.apply(this,args);if(this.source.startsWith('INSERT INTO reading_notes'))throw Error('write-injected');return result;
 });
 try{expect(()=>store.createNote(0,bookId,randomUUID(),randomUUID(),{start:p(0),end:p(2)},{kind:'marker',marker:{style:'wave',color:'red'}})).toThrow('worker-failed');}finally{spy.mockRestore();probe.close();}
 expect(()=>readSavedNotes(store,bookId)).toThrow();store.close();
 const opened=LibraryStore.open(root);expect(readSavedNotes(opened,bookId)).toMatchObject({workspace:{revision:0},notes:[]});opened.close();
});
test('failure after actual COMMIT is recovered as saved, never described as rolled back',()=>{
 const {store,bookId,p}=notesFixture(),probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;
 const id=randomUUID();let fired=false;
 const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){
  const result=run.apply(this,args);if(this.source==='COMMIT'&&!fired){fired=true;throw Error('response-injected');}return result;
 });
 try{expect(()=>store.createNote(0,bookId,id,randomUUID(),{start:p(0),end:p(2)},{kind:'marker',marker:{style:'wave',color:'red'}})).toThrow('response-injected');}finally{spy.mockRestore();probe.close();}
 expect(readSavedNotes(store,bookId)).toMatchObject({workspace:{revision:1},notes:[{noteId:id}]});store.close();
});
function legacy() {
 const {root,store}=format6Fixture();store.close();const db=new Database(path.join(root,'library.sqlite'));
 db.exec('DROP TABLE book_presentation; DROP TABLE page_images; DROP TABLE note_page_links; DROP TABLE note_pages; DROP TABLE note_thoughts; DROP TABLE reading_notes; DROP TABLE note_settings; PRAGMA user_version=3');db.close();return root;
}
test('upgrade actual COMMIT reader lock retains full format 3 and can be retried',async()=>{
 const root=legacy(),backup=Database.prototype.backup;let lock:Database.Database|undefined;
 const spy=vi.spyOn(Database.prototype,'backup').mockImplementation(async function(this:Database.Database,file:string,options){
  const result=await backup.call(this,file,options);lock=new Database(path.join(root,'library.sqlite'));lock.exec('BEGIN');lock.prepare('SELECT * FROM workspace_state').all();return result;
 });
 try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('locked');}finally{spy.mockRestore();lock?.exec('ROLLBACK');lock?.close();}
 const db=new Database(path.join(root,'library.sqlite'));expect(db.pragma('user_version',{simple:true})).toBe(3);db.close();await LibraryStore.upgrade(root);
},10000);
test.each(['before','after'])('format 3 upgrade process exit %s COMMIT recovers complete format',mode=>{
 const root=legacy();
 const source=`import Database from 'better-sqlite3';import {LibraryStore} from './dist-main/main/library/store.js';const exec=Database.prototype.exec;Database.prototype.exec=function(sql){const r=exec.call(this,sql);if(process.argv[2]==='before'&&sql.includes('CREATE TABLE reading_notes'))process.exit(73);return r;};await LibraryStore.upgrade(process.argv[1]);process.exit(73);`;
 const child=spawnSync(process.execPath,['--input-type=module','-e',source,root,mode],{cwd:process.cwd(),timeout:15000,encoding:'utf8'});
 expect(child.status,child.stderr).toBe(73);const opened=LibraryStore.open(root,undefined,true);expect(opened.listBooks()).toHaveLength(1);opened.close();
 const db=new Database(path.join(root,'library.sqlite'));expect(db.pragma('user_version',{simple:true})).toBe(mode==='before'?3:8);db.close();
});
test.each(['before','after'])('new library publication failure %s publish keeps complete staged or published data',mode=>{
 mkdirSync('artifacts',{recursive:true});const root=mkdtempSync(path.resolve('artifacts/notes-publish-'));let identity='';
 const spy=vi.spyOn(files,'publishDatabase').mockImplementation((source,target)=>{
  const db=new Database(source,{readonly:true});expect(db.pragma('user_version',{simple:true})).toBe(8);identity=(db.prepare('SELECT library_id FROM library_meta').get() as {library_id:string}).library_id;db.close();
  if(mode==='after')copyFileSync(source,target,constants.COPYFILE_EXCL);
  throw Error('publish-injected');
 });
 try{expect(()=>LibraryStore.create(root)).toThrow('publish-injected');}finally{spy.mockRestore();}
 const target=path.join(root,'library.sqlite');expect(existsSync(target)).toBe(mode==='after');
 const directory=mode==='after'?root:path.join(root,'.pending',readdirSync(path.join(root,'.pending'))[0]);
 const opened=LibraryStore.open(directory);expect(opened.libraryId).toBe(identity);expect(readSavedNotes(opened,null).notes).toEqual([]);opened.close();
});
