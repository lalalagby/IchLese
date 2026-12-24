import { test, expect,vi } from 'vitest';
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, readFileSync,cpSync,readdirSync } from 'node:fs';
import {spawnSync} from 'node:child_process';
import {ImportService} from '../main/library/imports.js';
import path from 'node:path';
import { LibraryStore } from '../main/library/store.js';
import { initialWorkspace } from '../shared/workspace.js';

mkdirSync('artifacts', {recursive:true});
test('format 2 upgrades explicitly to reader format without changing the saved workspace', async () => {
  const root=mkdtempSync(path.resolve('artifacts/reader-upgrade-'));
  const db=new Database(path.join(root,'library.sqlite'));
  db.exec(readFileSync('main/library/migrations/0001-initialize-library.sql','utf8'));
  db.exec(readFileSync('main/library/migrations/0002-import-books.sql','utf8'));
  const id='12345678-1234-4234-9234-123456789abc', snapshot=initialWorkspace();
  db.prepare('INSERT INTO library_meta VALUES(1,?)').run(id);
  db.prepare('INSERT INTO workspace_state VALUES(1,7,?)').run(JSON.stringify(snapshot));db.close();
  expect(()=>LibraryStore.open(root)).toThrow('upgrade-required');
  await LibraryStore.upgrade(root,id);
  const store=LibraryStore.open(root);expect(store.read()).toEqual({libraryId:id,revision:7,snapshot});store.close();
  const check=new Database(path.join(root,'library.sqlite'),{readonly:true});
  expect(check.pragma('user_version',{simple:true})).toBe(8);
  expect(check.prepare('SELECT mode,font_size,line_height FROM reader_settings').get()).toEqual({mode:'scrolling',font_size:16,line_height:1.8});
  expect(check.prepare('SELECT count(*) AS n FROM reading_positions').get()).toEqual({n:0});
  check.close();
});

function legacy() {
  const root=mkdtempSync(path.resolve('artifacts/reader-legacy-')),file=path.join(root,'library.sqlite'),db=new Database(file);
  db.exec(readFileSync('main/library/migrations/0001-initialize-library.sql','utf8'));
  db.exec(readFileSync('main/library/migrations/0002-import-books.sql','utf8'));
  db.prepare('INSERT INTO library_meta VALUES(1,?)').run('12345678-1234-4234-9234-123456789abc');
  db.prepare('INSERT INTO workspace_state VALUES(1,9,?)').run(JSON.stringify(initialWorkspace()));db.close();return {root,file};
}
test.each(['first-table','before-default','after-default'])('format 2 rollback on %s preserves all four tables and revision',async stage=>{
  const {root,file}=legacy(),original=Database.prototype.exec;
  const spy=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){
    if(sql.includes('CREATE TABLE reader_settings')) {
      const partial=stage==='first-table'?sql.split(';')[0]+';':stage==='before-default'?sql.slice(0,sql.indexOf('INSERT INTO reader_settings')):sql;
      original.call(this,partial);throw Error('injected-upgrade-fault');
    }return original.call(this,sql);
  });
  try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('injected-upgrade-fault');}finally{spy.mockRestore();}
  const check=new Database(file,{readonly:true});expect(check.pragma('user_version',{simple:true})).toBe(2);expect(check.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table'").get()).toEqual({n:4});check.close();
  await LibraryStore.upgrade(root);const opened=LibraryStore.open(root);expect(opened.read().revision).toBe(9);opened.close();
});
test('backup state mismatch stops before migration',async()=>{
  const {root,file}=legacy(),before=readFileSync(file),backup=Database.prototype.backup;
  const spy=vi.spyOn(Database.prototype,'backup').mockImplementation(async function(this:Database.Database,destination:string,options){
    const result=await backup.call(this,destination,options),copy=new Database(destination);copy.exec('UPDATE workspace_state SET revision=revision+1');copy.close();return result;
  });
  try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('corrupt');}finally{spy.mockRestore();}
  expect(readFileSync(file)).toEqual(before);
});

