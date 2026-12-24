import { test, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { LibraryStore } from '../main/library/store.js';
import { LibraryService } from '../main/library/service.js';
import { spawnSync } from 'node:child_process';
mkdirSync('artifacts',{recursive:true});
const temp = () => mkdtempSync(path.resolve('artifacts/failure-'));
function library() { const root=temp();const store=LibraryStore.create(root);const state=store.read();store.close();return {root,state,file:path.join(root,'library.sqlite')}; }
test.each([
 ['version', (db: Database.Database)=>db.pragma('user_version=9'), 'unsupported-version'],
 ['missing row', (db: Database.Database)=>db.exec('DELETE FROM workspace_state'), 'corrupt'],
 ['bad UUID', (db: Database.Database)=>db.prepare('UPDATE library_meta SET library_id=?').run('x'.repeat(36)), 'corrupt'],
 ['unknown field', (db: Database.Database)=>db.prepare('UPDATE workspace_state SET snapshot_json=?').run('{"unknown":true}'), 'corrupt'],
 ['extra table', (db: Database.Database)=>db.exec('CREATE TABLE extra (value TEXT)'), 'corrupt'],
])('rejects %s without repairing or rewriting it', (_name, damage, code) => {
 const {root,file}=library();const db=new Database(file);damage(db);db.close();
 const before=readFileSync(file);expect(()=>LibraryStore.open(root)).toThrow(code);expect(readFileSync(file)).toEqual(before);
});
test('missing and unrelated databases are never created or replaced',()=>{
 const root=temp();expect(()=>LibraryStore.open(root)).toThrow();expect(existsSync(path.join(root,'library.sqlite'))).toBe(false);
 writeFileSync(path.join(root,'keep'),'keep');expect(()=>LibraryStore.create(root)).toThrow('unrelated-content');
 expect(readFileSync(path.join(root,'keep'),'utf8')).toBe('keep');
});
test('real lock and SQLite page limit preserve prior committed state',()=>{
 const {root,file,state}=library();const store=LibraryStore.open(root),other=new Database(file);
 other.exec('BEGIN IMMEDIATE');expect(()=>store.save(state.libraryId,0,state.snapshot)).toThrow('locked');other.exec('ROLLBACK');
 expect(store.read()).toEqual(state);store.close();
 // Force SQLITE_FULL using SQLite's real page limit, not a mocked save.
 const pages=other.pragma('page_count',{simple:true});other.pragma('max_page_count='+pages);
 expect(()=>other.transaction(()=>other.prepare('UPDATE workspace_state SET snapshot_json=?').run(JSON.stringify({payload:'x'.repeat(100000)}))).immediate()).toThrow('full');
 other.close();const reopened=LibraryStore.open(root);expect(reopened.read()).toEqual(state);reopened.close();
},15000);
test.each([false,true])('process exit commit=%s recovers valid workspace',committed=>{
 const {root,file,state}=library();
 const source=`const Database=require('better-sqlite3');const db=new Database(process.argv[1]);db.pragma('synchronous=EXTRA');db.exec('BEGIN IMMEDIATE');db.prepare('UPDATE workspace_state SET revision=revision+1').run();if(process.argv[2]==='true')db.exec('COMMIT');process.exit(73);`;
 const child=spawnSync(process.execPath,['-e',source,file,String(committed)],{cwd:process.cwd()});
 expect(child.status).toBe(73);
 const reopened=LibraryStore.open(root);expect(reopened.read().revision).toBe(committed?1:0);expect(reopened.read().snapshot).toEqual(state.snapshot);reopened.close();
});
test('pointer failure permits reading and saving with a persistent warning',async()=>{
 const profile=temp(),root=temp();
 mkdirSync(path.join(profile,'active-library.json'));
 const service=new LibraryService(profile);
 try {
  const ready=await service.activate(root,'create');
  expect(ready.startupLocationSaved).toBe(false);
  let current=ready;
  for(const width of [300,420,350]){
   current.snapshot.readerPanels.outlineWidth=width;
   const saved=service.save(current.session,current.revision,current.snapshot);
   expect(saved.startupLocationSaved).toBe(false);
   expect(saved.revision).toBe(current.revision+1);
   service.close();
   current=await service.activate(root,'open');
   expect(current.startupLocationSaved).toBe(false);
   expect(current.snapshot.readerPanels.outlineWidth).toBe(width);
   expect(current.revision).toBe(saved.revision);
  }
 } finally {service.close();}
},20000);

test('switching real libraries rejects the old session and restores each workspace',async()=>{
 const service=new LibraryService(temp()),a=temp(),b=temp();
 try {
  const first=await service.activate(a,'create');
  first.snapshot.readerPanels.outlineWidth=350;
  service.save(first.session,first.revision,first.snapshot);
  const second=await service.activate(b,'create');
  expect(second.libraryId).not.toBe(first.libraryId);
  expect(second.snapshot.readerPanels.outlineWidth).toBe(264);
  expect(()=>service.save(first.session,1,first.snapshot)).toThrow('stale-session');
  const restored=await service.activate(a,'open');
  expect(restored.snapshot.readerPanels.outlineWidth).toBe(350);
  expect(restored.revision).toBe(1);
 } finally { service.close(); }
},30000);

test('SQLite recovers a hot journal after dirty pages reached the file',()=>{
 const {root,file,state}=library();
 const source=`const Database=require('better-sqlite3');const db=new Database(process.argv[1]);db.pragma('synchronous=EXTRA');db.pragma('cache_size=1');db.exec('BEGIN IMMEDIATE');db.prepare('UPDATE workspace_state SET snapshot_json=?').run(JSON.stringify({unfinished:'x'.repeat(200000)}));process.exit(73);`;
 const child=spawnSync(process.execPath,['-e',source,file],{cwd:process.cwd()});expect(child.status).toBe(73);
 expect(existsSync(file+'-journal')).toBe(true);
 const reopened=LibraryStore.open(root);expect(reopened.read()).toEqual(state);reopened.close();
});
