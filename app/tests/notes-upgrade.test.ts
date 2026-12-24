import {format6Fixture} from './notes-fixture.js';
import {test,expect,vi} from 'vitest';
import Database from 'better-sqlite3';
import {mkdirSync,mkdtempSync,readFileSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {LibraryStore} from '../main/library/store.js';
import {initialWorkspace} from '../shared/workspace.js';
mkdirSync('artifacts',{recursive:true});
export function legacyNotesFixture(version=3) {
  const root=mkdtempSync(path.resolve('artifacts/notes-upgrade-')),db=new Database(path.join(root,'library.sqlite'));
  db.exec(readFileSync('main/library/migrations/0001-initialize-library.sql','utf8'));
  db.prepare('INSERT INTO library_meta VALUES(1,?)').run('12345678-1234-4234-9234-123456789abc');
  db.prepare('INSERT INTO workspace_state VALUES(1,19,?)').run(JSON.stringify(initialWorkspace()));
  if(version>=2)db.exec(readFileSync('main/library/migrations/0002-import-books.sql','utf8'));
  if(version>=3){db.exec(readFileSync('main/library/migrations/0003-reader-state.sql','utf8'));db.exec("UPDATE reader_settings SET theme='dark',font_size=22");}
  db.close();return root;
}
test.each([1,2,3])('format %i upgrades atomically to thirteen tables and preserves source state',async version=>{
  const root=legacyNotesFixture(version);
  expect(()=>LibraryStore.open(root)).toThrow('upgrade-required');
  await LibraryStore.upgrade(root);
  const opened=LibraryStore.open(root);expect(opened.read().revision).toBe(19);opened.close();
  const db=new Database(path.join(root,'library.sqlite'),{readonly:true});
  expect(db.pragma('user_version',{simple:true})).toBe(8);
  expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()).toHaveLength(16);
  expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND name NOT LIKE 'sqlite_%'").all()).toEqual([{name:'reading_notes_book_id'},{name:'note_pages_created_order'},{name:'note_page_links_page_note'}]);
  expect(db.prepare('SELECT * FROM note_settings').all()).toEqual([{singleton:1,last_marker_color:'yellow'}]);
  expect(db.prepare('SELECT theme,font_size FROM reader_settings').get()).toEqual({theme:version===3?'dark':'light',font_size:version===3?22:16});db.close();
  await LibraryStore.upgrade(root);expect(readdirSync(path.join(root,'.pending'),{withFileTypes:true}).filter(e=>e.isDirectory())).toHaveLength(1);
});

test.each(['reading_notes','reading_notes_book_id','note_thoughts','note_settings','default','version'])('upgrade fault after %s restores source format and all original rows',async point=>{
 const root=legacyNotesFixture(3),exec=Database.prototype.exec;
 const spy=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){
  if(sql.includes('CREATE TABLE reading_notes')){
   const statements=sql.split(';').filter(s=>s.trim());
   const index=point==='default'?statements.findIndex(s=>s.includes('INSERT INTO')):point==='version'?statements.length-1:statements.findIndex(s=>s.includes('CREATE '+(point==='reading_notes_book_id'?'INDEX':'TABLE')+' '+point+' '));
   exec.call(this,statements.slice(0,index+1).join(';')+';');throw Error('upgrade-injected');
  }return exec.call(this,sql);
 });
 try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('upgrade-injected');}finally{spy.mockRestore();}
 const db=new Database(path.join(root,'library.sqlite'));expect(db.pragma('user_version',{simple:true})).toBe(3);expect(db.prepare('SELECT revision FROM workspace_state').get()).toEqual({revision:19});expect(db.prepare("SELECT theme FROM reader_settings").get()).toEqual({theme:'dark'});expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()).toHaveLength(7);db.close();
 await LibraryStore.upgrade(root);
});
test('target default validation failure rolls back a structurally valid but wrong migration',async()=>{
 const root=legacyNotesFixture(2),exec=Database.prototype.exec;
 const spy=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){return exec.call(this,sql.includes('CREATE TABLE reading_notes')?sql.replace("VALUES (1, 'yellow')","VALUES (1, 'blue')"):sql);});
 try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('corrupt');}finally{spy.mockRestore();}
 const db=new Database(path.join(root,'library.sqlite'));expect(db.pragma('user_version',{simple:true})).toBe(2);db.close();
});
test.each(['backup','source'])('changed %s rows during backup prevent DDL',async target=>{
 const root=legacyNotesFixture(3),backup=Database.prototype.backup;
 const spy=vi.spyOn(Database.prototype,'backup').mockImplementation(async function(this:Database.Database,file:string,options){
  const result=await backup.call(this,file,options);
  const db=new Database(target==='backup'?file:path.join(root,'library.sqlite'));db.exec("UPDATE reader_settings SET theme='eye'");db.close();return result;
 });
 try{await expect(LibraryStore.upgrade(root)).rejects.toThrow('corrupt');}finally{spy.mockRestore();}
 const db=new Database(path.join(root,'library.sqlite'));expect(db.pragma('user_version',{simple:true})).toBe(3);db.close();
});
test('format 3 preserves content, original resources, bookmark, position and settings',async()=>{
 const {store,root,bookId,p}=format6Fixture();
 const reader=store.getReader(bookId);store.saveReader(bookId,0,{position:p(2),settings:{...reader.settings,theme:'eye'}});store.addBookmark(bookId,1,p(3),'位置');
 const before=store.getReader(bookId),book=store.getBook(bookId);store.close();
 const db=new Database(path.join(root,'library.sqlite'));db.exec('DROP TABLE book_presentation; DROP TABLE page_images; DROP TABLE note_page_links; DROP TABLE note_pages; DROP TABLE note_thoughts; DROP TABLE reading_notes; DROP TABLE note_settings; PRAGMA user_version=3');db.close();
 await LibraryStore.upgrade(root);
 const opened=LibraryStore.open(root);expect(opened.getReader(bookId)).toEqual(before);expect(opened.getBook(bookId)).toEqual(book);opened.close();
});


test('upgrade preview identifies source without migration or backup and rejects identity change',async()=>{
 const {LibraryService}=await import('../main/library/service.js');
 const root=legacyNotesFixture(),service=new LibraryService(mkdtempSync(path.resolve('artifacts/upgrade-profile-'))),before=readFileSync(path.join(root,'library.sqlite'));
 const info=await service.upgradeInfo(root);
 expect(info).toEqual({directory:root,libraryId:'12345678-1234-4234-9234-123456789abc',sourceVersion:3,targetVersion:8});
 expect(readFileSync(path.join(root,'library.sqlite'))).toEqual(before);expect(readdirSync(root)).toEqual(['library.sqlite']);
 const db=new Database(path.join(root,'library.sqlite'));db.prepare('UPDATE library_meta SET library_id=?').run('12345678-1234-4234-9234-123456789abd');db.close();
 await expect(LibraryStore.upgrade(root,info.libraryId)).rejects.toThrow('identity-mismatch');
 service.close();
});
