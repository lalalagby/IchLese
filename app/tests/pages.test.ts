import {test,expect,vi} from 'vitest';
import Database from 'better-sqlite3';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {LibraryStore} from '../main/library/store.js';
import {notesFixture,format6Fixture} from './notes-fixture.js';

test('format5 free page has a real default title, fixed identity and atomic no-op/save recovery',async()=>{
 const f=notesFixture();f.store.close();await LibraryStore.upgrade(f.root);
 const store=LibraryStore.open(f.root),pageId=randomUUID();
 const created=store.createPage(store.read().revision,pageId,{kind:'free'});
 expect(created.kind).toBe('created');expect(created.state.page.title).toBe('未命名页面');expect(created.state.document).toEqual({format:1,blocks:[]});expect(created.state.documentRevision).toBe(0);expect(created.state.lastSaveId).toBeNull();
 const revision=store.read().revision;
 expect(store.createPage(revision-1,pageId,{kind:'free'}).kind).toBe('existing');expect(store.read().revision).toBe(revision);
 const saved=store.savePage(revision,pageId,0,randomUUID(),{title:'',document:{format:1,blocks:[]},imageTokens:[]});
 expect(saved.kind).toBe('saved');expect(saved.state.page.title).toBe('');expect(saved.state.documentRevision).toBe(1);
 const frozenId=saved.state.lastSaveId!;
 expect(store.savePage(revision,pageId,0,frozenId,{title:'',document:{format:1,blocks:[]},imageTokens:[]}).kind).toBe('confirmed');
 const unchanged=store.savePage(saved.state.workspace.revision,pageId,1,randomUUID(),{title:'',document:{format:1,blocks:[]},imageTokens:[]});
 expect(unchanged.kind).toBe('unchanged');expect(unchanged.state).toEqual(saved.state);
 store.close();const reopened=LibraryStore.open(f.root);expect(reopened.getPage(pageId).documentRevision).toBe(1);reopened.close();
});

