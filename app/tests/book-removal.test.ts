import {test,expect,vi} from 'vitest';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {LibraryStore} from '../main/library/store.js';
import {notesFixture} from './notes-fixture.js';
import {digest} from '../main/library/content.js';

test('format 7 upgrade, remove, reopen, restore and purge with live page references',async()=>{
  const f=notesFixture(undefined,'移除验收',7),id=f.bookId,pageId=randomUUID(),noteId=randomUUID();
  const note={kind:'thought' as const,thoughtId:randomUUID(),text:'查找我的笔记'};
  f.store.createNote(0,id,noteId,randomUUID(),{start:f.p(0),end:f.p(2)},note);
  f.store.createPage(f.store.read().revision,pageId,{kind:'from-note',noteId});
  f.store.addBookmark(id,f.store.read().revision,f.p(2),'保留位置');
  f.store.saveReader(id,f.store.read().revision,{position:f.p(2)});
  const before=f.store.getReader(id),original=f.store.getBook(id).book.original_path;
  f.store.close();
  const exec=Database.prototype.exec;
  const fault=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){
    const result=exec.call(this,sql);if(sql.includes('CREATE TABLE removed_books'))throw Error('rollback-format-8');return result;
  });
  try{await expect(LibraryStore.upgrade(f.root)).rejects.toThrow('rollback-format-8');}finally{fault.mockRestore();}
  const legacy=LibraryStore.open(f.root,undefined,true);expect(legacy.formatVersion).toBe(7);expect(legacy.getReader(id)).toEqual(before);legacy.close();
  await LibraryStore.upgrade(f.root);
  let store=LibraryStore.open(f.root);
  const file=path.join(f.root,'resources',original),external=path.join(f.root,'external-original.docx');
  copyFileSync(file,external);
  store.changeRemoval(id,store.read().revision,'remove');store.close();
  store=LibraryStore.open(f.root);
  expect(store.listBookItems()).toEqual([]);
  expect((await store.searchLibrary('s','移除验收',null,()=>true)).items).toEqual([]);
  expect(store.removalImpact(id)).toMatchObject({bookmarks:1,notes:1,pages:[{page_id:pageId}]});
  const blocked=store.read().revision;
  expect(()=>store.changeRemoval(id,blocked,'purge')).toThrow('linked-pages');
  expect(store.read().revision).toBe(blocked);expect(readFileSync(file)).toEqual(readFileSync(external));
  store.changeRemoval(id,blocked,'restore');
  expect(store.getReader(id).position).toEqual(before.position);
  expect(store.getNote(id,noteId,'s').note.mainThought?.text).toBe(note.text);
  expect(store.listBookItems()[0].book_id).toBe(id);
  store.changeRemoval(id,store.read().revision,'remove');
  const preview=store.removalImpact(id);
  store.setPageLink(preview.revision,noteId,pageId,false);
  expect(()=>store.changeRemoval(id,preview.revision,'purge')).toThrow('stale-revision');
  expect(store.changeRemoval(id,store.read().revision,'purge').pending).toBe(0);
  expect(existsSync(file)).toBe(false);expect(existsSync(external)).toBe(true);
  expect(store.getPage(pageId).sourceCount).toBe(0);
  store.close();store=LibraryStore.open(f.root);expect(store.removedBooks()).toEqual({books:[],pending:0});store.close();
});

test('shared covers survive until the last book is purged; changed files are retained and retried',()=>{
  const f=notesFixture(['第一本']),other=notesFixture(['第二本']);
  const second=other.store.getBook(other.bookId),dir=path.join(f.root,'resources/books',other.bookId);
  mkdirSync(dir);copyFileSync(path.join(other.root,'resources',second.book.original_path),path.join(dir,'original.docx'));
  other.store.close();f.store.insertBook(second.book,second.content);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==','base64');
  const cover={sha256:digest(png),mediaType:'image/png' as const,bytes:png.length};
  const coverDir=path.join(f.root,'resources/covers'),file=path.join(coverDir,cover.sha256+'.png');
  mkdirSync(coverDir);writeFileSync(file,png);
  for(const id of [f.bookId,other.bookId]){
    f.store.changeBookCover(id,f.store.read().revision,cover);
    f.store.changeRemoval(id,f.store.read().revision,'remove');
  }
  f.store.changeRemoval(f.bookId,f.store.read().revision,'purge');
  expect(readFileSync(file)).toEqual(png);
  expect(readFileSync(path.join(dir,'original.docx'))).toEqual(readFileSync(path.join(other.root,'resources',second.book.original_path)));
  writeFileSync(file,'changed');expect(f.store.changeRemoval(other.bookId,f.store.read().revision,'purge').pending).toBe(1);
  expect(readFileSync(file,'utf8')).toBe('changed');f.store.close();
  const reopened=LibraryStore.open(f.root);writeFileSync(file,png);
  expect(reopened.retryBookFileDeletions()).toBe(0);expect(existsSync(file)).toBe(false);
  expect(reopened.retryBookFileDeletions()).toBe(0);reopened.close();
});

test('a lost journal acknowledgement after unlink is recovered on reopen',()=>{
  const f=notesFixture(),relative=f.store.getBook(f.bookId).book.original_path;
  f.store.changeRemoval(f.bookId,0,'remove');
  const probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;
  const fault=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){
    if(this.source==='DELETE FROM pending_book_file_deletions WHERE resource_path=?')throw Error('after-unlink');
    return run.apply(this,args);
  });
  try{expect(()=>f.store.changeRemoval(f.bookId,1,'purge')).toThrow('after-unlink');}
  finally{fault.mockRestore();probe.close();f.store.close();}
  expect(existsSync(path.join(f.root,'resources',relative))).toBe(false);
  const reopened=LibraryStore.open(f.root);
  try{
    expect(reopened.removedBooks()).toEqual({books:[],pending:1});
    expect(reopened.retryBookFileDeletions()).toBe(0);
  }finally{reopened.close();}
});


test.each([0,1,2,3,4,5,6,7])('remove and restore preserve reader data and managed bytes for reopen mask %i',mask=>{
  const f=notesFixture(),id=f.bookId;
  let store=f.store;
  function reopen(bit:number){
    if(mask & (1<<bit)){store.close();store=LibraryStore.open(f.root);}
  }
  try{
    store.saveReader(id,store.read().revision,{position:f.p(2)});
    const reader=store.getReader(id);
    const file=path.join(f.root,'resources',store.getBook(id).book.original_path),bytes=readFileSync(file);
    reopen(0);
    store.changeRemoval(id,store.read().revision,'remove');
    reopen(1);
    expect(store.listBookItems()).toEqual([]);
    store.changeRemoval(id,store.read().revision,'restore');
    reopen(2);
    expect(store.getReader(id).position).toEqual(reader.position);
    expect(store.listBookItems().map(b=>b.book_id)).toEqual([id]);
    expect(readFileSync(file)).toEqual(bytes);
  }finally{store.close();}
});