test('validation failure after migration rolls back the entire upgrade and permits retry',async()=>{
  const {root,file}=legacy(),prepare=Database.prototype.prepare;
  const spy=vi.spyOn(Database.prototype,'prepare').mockImplementation(function(this:Database.Database,sql:string){
    if(sql.startsWith('SELECT type,name,sql FROM sqlite_schema')&&this.pragma('user_version',{simple:true})===8)throw Error('injected-validation-fault');
    return prepare.call(this,sql);
  });
  try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('injected-validation-fault');}finally{spy.mockRestore();}
  const check=new Database(file,{readonly:true});expect(check.pragma('user_version',{simple:true})).toBe(2);expect(check.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table'").get()).toEqual({n:4});check.close();
  await LibraryStore.upgrade(root);const opened=LibraryStore.open(root);expect(opened.read().revision).toBe(9);opened.close();
});
test.each(['before-commit','after-commit'])('actual upgrade process exit %s leaves a complete recoverable format',mode=>{
  const {root,file}=legacy();
  const source=`import Database from 'better-sqlite3';import {LibraryStore} from './dist-main/main/library/store.js';const original=Database.prototype.exec;Database.prototype.exec=function(sql){const value=original.call(this,sql);if(process.argv[2]==='before-commit'&&sql.includes('CREATE TABLE reader_settings'))process.exit(73);return value;};await LibraryStore.upgrade(process.argv[1]);process.exit(73);`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',source,root,mode],{cwd:process.cwd(),timeout:15000,encoding:'utf8'});
  expect(child.status,child.stderr).toBe(73);const opened=LibraryStore.open(root,undefined,true);expect(opened.read().revision).toBe(9);opened.close();
  const check=new Database(file,{readonly:true});expect(check.pragma('user_version',{simple:true})).toBe(mode==='before-commit'?2:8);check.close();
});
test('format 2 containing real DOCX and PDF keeps all content, resources and backup rows',async()=>{
  const importedRoot=mkdtempSync(path.resolve('artifacts/upgrade-books-')),store=LibraryStore.create(importedRoot),imports=new ImportService(importedRoot,store);
  for(const source of ['../prototype/v1e/corpus_data/structure_truth.docx','../prototype/v1d/corpus_data/clear_two_column.pdf']){const p=await imports.prepare(path.resolve(source));if(p.kind!=='preview')throw Error('preview');imports.confirm(p.token);}
  const books=store.listBooks(),contents=books.map(b=>store.getBook(b.book_id).content);store.close();
  const {root,file}=legacy(),old=new Database(file);
  books.forEach((book,i)=>{old.prepare('INSERT INTO books VALUES(@book_id,@fingerprint,@title,@format,@original_path,@imported_at)').run(book);old.prepare('INSERT INTO book_content VALUES(?,?,1,?)').run(book.book_id,contents[i].identity.content_id,JSON.stringify(contents[i]));});old.close();cpSync(path.join(importedRoot,'resources'),path.join(root,'resources'),{recursive:true});
  const bytes=books.map(b=>readFileSync(path.join(root,'resources',b.original_path)));
  await LibraryStore.upgrade(root);const upgraded=LibraryStore.open(root);expect(upgraded.listBooks()).toEqual(books);
  books.forEach((b,i)=>{expect(upgraded.getBook(b.book_id).content).toEqual(contents[i]);expect(readFileSync(path.join(root,'resources',b.original_path))).toEqual(bytes[i]);});
  const state=upgraded.getReader(books[0].book_id);upgraded.saveReader(books[0].book_id,state.revision,{settings:{...state.settings,theme:'dark'}});upgraded.close();
  await LibraryStore.upgrade(root);const reopened=LibraryStore.open(root);expect(reopened.getReader(books[0].book_id).settings.theme).toBe('dark');reopened.close();
  const pending=path.join(root,'.pending');
  const marker=JSON.parse(readFileSync(path.join(pending,'upgrade-recovery.json'),'utf8'));
  const backups=readdirSync(pending,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name);
  expect(marker.complete).toBe(true);expect(backups).toEqual([marker.stage]);const backup=new Database(path.join(root,'.pending',backups[0],'before-upgrade.sqlite'),{readonly:true});expect(backup.pragma('user_version',{simple:true})).toBe(2);expect(backup.prepare('SELECT * FROM books ORDER BY imported_at DESC,book_id').all()).toEqual(books);backup.close();
},30000);
