import {mkdirSync,mkdtempSync} from 'node:fs';
import path from 'node:path';
import {expect,test} from 'vitest';
import {LibraryStore} from '../main/library/store.js';
import {notesFixture} from './notes-fixture.js';

test('only a committed explicit book navigation changes recent order, including a repeated visit',()=>{
  const {root,store,bookId,p}=notesFixture();
  const bookTab={kind:'book' as const,objectId:bookId};
  const snapshot={...store.read().snapshot,tabs:[{kind:'library' as const},bookTab],activeTab:bookTab};
  const recent=()=>store.listBookItems()[0].lastOpenedRevision;
  try {
    expect(recent()).toBeNull();
    const first=store.save(store.libraryId,0,snapshot,bookId);
    expect(recent()).toBe(first);
    store.getBook(bookId);store.getReader(bookId);
    const scroll=store.saveReader(bookId,first,{position:p(2)});
    expect(recent()).toBe(first);
    const revisit=store.saveReader(bookId,scroll.revision,{workspace:snapshot,position:p(2)},bookId);
    expect(revisit.revision).toBe(scroll.revision+1);
    expect(recent()).toBe(revisit.revision);
    expect(()=>store.saveReader(bookId,revisit.revision,{position:p(1)},bookId)).toThrow('invalid-workspace');
    expect(()=>store.save(store.libraryId,first,snapshot,bookId)).toThrow('stale-revision');
    expect(()=>store.save(store.libraryId,revisit.revision,{...snapshot,activeTab:{kind:'library'}},bookId)).toThrow('invalid-workspace');
    expect(store.read().revision).toBe(revisit.revision);
    expect(store.getReader(bookId).position).toEqual(p(2));
    expect(recent()).toBe(revisit.revision);
  }finally{store.close();}
  const restarted=LibraryStore.open(root);
  try{expect(restarted.listBookItems()[0].lastOpenedRevision).toBe(restarted.read().revision);}finally{restarted.close();}
});

test('empty library theme changes only the global theme and rejects stale or invalid writes',()=>{
  mkdirSync('artifacts',{recursive:true});
  const root=mkdtempSync(path.resolve('artifacts/empty-theme-')),store=LibraryStore.create(root);
  try{
    const initial=store.settings();
    const saved=store.saveReaderTheme(0,'eye');
    expect(saved.settings).toEqual({...initial,theme:'eye'});
    expect(saved.workspace.revision).toBe(1);
    expect(store.saveReaderTheme(1,'eye').workspace.revision).toBe(1);
    expect(()=>store.saveReaderTheme(0,'dark')).toThrow('stale-revision');
    expect(()=>store.saveReaderTheme(1,'unknown' as 'eye')).toThrow('invalid-reader-state');
    expect(store.listBookItems()).toEqual([]);
  }finally{store.close();}
  const reopened=LibraryStore.open(root);
  try{expect(reopened.settings().theme).toBe('eye');}finally{reopened.close();}
});
