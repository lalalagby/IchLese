import {test,expect,vi} from 'vitest';
import Database from 'better-sqlite3';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {LibraryStore} from '../main/library/store.js';
import {format6Fixture} from './notes-fixture.js';
function legacy4(){const f=format6Fixture();f.store.close();const db=new Database(path.join(f.root,'library.sqlite'));db.exec('DROP TABLE book_presentation; DROP TABLE page_images; DROP TABLE note_page_links; DROP TABLE note_pages; PRAGMA user_version=4');db.close();return f.root;}
async function loseUpgradeResponse(root:string){
 const probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;let fired=false;
 const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(this.source==='COMMIT'&&!fired){const check=new Database(path.join(root,'library.sqlite'),{readonly:true});const target=check.pragma('user_version',{simple:true})===8;check.close();if(target){fired=true;throw Error('upgrade-response-lost');}}return result;});
 try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('upgrade-response-lost');}finally{spy.mockRestore();probe.close();}
}
test('unknown upgrade recovery requires source rows, not only matching version and library identity',async()=>{
 const root=legacy4();await loseUpgradeResponse(root);const db=new Database(path.join(root,'library.sqlite'));db.exec('UPDATE workspace_state SET revision=revision+1');db.close();expect(()=>LibraryStore.open(root)).toThrow('corrupt');
});
test('unknown upgrade recovery refuses damaged persisted comparison evidence',async()=>{
 const root=legacy4();await loseUpgradeResponse(root);const stage=readdirSync(path.join(root,'.pending')).find(n=>n!=='upgrade-recovery.json')!;writeFileSync(path.join(root,'.pending',stage,'before-upgrade-manifest.json'),'{}');expect(()=>LibraryStore.open(root)).toThrow('corrupt');
});

test.each(['note_pages','note_pages_created_order','note_page_links','note_page_links_page_note','page_images','version'])('format5 migration failure at %s rolls back to full source4',async point=>{
 const root=legacy4(),before=new Database(path.join(root,'library.sqlite')),identity=before.prepare('SELECT * FROM library_meta').all(),workspace=before.prepare('SELECT * FROM workspace_state').all();before.close();const exec=Database.prototype.exec;
 const spy=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){if(sql.includes('CREATE TABLE note_pages')){const statements=sql.split(';').filter(s=>s.trim()),index=point==='version'?statements.length-1:statements.findIndex(s=>new RegExp('CREATE (?:TABLE|INDEX) '+point+'[ (]').test(s));exec.call(this,statements.slice(0,index+1).join(';')+';');throw Error('format5-injected');}return exec.call(this,sql);});
 try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('format5-injected');}finally{spy.mockRestore();}
 const check=new Database(path.join(root,'library.sqlite'));expect(check.pragma('user_version',{simple:true})).toBe(4);expect(check.prepare('SELECT * FROM library_meta').all()).toEqual(identity);expect(check.prepare('SELECT * FROM workspace_state').all()).toEqual(workspace);expect(check.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()).toHaveLength(10);check.close();
 await LibraryStore.upgrade(root);const current=LibraryStore.open(root);current.close();
});

test('post-COMMIT target verification failure reports committed-but-unavailable and preserves recoverable format7',async()=>{
 const root=legacy4(),probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run,prepare=Database.prototype.prepare;let committed=false,failed=false;
 const commit=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(this.source==='COMMIT'){const check=new Database(path.join(root,'library.sqlite'),{readonly:true});committed=check.pragma('user_version',{simple:true})===8;check.close();}return result;});
 const verify=vi.spyOn(Database.prototype,'prepare').mockImplementation(function(this:Database.Database,sql:string){if(committed&&!failed&&sql.startsWith('SELECT type,name,sql FROM sqlite_schema')){failed=true;throw Error('post-commit-check-injected');}return prepare.call(this,sql);});
 try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('committed-but-unavailable');}finally{verify.mockRestore();commit.mockRestore();probe.close();}
 expect(failed).toBe(true);const check=new Database(path.join(root,'library.sqlite'));expect(check.pragma('user_version',{simple:true})).toBe(8);check.close();const opened=LibraryStore.open(root);opened.close();
});

test.each(['before-commit','after-commit'])('external resource change %s is never claimed to be rolled back with SQL',async mode=>{
 const root=legacy4(),bookDirectory=path.join(root,'resources/books',readdirSync(path.join(root,'resources/books'))[0]),file=path.join(bookDirectory,'original.docx'),original=readFileSync(file),exec=Database.prototype.exec,probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;let changed=false;
 const change=()=>{writeFileSync(file,Buffer.concat([original,Buffer.from('external')]));changed=true;};
 const ddl=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){const result=exec.call(this,sql);if(mode==='before-commit'&&sql.includes('CREATE TABLE note_pages'))change();return result;});
 const commit=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(mode==='after-commit'&&this.source==='COMMIT'&&!changed){const check=new Database(path.join(root,'library.sqlite'),{readonly:true});const target=check.pragma('user_version',{simple:true})===8;check.close();if(target)change();}return result;});
 try{await expect(LibraryStore.upgrade(root)).rejects.toThrow(mode==='before-commit'?'corrupt':'committed-but-unavailable');}finally{ddl.mockRestore();commit.mockRestore();probe.close();}
 expect(changed).toBe(true);expect(readFileSync(file)).not.toEqual(original);const check=new Database(path.join(root,'library.sqlite'));expect(check.pragma('user_version',{simple:true})).toBe(mode==='before-commit'?4:8);check.close();expect(()=>LibraryStore.open(root,undefined,true)).toThrow('corrupt');
});
