import {test,expect} from 'vitest';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {notesFixture} from './notes-fixture.js';
import path from 'node:path';
test('approved format5 SQL enforces nullable combinations, foreign ownership and image limits',()=>{
 const f=notesFixture(),page=randomUUID();f.store.createPage(0,page,{kind:'free'});f.store.close();const db=new Database(path.join(f.root,'library.sqlite'));db.pragma('foreign_keys=ON');
 for(const sql of ["UPDATE note_pages SET creation_kind='other'","UPDATE note_pages SET creation_note_id='xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'","UPDATE note_pages SET document_revision=1","UPDATE note_pages SET last_save_id='xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'","UPDATE note_pages SET document_revision=-1","UPDATE note_pages SET document_json='[]'"]){expect(()=>db.exec(sql)).toThrow();}
 const image=db.prepare('INSERT INTO page_images VALUES(?,?,?,?,?,?,?,?)'),time='2026-11-15T00:00:00.000Z';
 for(const [owner,sha,mime,size,w,h] of [[randomUUID(),'a'.repeat(64),'image/png',1,1,1],[page,'A'.repeat(64),'image/png',1,1,1],[page,'a'.repeat(64),'image/gif',1,1,1],[page,'a'.repeat(64),'image/png',20971521,1,1],[page,'a'.repeat(64),'image/png',1,40000001,1],[page,'a'.repeat(64),'image/png',1,40000000,2]])expect(()=>image.run(randomUUID(),owner,sha,mime,size,w,h,time)).toThrow();
 image.run(randomUUID(),page,'a'.repeat(64),'image/png',1,40000000,1,time);expect(db.pragma('user_version',{simple:true})).toBe(8);expect(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()).toHaveLength(16);db.close();
});
