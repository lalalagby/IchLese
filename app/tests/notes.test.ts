import {readSavedNotes,savedThoughts} from './paged-assertions.js';
import Database from 'better-sqlite3';
import path from 'node:path';
import {test,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {LibraryStore} from '../main/library/store.js';
import {notesFixture} from './notes-fixture.js';
test('marker creates fixed identities, exact reverse emoji quote and survives reopening',()=>{
 const {root,store,bookId,p}=notesFixture(),noteId=randomUUID(),anchorId=randomUUID();
 const result=store.createNote(0,bookId,noteId,anchorId,{start:p(3),end:p(1)},{kind:'marker',marker:{style:'highlight',color:'yellow'}});
 expect(result.kind).toBe('created');if(result.kind!=='created')throw Error();
 expect(result.saved.note).toMatchObject({noteId,anchorId,range:{start:p(1),end:p(3)},source:{quote:'😀乙',bookTitle:'隔离测试书'}});
 expect(result.saved.workspace.revision).toBe(1);store.close();
 const reopened=LibraryStore.open(root);expect(readSavedNotes(reopened,bookId).notes).toMatchObject([result.saved.note]);reopened.close();
});

test('styles and default color persist independently; removal releases a range without resetting color',()=>{
 const {root,store,bookId,p}=notesFixture(),id=randomUUID(),anchor=randomUUID(),range={start:p(1),end:p(3)};
 store.createNote(0,bookId,id,anchor,range,{kind:'marker',marker:{style:'highlight',color:'yellow'}});
 expect(store.setLastMarkerColor(1,'blue').workspace.revision).toBe(2);
 expect(readSavedNotes(store,bookId).notes[0].marker?.color).toBe('yellow');
 for(const style of ['highlight','wave','underline'] as const)for(const color of ['yellow','green','red','blue'] as const) {
  const before=readSavedNotes(store,bookId),result=store.setNoteMarker(before.workspace.revision,bookId,id,{style,color});
  expect(result.note?.marker).toEqual({style,color});
  expect(store.setNoteMarker(result.workspace.revision,bookId,id,{style,color})).toEqual(result);
 }
 const before=readSavedNotes(store,bookId);
 expect(store.setNoteMarker(before.workspace.revision,bookId,id,null).note).toBeNull();
 expect(()=>store.deleteNote(store.read().revision,bookId,id)).toThrow('note-not-found');
 expect(store.createNote(store.read().revision,bookId,randomUUID(),randomUUID(),range,{kind:'marker',marker:{style:'wave',color:'green'}}).kind).toBe('created');
 store.close();const reopened=LibraryStore.open(root);expect(readSavedNotes(reopened,bookId).lastMarkerColor).toBe('blue');reopened.close();
});

test('overlaps return ordered existing IDs, adjacent ranges work, stale requests cannot resurrect deleted notes',()=>{
 const {store,bookId,p}=notesFixture(),a=randomUUID(),b=randomUUID();
 const create=(id:string,start:number,end:number)=>store.createNote(store.read().revision,bookId,id,randomUUID(),{start:p(start),end:p(end)},{kind:'marker',marker:{style:'wave',color:'red'}});
 create(b,3,5);create(a,0,2);
 const overlap=create(randomUUID(),1,4);expect(overlap).toMatchObject({kind:'overlap',noteIds:[a,b],workspace:{revision:2}});
 expect(create(randomUUID(),2,3).kind).toBe('created');
 const id=randomUUID(),anchor=randomUUID(),range={start:p(0,1),end:p(2,1)};
 store.createNote(3,bookId,id,anchor,range,{kind:'marker',marker:{style:'underline',color:'blue'}});
 expect(readSavedNotes(store,bookId).notes.find(n=>n.noteId===id)?.source.quote).toBe('第二');
 expect(()=>store.createNote(4,bookId,id,anchor,range,{kind:'marker',marker:{style:'wave',color:'red'}})).toThrow('identity-conflict');
 store.deleteNote(4,bookId,id);
 expect(()=>store.createNote(3,bookId,id,anchor,range,{kind:'marker',marker:{style:'underline',color:'blue'}})).toThrow('stale-revision');
 expect(readSavedNotes(store,bookId).notes.some(n=>n.noteId===id)).toBe(false);store.close();
});
test('invalid identities, shapes, ownership, ranges and revision overflow cannot change saved state',()=>{
 const {store,root,bookId,p}=notesFixture(),id=randomUUID(),anchor=randomUUID(),range={start:p(0),end:p(2)},initial={kind:'marker' as const,marker:{style:'wave' as const,color:'red' as const}};
 for(const bad of ['x',id.toUpperCase(),null,1])expect(()=>store.createNote(0,bookId,bad as string,anchor,range,initial)).toThrow('invalid-note');
 for(const bad of [{start:p(0),end:p(1,2)},{start:p(0),end:p(0)},{start:p(0),end:p(99)},{...range,extra:true}])expect(()=>store.createNote(0,bookId,id,anchor,bad,initial)).toThrow();
 expect(()=>store.createNote(0,randomUUID(),id,anchor,range,initial)).toThrow('book-not-found');
 expect(()=>store.createNote(0,bookId,id,anchor,range,{...initial,marker:{style:'wave',color:null}} as never)).toThrow('invalid-note');
 const saved=store.createNote(0,bookId,id,anchor,range,initial);
 expect(()=>store.setNoteMarker(0,bookId,id,initial.marker)).toThrow('stale-revision');
 const db=new Database(path.join(root,'library.sqlite'));db.exec('UPDATE workspace_state SET revision=9007199254740991');db.close();
 expect(store.setNoteMarker(Number.MAX_SAFE_INTEGER,bookId,id,initial.marker).workspace.revision).toBe(Number.MAX_SAFE_INTEGER);
 expect(()=>store.deleteNote(Number.MAX_SAFE_INTEGER,bookId,id)).toThrow('revision-exhausted');
 expect(readSavedNotes(store,bookId).notes).toMatchObject(saved.kind==='created'?[saved.saved.note]:[]);store.close();
});
test.each(['UPDATE workspace_state','SELECT * FROM reading_notes'])('mid write failure at %s leaves all rows and revision unchanged',sqlPrefix=>{
 const {store,bookId,p}=notesFixture(),before=readSavedNotes(store,bookId),prepare=Database.prototype.prepare;
 let inserted=false;
 const spy=vi.spyOn(Database.prototype,'prepare').mockImplementation(function(this:Database.Database,sql:string){
  if(sql.startsWith('INSERT INTO reading_notes'))inserted=true;
  if(inserted&&sql.startsWith(sqlPrefix))throw Error('injected-note-fault');
  return prepare.call(this,sql);
 });
 try{expect(()=>store.createNote(0,bookId,randomUUID(),randomUUID(),{start:p(0),end:p(2)},{kind:'marker',marker:{style:'wave',color:'blue'}})).toThrow('injected-note-fault');}finally{spy.mockRestore();}
 expect(readSavedNotes(store,bookId)).toEqual(before);store.close();
});
test('actual COMMIT lock failure rolls back note and revision, then allows same identity retry',()=>{
 const {store,root,bookId,p}=notesFixture(),lock=new Database(path.join(root,'library.sqlite')),id=randomUUID(),anchor=randomUUID(),range={start:p(0),end:p(2)},initial={kind:'marker' as const,marker:{style:'wave' as const,color:'red' as const}};
 lock.exec('BEGIN');lock.prepare('SELECT * FROM workspace_state').all();
 try{expect(()=>store.createNote(0,bookId,id,anchor,range,initial)).toThrow('locked');}finally{lock.exec('ROLLBACK');lock.close();}
 expect(readSavedNotes(store,bookId)).toMatchObject({workspace:{revision:0},notes:[]});
 expect(store.createNote(0,bookId,id,anchor,range,initial).kind).toBe('created');store.close();
},10000);
