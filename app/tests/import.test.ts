import { test, expect, vi } from 'vitest';
import { mkdirSync, mkdtempSync, statfsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LibraryStore } from '../main/library/store.js';
import { ImportService } from '../main/library/imports.js';

vi.mock('node:fs',async original=>{
  const fs=await original<typeof import('node:fs')>();
  return {...fs,statfsSync:vi.fn(fs.statfsSync)};
});

test('low disk space refuses a new copy before creating its stage',async()=>{
  mkdirSync('artifacts',{recursive:true});
  const root=mkdtempSync(path.resolve('artifacts/import-space-')),store=LibraryStore.create(root);
  try {
    const pending=path.join(root,'.pending'),before=readdirSync(pending);
    vi.mocked(statfsSync).mockReturnValueOnce({...statfsSync(root,{bigint:true}),bavail:0n});
    await expect(new ImportService(root,store).prepare(path.resolve('../prototype/v1e/corpus_data/structure_truth.docx')))
      .rejects.toThrow('insufficient-space');
    expect(readdirSync(pending)).toEqual(before);
  } finally {store.close();}
});

test('DOCX is invisible until confirmed and frozen content survives reopening', async () => {
  mkdirSync('artifacts',{recursive:true});
  const root=mkdtempSync(path.resolve('artifacts/import-'));
  const source=path.resolve('../prototype/v1e/corpus_data/structure_truth.docx');
  const original=readFileSync(source);
  const store=LibraryStore.create(root), imports=new ImportService(root,store);
  const preview=await imports.prepare(source);
  expect(preview.kind).toBe('preview');
  expect(store.listBooks()).toEqual([]);
  if(preview.kind!=='preview') throw new Error('expected preview');
  expect(preview.content.document.children.length).toBeGreaterThan(0);
  const book=imports.confirm(preview.token);
  expect(imports.confirm(preview.token)).toEqual(book);
  expect(store.listBooks()).toHaveLength(1);
  const content=store.getBook(book.book_id);
  store.close();
  const reopened=LibraryStore.open(root);
  expect(reopened.getBook(book.book_id)).toEqual(content);
  const staged=readdirSync(path.join(root,'.pending'));
  const duplicate=await new ImportService(root,reopened).prepare(source);
  expect(duplicate).toEqual({kind:'duplicate',book});
  expect(readdirSync(path.join(root,'.pending'))).toEqual(staged);
  expect(readFileSync(source)).toEqual(original);
  reopened.close();
},30000);

test('real SQLite lock leaves no visible book and retry commits once', async () => {
  const {default:Database}=await import('better-sqlite3');
  const root=mkdtempSync(path.resolve('artifacts/import-lock-'));
  const store=LibraryStore.create(root), imports=new ImportService(root,store);
  const preview=await imports.prepare(path.resolve('../prototype/v1e/corpus_data/structure_truth.docx'));
  if(preview.kind!=='preview') throw new Error('expected preview');
  const lock=new Database(path.join(root,'library.sqlite'));
  lock.exec('BEGIN IMMEDIATE');
  try {expect(()=>imports.confirm(preview.token)).toThrow();expect(store.listBooks()).toEqual([]);}
  finally {lock.exec('ROLLBACK');lock.close();}
  const book=imports.confirm(preview.token);
  expect(store.listBooks()).toEqual([book]);store.close();
},30000);

test('cancel invalidates preview; PDF conversion keeps real ordered text and source page', async () => {
  const root=mkdtempSync(path.resolve('artifacts/import-pdf-'));
  const store=LibraryStore.create(root), imports=new ImportService(root,store);
  const source=path.resolve('../prototype/v1d/corpus_data/clear_two_column.pdf');
  const first=await imports.prepare(source);
  if(first.kind!=='preview') throw new Error('expected preview');
  imports.cancel(first.token);
  expect(()=>imports.confirm(first.token)).toThrow('stale-preview');
  expect(store.listBooks()).toEqual([]);
  const second=await imports.prepare(source);
  if(second.kind!=='preview') throw new Error('expected preview');
  expect(second.content.identity.units.map(u=>u.text)).toEqual(['LEFT FIRST','LEFT SECOND','RIGHT FIRST','RIGHT SECOND']);
  const book=imports.confirm(second.token);
  expect(store.getBook(book.book_id).content.identity.units[0].source_map?.page).toBe(1);
  store.close();
},30000);

