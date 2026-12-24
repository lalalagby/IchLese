import { test, expect,vi } from 'vitest';
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync } from 'node:fs';
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import { LibraryStore } from '../main/library/store.js';
import { ImportService } from '../main/library/imports.js';

mkdirSync('artifacts',{recursive:true});
test('a saved reading position and book tab survive reopening without changing content',async()=>{
  const root=mkdtempSync(path.resolve('artifacts/reader-'));
  const store=LibraryStore.create(root),imports=new ImportService(root,store);
  const preview=await imports.prepare(path.resolve('../prototype/v1d/corpus_data/clear_two_column.pdf'));
  if(preview.kind!=='preview') throw Error('preview');
  const book=imports.confirm(preview.token),content=store.getBook(book.book_id).content;
  const before=store.read(), tab={kind:'book' as const,objectId:book.book_id};
  const position={contentId:content.identity.content_id,unitId:content.identity.units[1].id,offset:4};
  const saved=store.saveReader(book.book_id,0,{position,workspace:{...before.snapshot,tabs:[...before.snapshot.tabs,tab],activeTab:tab}});
  expect(saved.revision).toBe(1);expect(saved.position).toEqual(position);
  expect(()=>store.saveReader(book.book_id,0,{position:{...position,offset:0}})).toThrow('stale-revision');
  expect(()=>store.saveReader(book.book_id,1,{position:{...position,offset:999}})).toThrow('invalid-position');
  store.close();const reopened=LibraryStore.open(root);
  expect(reopened.getReader(book.book_id).position).toEqual(position);
  expect(reopened.read().snapshot.activeTab).toEqual(tab);
  expect(reopened.getBook(book.book_id).content).toEqual(content);reopened.close();
},30000);

async function fixture() {
  const root=mkdtempSync(path.resolve('artifacts/reader-contract-')),store=LibraryStore.create(root),imports=new ImportService(root,store);
  const preview=await imports.prepare(path.resolve('../prototype/v1d/corpus_data/clear_two_column.pdf'));if(preview.kind!=='preview')throw Error('preview');
  const book=imports.confirm(preview.token),content=store.getBook(book.book_id).content;
  return {root,store,book,content,position:{contentId:content.identity.content_id,unitId:content.identity.units[0].id,offset:2}};
}
test('all setting limits, unknown fields and invalid positions fail without changing the committed state',async()=>{
  const {store,book,position}=await fixture(),before=store.getReader(book.book_id);
  for(const settings of [{...before.settings,fontSize:11},{...before.settings,fontSize:23},{...before.settings,lineHeight:.9},{...before.settings,lineHeight:2.3},{...before.settings,fontSize:NaN},{...before.settings,font:'remote'},{...before.settings,extra:true}])expect(()=>store.saveReader(book.book_id,0,{settings} as never)).toThrow('invalid-reader-state');
  for(const p of [{...position,contentId:'other'},{...position,unitId:'missing'},{...position,offset:-1},{...position,offset:1.5},{...position,offset:999},{...position,offset:'2'}])expect(()=>store.saveReader(book.book_id,0,{position:p} as never)).toThrow('invalid-position');
  expect(()=>store.saveReader(book.book_id,0,{})).toThrow('invalid-reader-state');expect(()=>store.saveReader(book.book_id,0,{selection:position} as never)).toThrow('invalid-reader-state');
  expect(store.getReader(book.book_id)).toEqual(before);
  const changed=store.saveReader(book.book_id,0,{position,settings:{...before.settings,fontSize:22,lineHeight:2.2,margin:'wide',font:'bundled',theme:'dark'}});
  expect(changed.revision).toBe(1);expect(store.saveReader(book.book_id,1,{position,settings:changed.settings}).revision).toBe(1);
  expect(store.saveReader(book.book_id,1,{position:{offset:position.offset,unitId:position.unitId,contentId:position.contentId}}).revision).toBe(1);
  expect(()=>store.getReader({toString:()=>book.book_id} as never)).toThrow('book-not-found');store.close();
},30000);

