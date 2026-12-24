import {test,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {notesFixture} from './notes-fixture.js';

test('15-row pages search the entire saved book and a late reply; identity lookup is independent of pages',()=>{
 const {store,bookId,p}=notesFixture(Array.from({length:61},(_,i)=>'原文'+i));
 const ids=Array.from({length:61},()=>randomUUID());
 for(let i=0;i<61;i++)store.createNote(i,bookId,ids[i],randomUUID(),{start:p(0,i),end:p(2,i)},{kind:'marker',marker:{style:'highlight',color:'blue'}});
 let revision=61;const replyIds=Array.from({length:31},()=>randomUUID());
 for(let i=0;i<31;i++)store.addThought(revision++,bookId,ids[60],replyIds[i],'reply',i===30?'末尾 ABC😀':'普通回复');
 const session=randomUUID(),query={bookId,filter:'all' as const,query:''};
 const first=store.listNotes(query,null,session);
 expect(first.items.map(n=>n.noteId)).toEqual(ids.slice(0,15));expect(first.total).toBe(61);
 expect(first.items[0]).not.toHaveProperty('thoughts');
 const second=store.listNotes(query,first.next,session);expect(second.items.map(n=>n.noteId)).toEqual(ids.slice(15,30));
 const third=store.listNotes(query,second.next,session);expect(third.items.map(n=>n.noteId)).toEqual(ids.slice(30,45));
 const fourth=store.listNotes(query,third.next,session);expect(fourth.items.map(n=>n.noteId)).toEqual(ids.slice(45,60));
 const last=store.listNotes(query,fourth.next,session);expect(last.items.map(n=>n.noteId)).toEqual([ids[60]]);expect(last.next).toBeNull();
 const hit=store.listNotes({...query,query:'ABC😀'},null,session);expect(hit.items.map(n=>n.noteId)).toEqual([ids[60]]);expect(hit.total).toBe(1);
 expect(store.getNote(bookId,ids[60],session).replies.items).toHaveLength(15);
 expect(store.inspectNoteIdentity({bookId,noteId:ids[60],anchorId:null,thoughtId:replyIds[30]}).thought?.value.text).toBe('末尾 ABC😀');
 store.close();
});

import Database from 'better-sqlite3';
import path from 'node:path';
import {vi} from 'vitest';
import {LibraryStore} from '../main/library/store.js';
function seeded(n:number,replies=0) {
 const fixture=notesFixture(Array.from({length:Math.max(n,1)},(_,i)=>'正文'+i+'😀')),ids=Array.from({length:n},()=>randomUUID()),thoughtIds=Array.from({length:replies},()=>randomUUID()),db=new Database(path.join(fixture.root,'library.sqlite')),time='2026-10-25T00:00:00.000Z';
 db.transaction(()=>{
  const note=db.prepare('INSERT INTO reading_notes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const bookmark=db.prepare('INSERT INTO bookmarks VALUES(?,?,?,?,?,?)');
  for(let i=0;i<n;i++){const p=fixture.p(0,i);note.run(ids[i],randomUUID(),fixture.bookId,p.contentId,p.unitId,0,p.unitId,2,'highlight','blue',time,time);bookmark.run(randomUUID(),fixture.bookId,p.contentId,p.unitId,0,'书签'+i);}
  for(let i=0;i<replies;i++)db.prepare('INSERT INTO note_thoughts VALUES(?,?,?,?,?,?,?)').run(thoughtIds[i],ids.at(-1)!,'reply',i+1,i===replies-1?'尾回复 ABC😀 .%_ é':'回复'+i,time,time);
 })();db.close();return {...fixture,ids,thoughtIds};
}
test.each([0,1,14,15,16,29,30,31,60,61,1000])('note and bookmark pages have exact independent boundaries for %i records',n=>{
 const {store,bookId,ids}=seeded(n);const query={bookId,filter:'all' as const,query:''};let cursor=null as import('../shared/notes.js').PageCursor|null,found:string[]=[];
 do{const page=store.listNotes(query,cursor,'s');expect(page.items.length).toBe(Math.min(15,n-found.length));expect(page.total).toBe(n);found.push(...page.items.map(x=>x.noteId));cursor=page.next;}while(cursor);expect(found).toEqual(ids);
 const titles=[];let count=0;do{const page=store.listBookmarks(bookId,cursor,'s');expect(page.items.length).toBe(Math.min(15,n-count));expect(page.total).toBe(n);titles.push(...page.items.map(b=>b.title));count+=page.items.length;cursor=page.next;}while(cursor);expect(count).toBe(n);
 expect(titles).toEqual(Array.from({length:n},(_,i)=>'书签'+i));
 expect(store.getReader(bookId)).not.toHaveProperty('bookmarks');expect(store.getReader(bookId).bookmarkCount).toBe(n);store.close();
});
test.each([0,1,14,15,16,29,30,31,60,61,301,1001])('reply pages preserve all %i rows and late literal search',n=>{
 const {store,bookId,ids,thoughtIds}=seeded(1,n);let cursor=null as import('../shared/notes.js').PageCursor|null;const found:string[]=[];
 do{const page=store.listNoteReplies(bookId,ids[0],cursor,'s');expect(page.items.length).toBe(Math.min(15,n-found.length));expect(page.total).toBe(n);found.push(...page.items.map(x=>x.thoughtId));cursor=page.next;}while(cursor);expect(found).toEqual(thoughtIds);
 expect(store.getNote(bookId,ids[0],'s').replies.items.length).toBe(Math.min(15,n));
 for(const [query,total] of [['ABC😀',n?1:0],['.%_',n?1:0],['abc',0],['é',0],['é',n?1:0]] as const)expect(store.listNotes({bookId,filter:'all',query},null,'s').total).toBe(total);
 store.close();
});
test('domain cursors survive position/settings/color; writes invalidate only their domain; stale precedes offset bounds',()=>{
 const {store,bookId,ids,p}=seeded(61),q={bookId,filter:'all' as const,query:''},notes=store.listNotes(q,null,'s'),bookmarks=store.listBookmarks(bookId,null,'s');
 store.saveReader(bookId,0,{position:p(1),settings:{...store.getReader(bookId).settings,fontSize:18}});store.setLastMarkerColor(1,'red');
 expect(store.listNotes(q,notes.next,'s').items[0].noteId).toBe(ids[15]);expect(store.listBookmarks(bookId,bookmarks.next,'s').items).toHaveLength(15);
 store.setNoteMarker(2,bookId,ids[0],{style:'highlight',color:'blue'});expect(store.listNotes(q,notes.next,'s').items).toHaveLength(15);
 store.setNoteMarker(2,bookId,ids[0],{style:'wave',color:'red'});expect(()=>store.listNotes(q,notes.next,'s')).toThrow('stale-page');expect(store.listBookmarks(bookId,bookmarks.next,'s').items).toHaveLength(15);
 const fresh=store.listNotes(q,null,'s');let tail=store.listNotes(q,fresh.next,'s');while(tail.next&&tail.next.offset<60)tail=store.listNotes(q,tail.next,'s');store.deleteNote(3,bookId,ids[60]);expect(()=>store.listNotes(q,tail.next,'s')).toThrow('stale-page');
 const after=store.listNotes(q,null,'s');store.renameBookmark(bookId,4,bookmarks.items[0].bookmarkId,'改名');expect(store.listNotes(q,after.next,'s').items).toHaveLength(15);expect(()=>store.listBookmarks(bookId,bookmarks.next,'s')).toThrow('stale-page');
 store.close();
});
test('cursor scope/session/library/offset rejected without accepting a foreign page',()=>{
 const {store,bookId}=seeded(61),q={bookId,filter:'all' as const,query:''},first=store.listNotes(q,null,'s'),cursor=first.next!;
 for(const patch of [{session:'other'},{libraryId:randomUUID()},{scope:'[]'},{offset:0},{offset:1},{offset:Infinity},{offset:90}])expect(()=>store.listNotes(q,{...cursor,...patch},'s')).toThrow('invalid-page');
 expect(()=>store.listNotes({...q,query:'正文'},cursor,'s')).toThrow('invalid-page');expect(()=>store.listNotes(q,{...cursor,version:randomUUID()},'s')).toThrow('stale-page');
 expect(()=>store.listNotes({bookId:null,filter:'all',query:'全局'},null,'s')).toThrow('invalid-page');store.close();
});
test('full search preserves actual quote/thought boundaries, newline and sequence gaps',()=>{
 const {store,bookId,p}=notesFixture(['原文甲','原文乙']),id=randomUUID(),a=randomUUID(),b=randomUUID();
 store.createNote(0,bookId,id,randomUUID(),{start:p(0),end:p(3,1)},{kind:'thought',thoughtId:a,text:' 主 '});
 store.addThought(1,bookId,id,b,'reply','回复一');store.addThought(2,bookId,id,randomUUID(),'reply','回复二');
 const find=(query:string)=>store.listNotes({bookId,filter:'all',query},null,'s').total;
 expect(find('甲\n原文')).toBe(1);expect(find('乙  主  回复一 回复二')).toBe(1);expect(find('回复一 回复二')).toBe(1);expect(find('回复')).toBe(1);
 store.updateThought(3,bookId,id,a,'');expect(find('乙 回复一')).toBe(1);expect(find('乙  回复一')).toBe(0);
 store.updateThought(4,bookId,id,b,'');expect(find('乙 回复二')).toBe(1);store.close();
});
test('all visible anchors and complete overlap IDs are independent of list/search/reply pages',()=>{
 const {store,bookId,ids,p}=seeded(1001,1001),window={start:p(1),end:p(1,1000)};let cursor=null as import('../shared/notes.js').PageCursor|null;const found:string[]=[];
 do{const page=store.listNoteAnchors(bookId,window,cursor,'s');expect(page.items.length).toBeLessThanOrEqual(15);found.push(...page.items.map(x=>x.noteId));cursor=page.next;}while(cursor);expect(found).toEqual(ids);
 expect(store.listNoteAnchors(bookId,{start:p(0,1000),end:p(2,1000)},null,'s').items[0].hasThought).toBe(true);
 expect(store.listNotes({bookId,filter:'all',query:'尾回复'},null,'s').items.map(n=>n.noteId)).toEqual([ids[1000]]);
 const overlap=store.createNote(0,bookId,randomUUID(),randomUUID(),{start:p(1),end:p(1,1000)},{kind:'marker',marker:{style:'wave',color:'red'}});expect(overlap).toMatchObject({kind:'overlap',noteIds:ids});
 store.setNoteMarker(0,bookId,ids[1000],null);expect(store.getNote(bookId,ids[1000],'s').note.replyCount).toBe(1001);store.close();
},30000);
test('COMMIT response loss changes version, actual rollback keeps old cursor usable',()=>{
 const {store,bookId,ids}=seeded(61),q={bookId,filter:'all' as const,query:''},first=store.listNotes(q,null,'s'),probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;
 let fired=false;const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(this.source==='COMMIT'&&!fired){fired=true;throw Error('lost-ack');}return result;});
 try{expect(()=>store.deleteNote(0,bookId,ids[60])).toThrow('lost-ack');}finally{spy.mockRestore();}
 expect(()=>store.listNotes(q,first.next,'s')).toThrow('stale-page');const next=store.listNotes(q,null,'s');
 const rollback=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(this.source.startsWith('DELETE FROM reading_notes'))throw Error('rollback');return result;});
 try{expect(()=>store.deleteNote(1,bookId,ids[59])).toThrow('rollback');}finally{rollback.mockRestore();probe.close();}
 expect(store.listNotes(q,next.next,'s').items).toHaveLength(15);store.close();
});

