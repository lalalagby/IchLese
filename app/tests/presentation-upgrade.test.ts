import {randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {expect,test,vi} from 'vitest';
import {LibraryStore} from '../main/library/store.js';
import {digest} from '../main/library/content.js';
import {format6Fixture} from './notes-fixture.js';

function format5() {
 const f=format6Fixture(),noteId=randomUUID(),pageId=randomUUID();
 f.store.createNote(0,f.bookId,noteId,randomUUID(),{start:f.p(0),end:f.p(3)},{kind:'marker',marker:{style:'wave',color:'blue'}});
 f.store.createPage(f.store.read().revision,pageId,{kind:'from-note',noteId});
 const before=f.store.read();f.store.close();
 const db=new Database(path.join(f.root,'library.sqlite'));
 db.exec('DROP TABLE book_presentation; PRAGMA user_version=5');db.close();
 return {...f,noteId,pageId,before};
}

test.each(['before','after','changed-link'])('format 5 upgrade handles failure %s with preserved evidence',async mode=>{
 const f=format5(),database=path.join(f.root,'library.sqlite');
 const exec=Database.prototype.exec,probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;
 const ddl=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){
  const result=exec.call(this,sql);if(mode==='before'&&sql.includes('CREATE TABLE book_presentation'))throw Error('before-commit');return result;
 });
 const commit=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){
  const result=run.apply(this,args);
  if(mode!=='before'&&this.source==='COMMIT'){
   const check=new Database(database,{readonly:true});const committed=check.pragma('user_version',{simple:true})===8;check.close();if(committed)throw Error('after-commit');
  }
  return result;
 });
 try{await expect(LibraryStore.upgrade(f.root)).rejects.toThrow(mode==='before'?'before-commit':'after-commit');}
 finally{ddl.mockRestore();commit.mockRestore();probe.close();}
 const db=new Database(database),version=db.pragma('user_version',{simple:true});
 expect(version).toBe(mode==='before'?5:8);
 expect(db.prepare('SELECT note_id,page_id FROM note_page_links').all()).toEqual([{note_id:f.noteId,page_id:f.pageId}]);
 if(mode==='changed-link')db.prepare('DELETE FROM note_page_links WHERE note_id=?').run(f.noteId);
 db.close();
 const marker=path.join(f.root,'.pending','upgrade-recovery.json');
 expect(JSON.parse(readFileSync(marker,'utf8')).complete).toBe(false);
 if(mode==='changed-link'){
  expect(()=>LibraryStore.open(f.root)).toThrow('corrupt');expect(JSON.parse(readFileSync(marker,'utf8')).complete).toBe(false);return;
 }
 await LibraryStore.upgrade(f.root);
 const opened=LibraryStore.open(f.root);
 expect(opened.read()).toEqual(f.before);expect(opened.getPage(f.pageId).sourceCount).toBe(1);
 expect(opened.coverPaths().size).toBe(0);opened.close();
 expect(JSON.parse(readFileSync(marker,'utf8')).complete).toBe(true);
});