test('rejected document and modified managed original never produce successful content', async () => {
  const {writeFileSync}=await import('node:fs');
  const root=mkdtempSync(path.resolve('artifacts/import-corrupt-'));
  const store=LibraryStore.create(root), imports=new ImportService(root,store);
  expect((await imports.prepare(path.resolve('../prototype/v1e/corpus_data/revision_ins.docx'))).kind).toBe('rejected');
  expect(store.listBooks()).toEqual([]);
  const preview=await imports.prepare(path.resolve('../prototype/v1e/corpus_data/structure_truth.docx'));
  if(preview.kind!=='preview') throw new Error('expected preview');
  const book=imports.confirm(preview.token);
  const Database=(await import('better-sqlite3')).default;
  const db=new Database(path.join(root,'library.sqlite'));
  const verified=store.getBook(book.book_id).content;
  const encoded=store.encodedBook(book.book_id);
  expect(encoded.book).toEqual(book);expect(JSON.parse(encoded.contentJson)).toEqual(verified);
  const stored=db.prepare('SELECT content_json FROM book_content WHERE book_id=?').get(book.book_id) as {content_json:string};
  const altered=JSON.parse(stored.content_json);altered.identity.units[0].id='changed-unit';
  db.prepare('UPDATE book_content SET content_json=? WHERE book_id=?').run(JSON.stringify(altered),book.book_id);
  expect(()=>store.getBook(book.book_id)).toThrow('corrupt');
  expect(()=>store.encodedBook(book.book_id)).toThrow('corrupt');
  db.prepare('UPDATE book_content SET content_json=? WHERE book_id=?').run(stored.content_json,book.book_id);
  db.close();expect(store.getBook(book.book_id).content).toEqual(verified);
  writeFileSync(path.join(root,'resources',book.original_path),'corrupted');
  expect(()=>store.getBook(book.book_id)).toThrow('corrupt');store.close();
  expect(()=>LibraryStore.open(root)).toThrow('corrupt');
},30000);

test('PDF source mapping outside the actual page boundary is rejected', async () => {
  const {validateContent}=await import('../main/library/content.js');
  const root=mkdtempSync(path.resolve('artifacts/import-bounds-'));
  const store=LibraryStore.create(root), imports=new ImportService(root,store);
  try {
    const preview=await imports.prepare(path.resolve('../prototype/v1d/corpus_data/clear_two_column.pdf'));
    if(preview.kind!=='preview') throw new Error('expected preview');
    const content=structuredClone(preview.content);
    content.document.children[0].source_map!.bbox=[0,0,1e100,1e100];
    content.identity.units[0].source_map!.bbox=[0,0,1e100,1e100];
    expect(()=>validateContent(content,content.identity.book_fingerprint)).toThrow('invalid-content');
  } finally {store.close();}
},30000);

test('cancelling during initial hashing leaves no stage and permits the next import', async () => {
  const root=mkdtempSync(path.resolve('artifacts/import-cancel-'));
  const store=LibraryStore.create(root), imports=new ImportService(root,store);
  const source=path.resolve('../prototype/v1e/corpus_data/structure_truth.docx');
  const stages=readdirSync(path.join(root,'.pending'));
  const pending=imports.prepare(source);
  try {
    imports.cancelConversion();
    await expect(pending).rejects.toThrow('conversion-cancelled');
    expect(readdirSync(path.join(root,'.pending'))).toEqual(stages);
    expect(store.listBooks()).toEqual([]);
    expect((await imports.prepare(source)).kind).toBe('preview');
  } finally {await pending.catch(()=>{});store.close();}
},30000);

test('each changed part of a staged PDF prevents publication until the original bytes are restored',async()=>{
  const {writeFileSync}=await import('node:fs');
  const source=path.resolve('../prototype/v1d/corpus_data/single_column.pdf');
  const root=mkdtempSync(path.resolve('artifacts/import-byte-check-'));
  const store=LibraryStore.create(root), imports=new ImportService(root,store);
  const bytes=readFileSync(source);
  try {
    const preview=await imports.prepare(source);
    if(preview.kind!=='preview')throw Error('expected preview');
    const file=path.join(root,'.pending',preview.token,'original.pdf');
    for(const offset of [0,Math.floor(bytes.length/2),bytes.length-1]){
      const changed=Buffer.from(bytes);
      changed[offset]^=1;
      writeFileSync(file,changed);
      expect(()=>imports.confirm(preview.token)).toThrow('corrupt');
      expect(store.listBooks()).toHaveLength(0);
      expect(readFileSync(source)).toEqual(bytes);
    }
    writeFileSync(file,bytes);
    const saved=imports.confirm(preview.token);
    expect(imports.confirm(preview.token)).toEqual(saved);
    expect(store.getBook(saved.book_id).content).toEqual(preview.content);
  } finally {store.close();}
},30000);