const target=(text='正文')=>({title:'标题',document:{format:1 as const,blocks:[{id:randomUUID(),type:'paragraph' as const,text}]},imageTokens:[]});
test('strict page boundary rejects invalid structure/field bytes/images without changing stored state',()=>{
 const f=notesFixture(),pageId=randomUUID(),v=f.store.createPage(0,pageId,{kind:'free'}).state;
 const cases:any[]=[{...target(),extra:true},target('x'.repeat(262145)),{...target(),title:'a\nb'}, {...target(),imageTokens:['foreign']}, {...target(),document:{format:1,blocks:[{id:randomUUID(),type:'image',resourceId:randomUUID(),alt:''}]}}];
 for(const request of cases){expect(()=>f.store.savePage(v.workspace.revision,pageId,0,randomUUID(),request)).toThrow();expect(f.store.getPage(pageId)).toEqual(v);}
 const boundary=target('x'.repeat(262144));expect(f.store.savePage(v.workspace.revision,pageId,0,randomUUID(),boundary).kind).toBe('saved');f.store.close();
});
test('page save distinguishes identity, stale revisions, deep equality and exhausted revisions',()=>{
 const f=notesFixture(),id=randomUUID(),a=f.store.createPage(0,id,{kind:'free'}).state,request=target(),saveId=randomUUID();
 const b=f.store.savePage(a.workspace.revision,id,0,saveId,request).state;
 expect(()=>f.store.savePage(a.workspace.revision,id,0,saveId,{...request,title:'different'})).toThrow('identity-conflict');
 expect(()=>f.store.savePage(b.workspace.revision,id,0,randomUUID(),request)).toThrow('stale-page-document');
 expect(()=>f.store.savePage(a.workspace.revision,id,1,randomUUID(),request)).toThrow('stale-revision');
 const reordered={...request,document:{blocks:request.document.blocks,format:1 as const}};
 expect(f.store.savePage(b.workspace.revision,id,1,randomUUID(),reordered).kind).toBe('unchanged');
 const db=new Database(path.join(f.root,'library.sqlite'));db.prepare('UPDATE workspace_state SET revision=?').run(Number.MAX_SAFE_INTEGER);db.close();
 expect(f.store.savePage(Number.MAX_SAFE_INTEGER,id,1,randomUUID(),request).kind).toBe('unchanged');expect(()=>f.store.savePage(Number.MAX_SAFE_INTEGER,id,1,randomUUID(),{...request,title:'growth'})).toThrow('revision-exhausted');f.store.close();
});
test('real default title is queryable, clearing it does not match a presentation placeholder',()=>{
 const f=notesFixture(),id=randomUUID(),a=f.store.createPage(0,id,{kind:'free'}).state;
 expect(f.store.listPages({titleQuery:'未命名页面',excludeLinkedNoteId:null},null,'session').items.map(x=>x.pageId)).toEqual([id]);
 f.store.savePage(a.workspace.revision,id,0,randomUUID(),{title:'',document:{format:1,blocks:[]},imageTokens:[]});
 expect(f.store.listPages({titleQuery:'未命名页面',excludeLinkedNoteId:null},null,'session').total).toBe(0);f.store.close();
});
test('format4 nonempty source upgrades once preserving all old rows, color and original migration bytes',async()=>{
 const f=format6Fixture();f.store.createNote(0,f.bookId,randomUUID(),randomUUID(),{start:f.p(0),end:f.p(2)},{kind:'marker',marker:{style:'wave',color:'blue'}});f.store.close();
 const db=new Database(path.join(f.root,'library.sqlite'));db.exec("DROP TABLE book_presentation; DROP TABLE page_images; DROP TABLE note_page_links; DROP TABLE note_pages; UPDATE note_settings SET last_marker_color='red'; PRAGMA user_version=4");
 const oldTables=['library_meta','workspace_state','books','book_content','reader_settings','reading_positions','bookmarks','reading_notes','note_thoughts','note_settings'];const rows=oldTables.map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY 1').all());db.close();
 await LibraryStore.upgrade(f.root);const check=new Database(path.join(f.root,'library.sqlite'));expect(check.pragma('user_version',{simple:true})).toBe(8);expect(oldTables.map(t=>check.prepare('SELECT * FROM '+t+' ORDER BY 1').all())).toEqual(rows);expect(check.prepare('SELECT * FROM note_settings').get()).toEqual({singleton:1,last_marker_color:'red'});check.close();await LibraryStore.upgrade(f.root);const opened=LibraryStore.open(f.root);expect(opened.listNotes({bookId:f.bookId,filter:'all',query:''},null,'s').items).toHaveLength(1);opened.close();
});
test('format5-only relationship note survives last content removal and explicit deletion is atomic',()=>{
 const f=notesFixture(),noteId=randomUUID(),thoughtId=randomUUID();f.store.createNote(0,f.bookId,noteId,randomUUID(),{start:f.p(0),end:f.p(2)},{kind:'thought',thoughtId,text:'last'});
 const pages=Array.from({length:16},()=>{const id=randomUUID();f.store.createPage(f.store.read().revision,id,{kind:'free'});return id;});
 const db=new Database(path.join(f.root,'library.sqlite'));for(const page of pages)db.prepare('INSERT INTO note_page_links VALUES(?,?,?)').run(noteId,page,'2026-11-15T00:00:00.000Z');db.close();
 f.store.updateThought(f.store.read().revision,f.bookId,noteId,thoughtId,'');expect(f.store.getNote(f.bookId,noteId,'s').note.mainThought).toBeNull();
 f.store.close();const store=LibraryStore.open(f.root),before=store.read(),probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;
 const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(this.source==='DELETE FROM note_page_links WHERE note_id=?')throw Error('after-links-injected');return result;});
 try{expect(()=>store.deleteNote(before.revision,f.bookId,noteId)).toThrow('after-links-injected');}finally{spy.mockRestore();probe.close();}
 expect(store.read()).toEqual(before);for(const page of pages)expect(store.getPage(page).sourceCount).toBe(1);
 store.setNoteMarker(before.revision,f.bookId,noteId,{style:'wave',color:'red'});store.setNoteMarker(store.read().revision,f.bookId,noteId,null);expect(store.getNote(f.bookId,noteId,'s').note.marker).toBeNull();
 store.deleteNote(store.read().revision,f.bookId,noteId);for(const page of pages)expect(store.getPage(page).sourceCount).toBe(0);expect(()=>store.getNote(f.bookId,noteId,'s')).toThrow('note-not-found');store.close();
});

test('page real COMMIT lock rollback keeps the frozen request retryable',()=>{
 const f=notesFixture(),id=randomUUID(),state=f.store.createPage(0,id,{kind:'free'}).state,request=target(),saveId=randomUUID(),lock=new Database(path.join(f.root,'library.sqlite'));lock.exec('BEGIN');lock.prepare('SELECT * FROM workspace_state').all();
 try{expect(()=>f.store.savePage(state.workspace.revision,id,0,saveId,request)).toThrow('locked');}finally{lock.exec('ROLLBACK');lock.close();}
 expect(f.store.getPage(id)).toEqual(state);expect(f.store.savePage(state.workspace.revision,id,0,saveId,request).kind).toBe('saved');f.store.close();
},10000);
test('page actual COMMIT response loss is reconciled from the same healthy store snapshot',()=>{
 const f=notesFixture(),id=randomUUID(),state=f.store.createPage(0,id,{kind:'free'}).state,request=target(),saveId=randomUUID(),probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;let fired=false;
 const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(this.source==='COMMIT'&&!fired){fired=true;throw Error('page-response-lost');}return result;});
 try{expect(()=>f.store.savePage(state.workspace.revision,id,0,saveId,request)).toThrow('page-response-lost');}finally{spy.mockRestore();probe.close();}
 const read=f.store.getPage(id);expect(read.documentRevision).toBe(1);expect(read.lastSaveId).toBe(saveId);expect(read.document).toEqual(request.document);expect(f.store.savePage(state.workspace.revision,id,0,saveId,request).kind).toBe('confirmed');f.store.close();
});
