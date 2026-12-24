import { test, expect } from 'vitest';
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LibraryStore } from '../main/library/store.js';
import { initialWorkspace } from '../shared/workspace.js';
mkdirSync('artifacts',{recursive:true});
function fixture() {
  const root=mkdtempSync(path.resolve('artifacts/core-'));
  const db=new Database(path.join(root,'library.sqlite'));
  db.pragma('foreign_keys=ON');

  db.transaction(()=>{
    db.exec(readFileSync(new URL('../main/library/migrations/0001-initialize-library.sql',import.meta.url),'utf8'));
    db.exec(readFileSync(new URL('../main/library/migrations/0002-import-books.sql',import.meta.url),'utf8'));
    db.prepare('INSERT INTO library_meta VALUES(1,?)').run('12345678-1234-4234-9234-123456789abc');
    db.prepare('INSERT INTO workspace_state VALUES(1,0,?)').run(JSON.stringify(initialWorkspace()));
    db.exec(readFileSync(new URL('../main/library/migrations/0003-reader-state.sql',import.meta.url),'utf8'));
    db.exec(readFileSync(new URL('../main/library/migrations/0004-reading-notes.sql',import.meta.url),'utf8'));
    db.exec(readFileSync(new URL('../main/library/migrations/0005-note-pages.sql',import.meta.url),'utf8'));
    db.exec(readFileSync(new URL('../main/library/migrations/0006-book-presentation.sql',import.meta.url),'utf8'));
    db.exec(readFileSync(new URL('../main/library/migrations/0007-book-formats.sql',import.meta.url),'utf8'));
    db.exec(readFileSync(new URL('../main/library/migrations/0008-book-removal.sql',import.meta.url),'utf8'));
  }).immediate();
  db.close();return root;
}
test('real file store persists revisions and rejects invalid snapshots',()=>{
  const root=fixture(),store=LibraryStore.open(root),first=store.read();
  const next=structuredClone(first.snapshot);next.readerPanels.knowledgeCollapsed=true;
  expect(store.save(first.libraryId,0,next)).toBe(1);
  expect(()=>store.save(first.libraryId,0,first.snapshot)).toThrow('stale-revision');
  expect(()=>store.save(first.libraryId,1,{...next,undo:['transient']})).toThrow('invalid-workspace');
  store.close();const reopened=LibraryStore.open(root);expect(reopened.read().snapshot).toEqual(next);reopened.close();
});
test('safe integer exhaustion cannot wrap or overwrite',()=>{
  const root=fixture(),db=new Database(path.join(root,'library.sqlite'));
  db.prepare('UPDATE workspace_state SET revision=?').run(Number.MAX_SAFE_INTEGER);db.close();
  const store=LibraryStore.open(root),state=store.read();
  expect(()=>store.save(state.libraryId,state.revision,state.snapshot)).toThrow('revision-exhausted');
  expect(store.read()).toEqual(state);store.close();
});
test('read failure stays a failure rather than returning an initial state',()=>{
  const root=fixture(),store=LibraryStore.open(root),db=new Database(path.join(root,'library.sqlite'));
  db.exec('DELETE FROM workspace_state');db.close();
  expect(()=>store.read()).toThrow('corrupt');store.close();
});
test('busy timeout is a real SQLite failure and preserves data',()=>{
  const root=fixture(),store=LibraryStore.open(root),db=new Database(path.join(root,'library.sqlite')),state=store.read();
  db.exec('BEGIN IMMEDIATE');
  try { expect(()=>store.save(state.libraryId,0,state.snapshot)).toThrow('locked'); }
  finally { db.exec('ROLLBACK');db.close(); }
  expect(store.read()).toEqual(state);store.close();
},10000);

test('schema validation rejects unexpected user metadata even with a similar internal prefix',()=>{
  const root=fixture(),db=new Database(path.join(root,'library.sqlite'));
  try { db.exec('CREATE TABLE sqliteMetadata (label TEXT)'); } finally {db.close();}
  expect(()=>LibraryStore.open(root)).toThrow('corrupt');
});