test('unfinished historical format 5 marker is reconciled before format 7 can be applied',async()=>{
 const f=format6Fixture(),original=path.join(f.root,'resources','books',f.bookId,'original.docx');f.store.close();
 const db=new Database(path.join(f.root,'library.sqlite'));
 db.exec('DROP TABLE book_presentation; DROP TABLE page_images; DROP TABLE note_page_links; DROP TABLE note_pages; PRAGMA user_version=4');
 const pending=path.join(f.root,'.pending'),id=randomUUID(),stage=path.join(pending,id);
 mkdirSync(stage,{recursive:true});await db.backup(path.join(stage,'before-upgrade.sqlite'));
 const sourceTables=['library_meta','workspace_state','books','book_content','reader_settings','reading_positions','bookmarks','reading_notes','note_thoughts','note_settings'];
 const [meta]=db.prepare('SELECT * FROM library_meta').all() as {library_id:string}[];
 const manifest={libraryId:meta.library_id,sourceVersion:4,sourceRows:sourceTables.map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY 1').all()),resources:[{relative:'books/'+f.bookId+'/original.docx',length:statSync(original).size,sha256:digest(readFileSync(original))}]};
 writeFileSync(path.join(stage,'before-upgrade-manifest.json'),JSON.stringify(manifest));const marker=path.join(pending,'upgrade-recovery.json');
 writeFileSync(marker,JSON.stringify({stage:id,complete:false}));db.exec(readFileSync('main/library/migrations/0005-note-pages.sql','utf8'));db.close();
 const legacy=LibraryStore.open(f.root,meta.library_id,true);expect(legacy.formatVersion).toBe(5);legacy.close();
 expect(JSON.parse(readFileSync(marker,'utf8'))).toEqual({stage:id,complete:true});
 await LibraryStore.upgrade(f.root,meta.library_id);
 expect(readdirSync(pending)).toContain(id);const opened=LibraryStore.open(f.root);expect(opened.formatVersion).toBe(8);opened.close();
});

test.each(['before','after','changed-presentation'])('format 6 table rebuild handles %s failure and preserves frozen references',async mode=>{
 const f=format6Fixture(),noteId=randomUUID(),pageId=randomUUID(),dbFile=path.join(f.root,'library.sqlite');
 const bookTab={kind:'book' as const,objectId:f.bookId},workspace=f.store.read();
 f.store.save(workspace.libraryId,workspace.revision,{...workspace.snapshot,tabs:[...workspace.snapshot.tabs,bookTab],activeTab:bookTab},f.bookId);
 f.store.saveReader(f.bookId,f.store.read().revision,{position:f.p(2)});
 f.store.addBookmark(f.bookId,f.store.read().revision,f.p(3),'原版书签');
 f.store.createNote(f.store.read().revision,f.bookId,noteId,randomUUID(),{start:f.p(0),end:f.p(2)},{kind:'thought',thoughtId:randomUUID(),text:'冻结正文'});
 f.store.createPage(f.store.read().revision,pageId,{kind:'from-note',noteId});
 const original=f.store.getBook(f.bookId).book.original_path,png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==','base64');
 const cover={sha256:digest(png),bytes:png.length,mediaType:'image/png' as const},coverFile=path.join(f.root,'resources/covers',cover.sha256+'.png');
 mkdirSync(path.dirname(coverFile));writeFileSync(coverFile,png);
 f.store.changeBookCover(f.bookId,f.store.read().revision,cover);
 const note=f.store.getNote(f.bookId,noteId,'s'),reader=f.store.getReader(f.bookId),book=f.store.getBook(f.bookId),shelf=f.store.listBookItems();
 const originalBytes=readFileSync(path.join(f.root,'resources',original));f.store.close();
 const rows=(db:Database.Database)=>db.prepare('SELECT * FROM book_content WHERE book_id=?').get(f.bookId);
 const before=new Database(dbFile,{readonly:true}),frozen=rows(before);before.close();
 const exec=Database.prototype.exec,probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;
 const ddl=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){
  const result=exec.call(this,sql);if(mode==='before'&&sql.includes('PRAGMA user_version = 7'))throw Error('before-format7-commit');return result;
 });
 const commit=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){
  const result=run.apply(this,args);
  if(mode!=='before'&&this.source==='COMMIT'){
   const check=new Database(dbFile,{readonly:true});const committed=check.pragma('user_version',{simple:true})===8;check.close();
   if(committed)throw Error('after-format7-commit');
  }
  return result;
 });
 try{await expect(LibraryStore.upgrade(f.root)).rejects.toThrow(mode==='before'?'before-format7-commit':'after-format7-commit');}
 finally{ddl.mockRestore();commit.mockRestore();probe.close();}
 const db=new Database(dbFile);
 expect(db.pragma('user_version',{simple:true})).toBe(mode==='before'?6:8);
 expect(db.pragma('foreign_key_check')).toEqual([]);expect(rows(db)).toEqual(frozen);
 if(mode==='changed-presentation')db.prepare('UPDATE book_presentation SET last_opened_revision=NULL WHERE book_id=?').run(f.bookId);
 db.close();
 const marker=path.join(f.root,'.pending/upgrade-recovery.json'),state=JSON.parse(readFileSync(marker,'utf8'));
 expect(state.complete).toBe(false);
 const backup=new Database(path.join(f.root,'.pending',state.stage,'before-upgrade.sqlite'),{readonly:true});
 try{expect(backup.pragma('user_version',{simple:true})).toBe(6);expect(rows(backup)).toEqual(frozen);}finally{backup.close();}
 if(mode==='changed-presentation'){expect(()=>LibraryStore.open(f.root)).toThrow('corrupt');expect(JSON.parse(readFileSync(marker,'utf8')).complete).toBe(false);return;}
 await LibraryStore.upgrade(f.root);const opened=LibraryStore.open(f.root);
 try{
  expect(opened.getReader(f.bookId)).toEqual(reader);expect(opened.getBook(f.bookId)).toEqual(book);
  const restoredNote=opened.getNote(f.bookId,noteId,'s');
  expect(restoredNote).toEqual({...note,replies:{...note.replies,version:expect.any(String)}});
  expect(opened.getPage(pageId).sourceCount).toBe(1);
  expect(opened.listBookItems()).toEqual(shelf);expect(opened.bookCover(f.bookId)).toEqual(cover);
  expect(readFileSync(coverFile)).toEqual(png);expect(readFileSync(path.join(f.root,'resources',original))).toEqual(originalBytes);
 }finally{opened.close();}
 expect(JSON.parse(readFileSync(marker,'utf8')).complete).toBe(true);
});

test('an interrupted historical format 6 upgrade is verified before upgrading to format 7',async()=>{
 const f=format5(),db=new Database(path.join(f.root,'library.sqlite')),pending=path.join(f.root,'.pending'),stage=randomUUID();
 const original=path.join(f.root,'resources/books',f.bookId,'original.docx');
 mkdirSync(path.join(pending,stage),{recursive:true});await db.backup(path.join(pending,stage,'before-upgrade.sqlite'));
 const sourceTables=['library_meta','workspace_state','books','book_content','reader_settings','reading_positions','bookmarks','reading_notes','note_thoughts','note_settings','note_pages','note_page_links','page_images'];
 const manifest={libraryId:f.before.libraryId,sourceVersion:5,targetVersion:6,sourceRows:sourceTables.map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY '+(table==='note_page_links'?'note_id,page_id':'1')).all()),resources:[{relative:'books/'+f.bookId+'/original.docx',length:statSync(original).size,sha256:digest(readFileSync(original))}]};
 writeFileSync(path.join(pending,stage,'before-upgrade-manifest.json'),JSON.stringify(manifest));const marker=path.join(pending,'upgrade-recovery.json');
 writeFileSync(marker,JSON.stringify({stage,complete:false}));db.exec(readFileSync('main/library/migrations/0006-book-presentation.sql','utf8'));db.close();
 const old=LibraryStore.open(f.root,f.before.libraryId,true);expect(old.formatVersion).toBe(6);old.close();
 expect(JSON.parse(readFileSync(marker,'utf8'))).toEqual({stage,complete:true});
 await LibraryStore.upgrade(f.root);
 const current=LibraryStore.open(f.root);try{expect(current.formatVersion).toBe(8);expect(current.getPage(f.pageId).sourceCount).toBe(1);}finally{current.close();}
 expect(readdirSync(pending)).toContain(stage);
});
