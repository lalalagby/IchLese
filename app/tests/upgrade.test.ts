import { test, expect } from 'vitest';
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { LibraryStore } from '../main/library/store.js';
import { initialWorkspace } from '../shared/workspace.js';

test('format 1 requires explicit upgrade and preserves identity and workspace', async () => {
  mkdirSync('artifacts', { recursive: true });
  const root = mkdtempSync(path.resolve('artifacts/upgrade-'));
  const file = path.join(root, 'library.sqlite');
  const db = new Database(file), id = randomUUID(), snapshot = initialWorkspace();
  db.exec(readFileSync('main/library/migrations/0001-initialize-library.sql', 'utf8'));
  db.prepare('INSERT INTO library_meta VALUES (1, ?)').run(id);
  db.prepare('INSERT INTO workspace_state VALUES (1, 7, ?)').run(JSON.stringify(snapshot));
  db.close();
  const before = readFileSync(file);
  expect(() => LibraryStore.open(root)).toThrow('upgrade-required');
  expect(readFileSync(file)).toEqual(before);
  await LibraryStore.upgrade(root);
  const store = LibraryStore.open(root);
  expect(store.read()).toEqual({libraryId:id, revision:7, snapshot});
  store.close();
  const check = new Database(file, {readonly:true});
  expect(check.pragma('user_version', {simple:true})).toBe(8);
  expect(check.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()).toEqual([
    {name:'book_content'}, {name:'book_presentation'}, {name:'bookmarks'}, {name:'books'}, {name:'library_meta'}, {name:'note_page_links'}, {name:'note_pages'}, {name:'note_settings'}, {name:'note_thoughts'}, {name:'page_images'}, {name:'pending_book_file_deletions'}, {name:'reader_settings'}, {name:'reading_notes'}, {name:'reading_positions'}, {name:'removed_books'}, {name:'workspace_state'},
  ]);
  check.close();
});

test('failure after first DDL statement rolls back version and both new tables', async () => {
  const {vi}=await import('vitest');
  const root=mkdtempSync(path.resolve('artifacts/upgrade-rollback-'));
  const file=path.join(root,'library.sqlite'),db=new Database(file),id=randomUUID();
  db.exec(readFileSync('main/library/migrations/0001-initialize-library.sql','utf8'));
  db.prepare('INSERT INTO library_meta VALUES (1,?)').run(id);
  db.prepare('INSERT INTO workspace_state VALUES (1,4,?)').run(JSON.stringify(initialWorkspace()));db.close();
  const original=Database.prototype.exec;
  const spy=vi.spyOn(Database.prototype,'exec').mockImplementation(function(this:Database.Database,sql:string){
    if(sql.includes('CREATE TABLE books')) {original.call(this,sql.split(';')[0]+';');throw new Error('fault-after-first-table');}
    return original.call(this,sql);
  });
  try {await expect(LibraryStore.upgrade(root)).rejects.toThrow('fault-after-first-table');}
  finally {spy.mockRestore();}
  const check=new Database(file,{readonly:true});
  expect(check.pragma('user_version',{simple:true})).toBe(1);
  expect(check.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()).toEqual([{name:'library_meta'},{name:'workspace_state'}]);
  expect(check.prepare('SELECT revision FROM workspace_state').get()).toEqual({revision:4});check.close();
  await LibraryStore.upgrade(root,id);const opened=LibraryStore.open(root,id);opened.close();
});

test('backup directory failure leaves original format and bytes untouched',async()=>{
  const {writeFileSync}=await import('node:fs');
  const root=mkdtempSync(path.resolve('artifacts/upgrade-backup-'));
  const file=path.join(root,'library.sqlite'),db=new Database(file);
  db.exec(readFileSync('main/library/migrations/0001-initialize-library.sql','utf8'));
  db.prepare('INSERT INTO library_meta VALUES (1,?)').run(randomUUID());
  db.prepare('INSERT INTO workspace_state VALUES (1,0,?)').run(JSON.stringify(initialWorkspace()));db.close();
  writeFileSync(path.join(root,'.pending'),'occupied');
  const before=readFileSync(file);
  await expect(LibraryStore.upgrade(root)).rejects.toThrow();
  expect(readFileSync(file)).toEqual(before);
});