test('a committed late reply with lost acknowledgement is found directly and invalidates the old reply page',()=>{
 const {store,bookId,ids}=seeded(1,1001),first=store.listNoteReplies(bookId,ids[0],null,'s'),thoughtId=randomUUID(),probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;let fired=false;
 const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(this.source==='COMMIT'&&!fired){fired=true;throw Error('lost-reply-ack');}return result;});
 try{expect(()=>store.addThought(0,bookId,ids[0],thoughtId,'reply','第1002回复')).toThrow('lost-reply-ack');}finally{spy.mockRestore();probe.close();}
 expect(store.inspectNoteIdentity({bookId,noteId:ids[0],anchorId:null,thoughtId}).thought?.value).toMatchObject({thoughtId,text:'第1002回复',sequence:1002});
 expect(()=>store.listNoteReplies(bookId,ids[0],first.next,'s')).toThrow('stale-page');expect(()=>store.addThought(0,bookId,ids[0],thoughtId,'reply','第1002回复')).toThrow('stale-revision');store.close();
});
test('bookmarks no-op writes keep their cursor; a new store invalidates prior versions without schema metadata',()=>{
 const {store,root,bookId,p}=seeded(61),first=store.listBookmarks(bookId,null,'s');
 const duplicate=store.addBookmark(bookId,0,p(0),'不覆盖标题');expect(duplicate.state.revision).toBe(0);expect(duplicate.bookmark.title).toBe('书签0');expect(duplicate.state).not.toHaveProperty('bookmarks');
 store.renameBookmark(bookId,0,duplicate.bookmark.bookmarkId,'书签0');store.removeBookmark(bookId,0,randomUUID());expect(store.listBookmarks(bookId,first.next,'s').items).toHaveLength(15);
 store.close();const reopened=LibraryStore.open(root);expect(()=>reopened.listBookmarks(bookId,first.next,'s')).toThrow('stale-page');reopened.close();
});
import {cpSync} from 'node:fs';
test('book import bumps both domains; global identity lookup does not hide foreign-book ownership',()=>{
 const first=seeded(61),second=notesFixture(['另一书的原文'],'另一书'),q={bookId:first.bookId,filter:'all' as const,query:''};
 const notes=first.store.listNotes(q,null,'s'),bookmarks=first.store.listBookmarks(first.bookId,null,'s'),other=second.store.listBooks()[0];
 cpSync(path.join(second.root,'resources/books',second.bookId),path.join(first.root,'resources/books',second.bookId),{recursive:true});first.store.insertBook(other,second.content);
 expect(()=>first.store.listNotes(q,notes.next,'s')).toThrow('stale-page');expect(()=>first.store.listBookmarks(first.bookId,bookmarks.next,'s')).toThrow('stale-page');
 const noteId=randomUUID(),anchorId=randomUUID(),thoughtId=randomUUID();first.store.createNote(0,second.bookId,noteId,anchorId,{start:second.p(0),end:second.p(3)},{kind:'thought',thoughtId,text:'别书主想法'});
 for(const filter of ['all','marked'] as const){
  const expected=first.store.listBooks().flatMap(book=>book.book_id===first.bookId?first.ids:filter==='all'?[noteId]:[]);
  const actual:string[]=[];let cursor:import('../shared/notes.js').PageCursor|null=null;
  do{
   const page=first.store.listNotes({bookId:null,query:'',filter},cursor,'s');
   expect(page.counts).toEqual({all:62,marked:61});
   expect(page.total).toBe(expected.length);
   actual.push(...page.items.map(item=>item.noteId));cursor=page.next;
  }while(cursor);
  expect(actual).toEqual(expected);
 }
 const found=first.store.inspectNoteIdentity({bookId:first.bookId,noteId:randomUUID(),anchorId,thoughtId});expect(found.note).toBeNull();expect(found.anchorOwner).toEqual({bookId:second.bookId,noteId});expect(found.thought).toMatchObject({bookId:second.bookId,noteId,value:{thoughtId}});
 expect(first.store.inspectNoteIdentity({bookId:first.bookId,noteId,anchorId,thoughtId}).note?.bookId).toBe(second.bookId);first.store.close();second.store.close();
});
