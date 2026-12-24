import {LibraryStore} from '../main/library/store.js';
import {readSavedNotes,savedThoughts} from './paged-assertions.js';
import {test,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {cpSync} from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {notesFixture} from './notes-fixture.js';

test('list projection orders each book by source and keeps identical text tied to its own book',()=>{
 const first=notesFixture(['相同原文甲😀','后一段'],'第一本'),second=notesFixture(['相同原文甲😀'],'第二本');
 const secondBook=second.store.listBooks()[0],content=second.store.getBook(second.bookId).content;
 cpSync(path.join(second.root,'resources/books',second.bookId),path.join(first.root,'resources/books',second.bookId),{recursive:true});
 first.store.insertBook({...secondBook,imported_at:'2026-10-25T00:00:00.000Z'},content);
 const a=randomUUID(),b=randomUUID(),c=randomUUID(),marker={kind:'marker' as const,marker:{style:'highlight' as const,color:'yellow' as const}};
 first.store.createNote(0,first.bookId,b,randomUUID(),{start:first.p(0,1),end:first.p(2,1)},marker);
 first.store.createNote(1,first.bookId,a,randomUUID(),{start:first.p(0),end:first.p(4)},marker);
 first.store.createNote(2,second.bookId,c,randomUUID(),{start:second.p(0),end:second.p(4)},marker);
 const before=first.store.read(),all=readSavedNotes(first.store,null);
 expect(all.notes.map(n=>[n.noteId,n.source.bookTitle,n.source.quote])).toEqual([[c,'第二本','相同原文'],[a,'第一本','相同原文'],[b,'第一本','后一']]);
 expect(readSavedNotes(first.store,first.bookId).notes.map(n=>n.noteId)).toEqual([a,b]);
 expect(all.notes[0].range.start.contentId).not.toBe(all.notes[1].range.start.contentId);
 expect(first.store.read()).toEqual(before);first.store.close();second.store.close();
});

test('1000 persisted note projections preserve content order and full replies without altering revision',()=>{
 const {root,store,bookId,p}=notesFixture(Array.from({length:1000},(_,i)=>'正文'+i+'😀'),'千条笔记');
 const db=new Database(path.join(root,'library.sqlite')),time='2026-10-25T00:00:00.000Z',ids:string[]=[];
 db.transaction(()=>{for(let i=999;i>=0;i--){const id=randomUUID();ids[i]=id;const at=p(0,i);db.prepare('INSERT INTO reading_notes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,randomUUID(),bookId,at.contentId,at.unitId,0,at.unitId,2,'highlight','blue',time,time);db.prepare('INSERT INTO note_thoughts VALUES(?,?,?,?,?,?,?)').run(randomUUID(),id,'reply',1,'回复'+i,time,time);}})();db.close();
 const result=readSavedNotes(store,bookId);
 expect(result.workspace.revision).toBe(0);expect(result.notes.map(n=>n.noteId)).toEqual(ids);expect(result.notes[999].thoughts[0].text).toBe('回复999');store.close();
},60000);

test('ordered projection rejects nested or crossing persisted ranges but accepts adjacency',()=>{
 const {root,store,bookId,p}=notesFixture(['0123456789']);
 const db=new Database(path.join(root,'library.sqlite')),at=p(0),time='2026-10-25T00:00:00.000Z';
 const insert=db.prepare('INSERT INTO reading_notes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
 const a=randomUUID(),b=randomUUID();
 insert.run(a,randomUUID(),bookId,at.contentId,at.unitId,0,at.unitId,5,'highlight','blue',time,time);
 insert.run(b,randomUUID(),bookId,at.contentId,at.unitId,5,at.unitId,8,'highlight','blue',time,time);
 expect(readSavedNotes(store,bookId).notes).toHaveLength(2);
 db.prepare('UPDATE reading_notes SET start_offset=2 WHERE note_id=?').run(b);
 expect(()=>LibraryStore.open(root)).toThrow('corrupt');
 db.prepare('UPDATE reading_notes SET end_offset=4 WHERE note_id=?').run(b);
 expect(()=>LibraryStore.open(root)).toThrow('corrupt');db.close();store.close();
});
