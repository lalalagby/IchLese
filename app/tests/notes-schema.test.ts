import {readSavedNotes,savedThoughts} from './paged-assertions.js';
import {test,expect} from 'vitest';
import Database from 'better-sqlite3';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {notesFixture} from './notes-fixture.js';
import {LibraryStore} from '../main/library/store.js';
test.each([
 "UPDATE reading_notes SET marker_color=NULL",
 "UPDATE reading_notes SET marker_style='other'",
 "UPDATE reading_notes SET start_offset=-1",
 "UPDATE reading_notes SET end_offset=9007199254740992",
 "UPDATE reading_notes SET book_id='missing'",
 "UPDATE note_settings SET last_marker_color='purple'",
])('SQL rejects %s without changing committed note',sql=>{
 const {root,store,bookId,p}=notesFixture();
 store.createNote(0,bookId,randomUUID(),randomUUID(),{start:p(0),end:p(2)},{kind:'marker',marker:{style:'wave',color:'blue'}});
 const before=readSavedNotes(store,bookId),db=new Database(path.join(root,'library.sqlite'));db.pragma('foreign_keys=ON');
 expect(()=>db.exec(sql)).toThrow();db.close();expect(readSavedNotes(store,bookId)).toEqual(before);store.close();
});
test.each([
 'DROP INDEX reading_notes_book_id',
 'DROP INDEX reading_notes_book_id; CREATE INDEX reading_notes_book_id ON reading_notes(anchor_id)',
 'CREATE TABLE unknown_data(value TEXT)',
 'CREATE TRIGGER unexpected AFTER UPDATE ON reading_notes BEGIN SELECT 1; END',
 'DELETE FROM note_settings',
 "UPDATE reading_notes SET note_id='xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'",
 "UPDATE reading_notes SET updated_at='xxxxxxxxxxxxxxxxxxxxxxxx'",
 'UPDATE reading_notes SET end_offset=9999',
 'UPDATE reading_notes SET marker_style=NULL,marker_color=NULL',
 'PRAGMA user_version=9',
])('opening rejects damaged format 4: %s',sql=>{
 const {root,store,bookId,p}=notesFixture();
 store.createNote(0,bookId,randomUUID(),randomUUID(),{start:p(0),end:p(2)},{kind:'marker',marker:{style:'wave',color:'blue'}});store.close();
 const db=new Database(path.join(root,'library.sqlite'));db.exec(sql);db.close();
 expect(()=>LibraryStore.open(root)).toThrow(sql.includes('version=9')?'unsupported-version':'corrupt');
});
test('thought schema rejects duplicate main, invalid role/sequence and orphan references',()=>{
 const {root,store,bookId,p}=notesFixture(),id=randomUUID();
 store.createNote(0,bookId,id,randomUUID(),{start:p(0),end:p(2)},{kind:'marker',marker:{style:'wave',color:'blue'}});store.close();
 const db=new Database(path.join(root,'library.sqlite'));db.pragma('foreign_keys=ON');
 const insert=db.prepare('INSERT INTO note_thoughts VALUES(?,?,?,?,?,?,?)'),time='2026-10-23T00:00:00.000Z';
 insert.run(randomUUID(),id,'main',0,'主想法',time,time);
 for(const [parent,role,sequence,text] of [[id,'main',0,'重复'],[id,'main',1,'错序'],[id,'reply',0,'错序'],[id,'other',1,'未知'],[id,'reply',-1,'负数'],[id,'reply',1,' '],['missing','reply',1,'孤儿']])expect(()=>insert.run(randomUUID(),parent,role,sequence,text,time,time)).toThrow();
 db.close();
});
