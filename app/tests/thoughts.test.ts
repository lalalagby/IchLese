import {readSavedNotes,savedThoughts} from './paged-assertions.js';
import {test,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import Database from 'better-sqlite3';
import path from 'node:path';
import {notesFixture} from './notes-fixture.js';
import {LibraryStore} from '../main/library/store.js';

test('pure thought creation persists main text and immutable source atomically',()=>{
 const {root,store,bookId,p}=notesFixture(),noteId=randomUUID(),anchorId=randomUUID(),thoughtId=randomUUID();
 const result=store.createNote(0,bookId,noteId,anchorId,{start:p(3),end:p(0)},{kind:'thought',thoughtId,text:'  原文让我想到😀\n'});
 expect(result).toMatchObject({kind:'created',saved:{workspace:{revision:1},note:{noteId,anchorId,marker:null,mainThought:{thoughtId,role:'main',sequence:0,text:'  原文让我想到😀\n'}}}});
 const saved=readSavedNotes(store,bookId);store.close();const reopened=LibraryStore.open(root);expect(readSavedNotes(reopened,bookId)).toEqual(saved);reopened.close();
});

test('replies remain independent when main and middle replies are edited or removed',()=>{
 const {store,bookId,p}=notesFixture(),noteId=randomUUID(),main=randomUUID(),a=randomUUID(),b=randomUUID(),c=randomUUID();
 store.createNote(0,bookId,noteId,randomUUID(),{start:p(0),end:p(3)},{kind:'thought',thoughtId:main,text:'主想法'});
 let saved=store.addThought(1,bookId,noteId,a,'reply','  回复😀  ');
 expect(savedThoughts(store,bookId,noteId).map(t=>[t.thoughtId,t.role,t.sequence,t.text])).toEqual([[main,'main',0,'主想法'],[a,'reply',1,'回复😀']]);
 store.addThought(2,bookId,noteId,b,'reply','回复😀');
 const before=readSavedNotes(store,bookId).notes[0].thoughts[1];
 saved=store.updateThought(3,bookId,noteId,a,' 编辑原文 ');
 expect(savedThoughts(store,bookId,noteId)[1]).toMatchObject({...before,text:' 编辑原文 ',updatedAt:savedThoughts(store,bookId,noteId)[1].updatedAt});
 store.updateThought(4,bookId,noteId,main,'\u3000\n');
 expect(readSavedNotes(store,bookId).notes[0].thoughts.map(t=>t.role)).toEqual(['reply','reply']);
 store.updateThought(5,bookId,noteId,a,'');
 saved=store.addThought(6,bookId,noteId,c,'reply','新回复');
 expect(savedThoughts(store,bookId,noteId).map(t=>[t.thoughtId,t.sequence])).toEqual([[b,2],[c,3]]);
 store.updateThought(7,bookId,noteId,c,'');store.updateThought(8,bookId,noteId,b,'');
 expect(readSavedNotes(store,bookId)).toMatchObject({workspace:{revision:9},notes:[]});store.close();
});

test('main uniqueness, identity, ownership, no-op and late requests protect existing thoughts',()=>{
 const {store,bookId,p}=notesFixture(),n=randomUUID(),main=randomUUID(),reply=randomUUID();
 store.createNote(0,bookId,n,randomUUID(),{start:p(0),end:p(2)},{kind:'marker',marker:{style:'wave',color:'blue'}});
 store.addThought(1,bookId,n,reply,'reply','回复');
 store.addThought(2,bookId,n,main,'main',' 主想法 ');
 const saved=readSavedNotes(store,bookId),thought=saved.notes[0].thoughts[0];
 expect(()=>store.addThought(3,bookId,n,randomUUID(),'main','另一主想法')).toThrow('main-thought-exists');
 expect(()=>store.addThought(3,bookId,n,reply,'reply','另一个内容')).toThrow('identity-conflict');
 expect(()=>store.updateThought(3,bookId,n,randomUUID(),'x')).toThrow('thought-not-found');
 expect(()=>store.addThought(3,bookId,n,randomUUID(),'reply','\u3000\n')).toThrow('invalid-note');
 expect(()=>store.addThought(3,bookId,n,randomUUID(),'bad' as never,'x')).toThrow('invalid-note');
 expect(()=>store.updateThought(3,bookId,n,main,null as never)).toThrow('invalid-note');
 expect(store.updateThought(3,bookId,n,main,' 主想法 ').thought).toEqual(thought);
 expect(readSavedNotes(store,bookId)).toEqual(saved);
 store.updateThought(3,bookId,n,main,'');store.updateThought(4,bookId,n,reply,'');
 expect(readSavedNotes(store,bookId).notes[0]).toMatchObject({marker:{style:'wave',color:'blue'},thoughts:[]});
 expect(()=>store.addThought(4,bookId,n,reply,'reply','回复')).toThrow('stale-revision');store.close();
});

test('last safe reply sequence is allowed; overflow and revision overflow roll back all changes',()=>{
 const {root,store,bookId,p}=notesFixture(),n=randomUUID(),t=randomUUID();
 store.createNote(0,bookId,n,randomUUID(),{start:p(0),end:p(2)},{kind:'thought',thoughtId:randomUUID(),text:'主'});
 store.addThought(1,bookId,n,t,'reply','回复');
 const db=new Database(path.join(root,'library.sqlite'));db.prepare('UPDATE note_thoughts SET sequence=? WHERE thought_id=?').run(Number.MAX_SAFE_INTEGER-1,t);
 expect(store.addThought(2,bookId,n,randomUUID(),'reply','最后合法').thought?.sequence).toBe(Number.MAX_SAFE_INTEGER);
 const before=readSavedNotes(store,bookId);
 expect(()=>store.addThought(3,bookId,n,randomUUID(),'reply','超出')).toThrow('sequence-exhausted');expect(readSavedNotes(store,bookId)).toEqual(before);
 db.exec('UPDATE workspace_state SET revision=9007199254740991');db.close();
 const bound=readSavedNotes(store,bookId);expect(store.updateThought(Number.MAX_SAFE_INTEGER,bookId,n,t,'回复').workspace.revision).toBe(Number.MAX_SAFE_INTEGER);
 expect(()=>store.updateThought(Number.MAX_SAFE_INTEGER,bookId,n,t,'改动')).toThrow('revision-exhausted');expect(readSavedNotes(store,bookId)).toEqual(bound);store.close();
});

test.each([
 ['create','INSERT INTO reading_notes'],['create','INSERT INTO note_thoughts'],['create','UPDATE workspace_state'],
 ['add','INSERT INTO note_thoughts'],['add','UPDATE reading_notes'],['add','UPDATE workspace_state'],
 ['edit','UPDATE note_thoughts'],['edit','UPDATE reading_notes'],['edit','UPDATE workspace_state'],
 ['clear','DELETE FROM note_thoughts'],['clear','DELETE FROM reading_notes'],['clear','UPDATE workspace_state'],
 ['delete','DELETE FROM note_thoughts'],['delete','DELETE FROM reading_notes'],['delete','UPDATE workspace_state'],
])('%s fault after %s restores exact note, timestamps and revision',(operation,point)=>{
 const {store,bookId,p}=notesFixture(),n=randomUUID(),t=randomUUID();
 if(operation!=='create')store.createNote(0,bookId,n,randomUUID(),{start:p(0),end:p(2)},{kind:'thought',thoughtId:t,text:'原想法'});
 const before=readSavedNotes(store,bookId),revision=before.workspace.revision,probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;
 const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(this.source.startsWith(point))throw Error('thought-write-fault');return result;});
 try{expect(()=>{
  if(operation==='create')store.createNote(revision,bookId,n,randomUUID(),{start:p(0),end:p(2)},{kind:'thought',thoughtId:t,text:'原想法'});
  else if(operation==='add')store.addThought(revision,bookId,n,randomUUID(),'reply','回复');
  else if(operation==='delete')store.deleteNote(revision,bookId,n);
  else store.updateThought(revision,bookId,n,t,operation==='clear'?'':'编辑');
 }).toThrow('thought-write-fault');}finally{spy.mockRestore();probe.close();}
 expect(readSavedNotes(store,bookId)).toEqual(before);store.close();
});