test('lost save response can be reread and retried without overwriting a newer committed value',async()=>{
  const {store,book,position}=await fixture();
  store.saveReader(book.book_id,0,{position}); // The caller never receives this response.
  const newer={...position,offset:position.offset+1};store.saveReader(book.book_id,1,{position:newer});
  expect(()=>store.saveReader(book.book_id,0,{position})).toThrow('stale-revision');
  const recovered=store.getReader(book.book_id);expect(recovered.position).toEqual(newer);expect(recovered.revision).toBe(2);
  expect(store.saveReader(book.book_id,recovered.revision,{position:recovered.position!}).revision).toBe(2);store.close();
},30000);
test('real lock, mid-transaction fault and full disk preserve state then permit retry',async()=>{
  const {store,root,book,position}=await fixture(),before=store.getReader(book.book_id),db=new Database(path.join(root,'library.sqlite'));
  db.exec('BEGIN IMMEDIATE');try{expect(()=>store.saveReader(book.book_id,0,{position})).toThrow('locked');}finally{db.exec('ROLLBACK');db.close();}
  const prepare=Database.prototype.prepare;
  let spy=vi.spyOn(Database.prototype,'prepare').mockImplementation(function(this:Database.Database,sql:string){if(sql.startsWith('UPDATE reader_settings'))throw Error('injected-mid-save');return prepare.call(this,sql);});
  try{expect(()=>store.saveReader(book.book_id,0,{position,settings:{...before.settings,fontSize:22}})).toThrow('injected-mid-save');}finally{spy.mockRestore();}
  expect(store.getReader(book.book_id)).toEqual(before);
  spy=vi.spyOn(Database.prototype,'prepare').mockImplementation(function(this:Database.Database,sql:string){if(sql.startsWith('INSERT INTO bookmarks'))this.pragma('max_page_count='+this.pragma('page_count',{simple:true}));return prepare.call(this,sql);});
  try{expect(()=>store.addBookmark(book.book_id,0,position,'正文'.repeat(100000))).toThrow('full');}finally{spy.mockRestore();}
  expect(store.getReader(book.book_id)).toEqual(before);store.close();
  const reopened=LibraryStore.open(root);expect(reopened.saveReader(book.book_id,0,{position}).position).toEqual(position);reopened.close();
},30000);
test('book ownership, content order, SQL constraints and corrupt saved positions are enforced',async()=>{
  const {store,root,book,content,position}=await fixture(),imports=new ImportService(root,store);
  const preview=await imports.prepare(path.resolve('../prototype/v1e/corpus_data/structure_truth.docx'));if(preview.kind!=='preview')throw Error('preview');const other=imports.confirm(preview.token);
  const later={...position,unitId:content.identity.units[2].id},a=store.addBookmark(book.book_id,0,later,null),b=store.addBookmark(book.book_id,1,position,null);
  expect(store.listBookmarks(book.book_id,null,'test').items.map(x=>x.bookmarkId)).toEqual([b.bookmark.bookmarkId,a.bookmark.bookmarkId]);
  expect(()=>store.removeBookmark(other.book_id,2,a.bookmark.bookmarkId)).toThrow('invalid-bookmark');expect(()=>store.saveReader(other.book_id,2,{position})).toThrow('invalid-position');
  const db=new Database(path.join(root,'library.sqlite'));db.pragma('foreign_keys=ON');
  expect(()=>db.prepare('INSERT INTO reading_positions VALUES(?,?,?,?)').run('missing',position.contentId,position.unitId,0)).toThrow('FOREIGN KEY');
  expect(()=>db.prepare('INSERT INTO bookmarks VALUES(?,?,?,?,?,?)').run('12345678-1234-4234-9234-123456789abc',book.book_id,position.contentId,position.unitId,position.offset,null)).toThrow('UNIQUE');
  expect(()=>db.prepare('UPDATE reader_settings SET font_size=?').run('invalid')).toThrow();
  store.saveReader(book.book_id,2,{position});store.close();db.prepare('UPDATE reading_positions SET offset=99999').run();db.close();
  const before=readFileSync(path.join(root,'library.sqlite'));expect(()=>LibraryStore.open(root)).toThrow('corrupt');expect(readFileSync(path.join(root,'library.sqlite'))).toEqual(before);
},30000);

test('original PDF reads only verified managed bytes and rejects tampering',async()=>{
  const root=mkdtempSync(path.resolve('artifacts/original-pdf-')),store=LibraryStore.create(root),imports=new ImportService(root,store);
  const source=path.resolve('../prototype/v1d/corpus_data/clear_two_column.pdf'),preview=await imports.prepare(source);
  if(preview.kind!=='preview')throw Error('preview');const book=imports.confirm(preview.token);
  expect(Buffer.from(store.getOriginalPdf(book.book_id))).toEqual(readFileSync(source));
  expect(()=>store.getOriginalPdf('../library.sqlite')).toThrow('book-not-found');
  const {truncateSync}=await import('node:fs');
  truncateSync(path.join(root,'resources',book.original_path),256*1024*1024+1);
  expect(()=>store.getOriginalPdf(book.book_id)).toThrow('pdf-size-limit');
  writeFileSync(path.join(root,'resources',book.original_path),'corrupted PDF');
  expect(()=>store.getOriginalPdf(book.book_id)).toThrow('corrupt');store.close();
},30000);

test('bookmarks are unique, ordered, revision controlled and independent of position',async()=>{
  const root=mkdtempSync(path.resolve('artifacts/bookmarks-')),store=LibraryStore.create(root),imports=new ImportService(root,store);
  const preview=await imports.prepare(path.resolve('../prototype/v1d/corpus_data/clear_two_column.pdf'));
  if(preview.kind!=='preview')throw Error('preview');
  const book=imports.confirm(preview.token),content=store.getBook(book.book_id).content;
  const position={contentId:content.identity.content_id,unitId:content.identity.units[1].id,offset:4};
  const added=store.addBookmark(book.book_id,0,position,'  重点  ');
  expect(added.state.revision).toBe(1);expect(added.bookmark.title).toBe('重点');
  const duplicate=store.addBookmark(book.book_id,1,position,'不能覆盖');
  expect(duplicate.bookmark.bookmarkId).toBe(added.bookmark.bookmarkId);expect(duplicate.state.revision).toBe(1);
  expect(()=>store.renameBookmark(book.book_id,0,added.bookmark.bookmarkId,'stale')).toThrow('stale-revision');
  expect(store.renameBookmark(book.book_id,1,added.bookmark.bookmarkId,' ').bookmark.title).toBeNull();
  store.close();const reopened=LibraryStore.open(root);
  expect(reopened.listBookmarks(book.book_id,null,'test').items[0].position).toEqual(position);
  expect(reopened.removeBookmark(book.book_id,2,added.bookmark.bookmarkId).state.revision).toBe(3);
  expect(reopened.removeBookmark(book.book_id,3,added.bookmark.bookmarkId).state.revision).toBe(3);
  expect(reopened.getReader(book.book_id).position).toBeNull();reopened.close();
},30000);
