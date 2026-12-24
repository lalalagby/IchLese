import {test,expect,vi} from 'vitest';
import {spawn} from 'node:child_process';
import Database from 'better-sqlite3';
import {notesFixture} from './notes-fixture.js';
import {mkdirSync,mkdtempSync} from 'node:fs';
import path from 'node:path';
import {LibraryStore} from '../main/library/store.js';
import {ImportService} from '../main/library/imports.js';

// Keep the real subprocess and import path; a small quota exercises both sides cheaply.
vi.mock('../main/library/converter-runtime.js', async importOriginal => ({
  ...await importOriginal<typeof import('../main/library/converter-runtime.js')>(),
  converterOutputByteLimit: 64 * 1024,
}));

vi.mock('node:child_process',async importOriginal=>{
 const actual=await importOriginal<typeof import('node:child_process')>();
 return {...actual,spawn:vi.fn(actual.spawn)};
});

test('a stored body at the byte limit opens, one byte more is rejected on read and reopen',()=>{
 const f=notesFixture(),db=new Database(path.join(f.root,'library.sqlite'));
 try{
  const {content_json:json}=db.prepare('SELECT content_json FROM book_content').get() as {content_json:string};
  const boundary=json+' '.repeat(65536-Buffer.byteLength(json));
  const update=db.prepare('UPDATE book_content SET content_json=?');
  update.run(boundary);
  expect(f.store.getBook(f.bookId).content).toEqual(f.content);
  const exact=LibraryStore.open(f.root);exact.close();
  update.run(boundary+' ');
  expect(()=>f.store.getBook(f.bookId)).toThrow('book-content-size-limit');
  expect(()=>LibraryStore.open(f.root)).toThrow('book-content-size-limit');
 }finally{db.close();f.store.close();}
});

test('preview output quota accepts the boundary, rejects overflow and releases the converter', async () => {
 const source=path.resolve('../prototype/v1e/corpus_data/structure_truth.docx');
 mkdirSync('artifacts',{recursive:true});
 const root=mkdtempSync(path.resolve('artifacts/import-output-budget-'));
 const store=LibraryStore.create(root),imports=new ImportService(root,store);
 const actual=await vi.importActual<typeof import('node:child_process')>('node:child_process');
 try {
  for (const [size,reason] of [[65536,'normal'],[65537,'转换后的正文超过导入上限。']] as const) {
   const message=JSON.stringify({kind:'rejected',reason:'normal',warnings:[]});
   const script='import sys; sys.stdin.read(); sys.stdout.write('+JSON.stringify(message)+'.ljust('+size+'))';
   vi.mocked(spawn).mockImplementationOnce(()=>actual.spawn(path.resolve('../il_env/Scripts/python.exe'),['-c',script],{windowsHide:true,stdio:['pipe','pipe','pipe']}));
   expect(await imports.prepare(source)).toEqual({kind:'rejected',reason,warnings:[]});
   expect(imports.inFlight).toBe(false);
  }
  expect(store.listBooks()).toEqual([]);
  expect((await imports.prepare(source)).kind).toBe('preview');
 } finally {store.close();}
},30000);

test.each([
 ['null','null',0,'invalid-content'],
 ['array','[]',0,'invalid-content'],
 ['missing warnings','{}',0,'invalid-content'],
 ['malformed JSON','{',0,'conversion-failed'],
 ['empty stdout','',0,'conversion-failed'],
 ['invalid preview','{"kind":"preview","warnings":[],"content":{}}',0,'invalid-content'],
 ['reported failure','{"kind":"failed","warnings":[]}',0,'conversion-failed'],
 ...[1,7,23].flatMap(status=>[
   ['rejection with exit '+status,'{"kind":"rejected","warnings":[],"reason":"unused"}',status,'conversion-failed'],
   ['malformed output with exit '+status,'{',status,'conversion-failed'],
 ]),
])('converter %s creates no book and permits the next conversion',async(_name,output,status,expected)=>{
 mkdirSync('artifacts',{recursive:true});
 const root=mkdtempSync(path.resolve('artifacts/converter-fault-'));
 const store=LibraryStore.create(root),imports=new ImportService(root,store);
 const actual=await vi.importActual<typeof import('node:child_process')>('node:child_process');
 vi.mocked(spawn).mockImplementationOnce(()=>actual.spawn(path.resolve('../il_env/Scripts/python.exe'),['-c',`import sys; sys.stdin.read(); sys.stdout.write(${JSON.stringify(output)}); sys.exit(${status})`],{windowsHide:true,stdio:['pipe','pipe','pipe']}));
 try {
  await expect(imports.prepare(path.resolve('../prototype/v1e/corpus_data/structure_truth.docx'))).rejects.toMatchObject({code:expected});
  expect(store.listBooks()).toEqual([]);
  const preview=await imports.prepare(path.resolve('../prototype/v1e/corpus_data/structure_truth.docx'));
  expect(preview.kind).toBe('preview');
 }finally{store.close();}
},30000);

test.each(['conversion-timeout','conversion-cancelled'])('%s waits for the active process and releases the import slot',async reason=>{
 const root=mkdtempSync(path.resolve('artifacts/conversion-deadline-'));
 const store=LibraryStore.create(root),imports=new ImportService(root,store);
 const source=path.resolve('../prototype/v1e/corpus_data/structure_truth.docx');
 const actual=await vi.importActual<typeof import('node:child_process')>('node:child_process');
 let started!:()=>void;
 const spawning=new Promise<void>(resolve=>{started=resolve;});
 vi.mocked(spawn).mockImplementationOnce(()=>{started();return actual.spawn(process.execPath,['-e','setInterval(()=>{},1000)']);});
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
 try {
   const pending=expect(imports.prepare(source)).rejects.toThrow(reason);
   await spawning;
   if(reason==='conversion-timeout')vi.advanceTimersByTime(5*60*1000);
   else imports.cancelConversion();
   await pending;
   expect(imports.inFlight).toBe(false);
   expect(store.listBooks()).toEqual([]);
 } finally {vi.useRealTimers();store.close();}
});
