import {spawnSync,spawn} from 'node:child_process';
import Database from 'better-sqlite3';
import {test,expect,vi} from 'vitest';
import {mkdirSync,mkdtempSync,copyFileSync,readFileSync,renameSync,symlinkSync,readdirSync,existsSync} from 'node:fs';
import path from 'node:path';
import {LibraryStore} from '../main/library/store.js';
import {ImportService} from '../main/library/imports.js';

const source=path.resolve('../prototype/v1e/corpus_data/structure_truth.docx');
const temp=()=>{mkdirSync('artifacts',{recursive:true});return mkdtempSync(path.resolve('artifacts/import-reliability-'));};

test.each([1,2,3])('the same preview survives %i occupied-destination retries and commits only once',async attempts=>{
 const root=temp(),store=LibraryStore.create(root),imports=new ImportService(root,store);
 const before=readFileSync(source);
 try {
  const preview=await imports.prepare(source);
  if(preview.kind!=='preview')throw new Error('expected preview');
  const destination=path.join(root,'resources','books',preview.token);
  mkdirSync(destination,{recursive:true});
  for(let i=0;i<attempts;i++){
    expect(()=>imports.confirm(preview.token)).toThrow('io-failed');
    expect(store.listBooks()).toEqual([]);
  }
  expect(existsSync(path.join(root,'.pending',preview.token,'original.docx'))).toBe(true);
  renameSync(destination,path.join(root,'preserved-obstruction'));
  const book=imports.confirm(preview.token);
  for(let i=0;i<attempts;i++)expect(imports.confirm(preview.token)).toEqual(book);
  expect(store.listBooks()).toEqual([book]);
  expect(store.getBook(book.book_id).content).toEqual(preview.content);
  expect(readFileSync(source)).toEqual(before);
 }finally{store.close();}
},30000);

test.each([
 [0, 'cancel-before'], [1, 'cancel-before'], [0, 'confirm-both'], [1, 'confirm-both'],
] as const)('two previews of one file publish one complete book: winner %i, %s',async (winner,action)=>{
 const root=temp(),store=LibraryStore.create(root),imports=new ImportService(root,store);
 try {
  const first=await imports.prepare(source),second=await imports.prepare(source);
  if(first.kind!=='preview'||second.kind!=='preview')throw new Error('expected independent previews');
  const [selected,other]=winner===0?[first,second]:[second,first];
  expect(selected.token).not.toBe(other.token);
  if(action==='cancel-before')imports.cancel(other.token);
  const book=imports.confirm(selected.token);
  if(action==='cancel-before')expect(()=>imports.confirm(other.token)).toThrow('stale-preview');
  else expect(imports.confirm(other.token)).toEqual(book);
  expect(imports.confirm(selected.token)).toEqual(book);
  expect(readdirSync(path.join(root,'resources','books'))).toEqual([book.book_id]);
  store.close();
  const reopened=LibraryStore.open(root);
  try {
   expect(reopened.listBooks()).toEqual([book]);
   expect(reopened.getBook(book.book_id).content).toEqual(selected.content);
   expect(readFileSync(path.join(root,'resources',book.original_path))).toEqual(readFileSync(source));
  } finally {reopened.close();}
 } finally {store.close();}
},30000);

test.each(['resources','books'])('confirmation rejects a junction at %s before publishing files',async level=>{
 const root=temp(),store=LibraryStore.create(root),imports=new ImportService(root,store);
 const outside=temp();
 try {
  const preview=await imports.prepare(source);
  if(preview.kind!=='preview')throw new Error('expected preview');
  const directory=level==='resources'?path.join(root,level):path.join(root,'resources',level);
  if(existsSync(directory))renameSync(directory,directory+'-preserved');
  symlinkSync(outside,directory,'junction');
  expect(()=>imports.confirm(preview.token)).toThrow('unsafe-path');
  expect(readdirSync(outside)).toEqual([]);
  expect(store.listBooks()).toEqual([]);
  expect(readFileSync(path.join(root,'.pending',preview.token,'original.docx'))).toEqual(readFileSync(source));
 }finally{store.close();}
},30000);

test.each(['before','after'])('a failure %s COMMIT invalidates the search cursor exactly when the book is visible',async timing=>{
 const root=temp(),store=LibraryStore.create(root),imports=new ImportService(root,store);
 const probe=new Database(':memory:');
 try {
  const preview=await imports.prepare(source);
  if(preview.kind!=='preview')throw new Error('expected preview');
  const prior=store.searchVersion();
  const statement=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=statement.run;
  const spy=vi.spyOn(statement,'run').mockImplementation(function(this:{source:string},...args:unknown[]){
   if(this.source!=='COMMIT')return run.apply(this,args);
   if(timing==='after')run.apply(this,args);
   throw Error('commit-interrupted');
  });
  try{expect(()=>imports.confirm(preview.token)).toThrow('commit-interrupted');}finally{spy.mockRestore();}
  expect(store.listBooks()).toHaveLength(timing==='after'?1:0);
  expect(store.searchVersion()===prior).toBe(timing==='before');
  const versionAfterFault=store.searchVersion(),book=imports.confirm(preview.token);
  expect(store.searchVersion()===versionAfterFault).toBe(timing==='after');
  expect(store.listBooks()).toEqual([book]);
  expect(store.getBook(book.book_id).content).toEqual(preview.content);
 }finally{probe.close();store.close();}
},30000);

test.each(['prepared','ENOSPC','EIO','published','first-row','content-row','committed'])('process exits at %s: reopening exposes zero or one complete book',async mode=>{
 const root=temp(),store=LibraryStore.create(root);store.close();
 const record=path.join(root,'crash-preview.json');
 const child=spawnSync(process.execPath,['tests/helpers/import-crash.mjs',root,source,mode,record],{cwd:process.cwd(),timeout:30000,encoding:'utf8'});
 expect(child.error).toBeUndefined();
 expect(child.status,child.stderr).toBe(73);
 if(mode==='first-row'||mode==='content-row')expect(existsSync(path.join(root,'library.sqlite-journal'))).toBe(true);
 const preview=JSON.parse(readFileSync(record,'utf8'));
 const directory=['prepared','ENOSPC','EIO'].includes(mode)?path.join(root,'.pending'):path.join(root,'resources','books');
 expect(readFileSync(path.join(directory,preview.token,'original.docx'))).toEqual(readFileSync(source));
 const reopened=LibraryStore.open(root),imports=new ImportService(root,reopened);
 try {
  const books=reopened.listBooks();
  expect(books).toHaveLength(mode==='committed'?1:0);
  if(mode==='committed')expect(reopened.getBook(books[0].book_id).content).toEqual(preview.content);
  expect(()=>imports.confirm(preview.token)).toThrow('stale-preview');
  const retry=await imports.prepare(source);
  if(mode==='committed')expect(retry.kind).toBe('duplicate');
  else {
   if(retry.kind!=='preview')throw new Error('expected preview after interrupted transaction');
   imports.confirm(retry.token);
  }
  expect(reopened.listBooks()).toHaveLength(1);
  if(['published','first-row','content-row'].includes(mode)){
   const booksDir=path.join(root,'resources','books'),visible=reopened.listBooks()[0].book_id;
   expect(visible).not.toBe(preview.token);
   expect(readdirSync(booksDir).sort()).toEqual([preview.token,visible].sort());
   expect(readFileSync(path.join(booksDir,preview.token,'original.docx'))).toEqual(readFileSync(source));
  }
  expect(reopened.getBook(reopened.listBooks()[0].book_id).content.document).toEqual(preview.content.document);
 }finally{reopened.close();}
},45000);

test('real Windows source sharing lock blocks copy without a book; release permits import',async()=>{
 const root=temp(),store=LibraryStore.create(root),imports=new ImportService(root,store);
 const lockedSource=path.join(root,'locked-source.docx');
 copyFileSync(source,lockedSource);
 const locker=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
  "$ErrorActionPreference='Stop';$f=[IO.File]::Open($env:ICHLESE_LOCK_FILE,'Open','Read','None');try{[Console]::WriteLine('locked');[Console]::ReadLine()|Out-Null}finally{$f.Dispose()}"],
  {windowsHide:true,env:{...process.env,ICHLESE_LOCK_FILE:lockedSource},stdio:['pipe','pipe','pipe']});
 const exited=new Promise<void>((resolve,reject)=>{locker.once('error',reject);locker.once('exit',code=>code===0?resolve():reject(new Error('locker exit '+code)));});
 try {
  await new Promise<void>((resolve,reject)=>{
   locker.stdout.once('data',data=>String(data).trim()==='locked'?resolve():reject(new Error('lock not acquired')));
   locker.once('error',reject);locker.once('exit',()=>reject(new Error('locker exited before readiness')));
  });
  await expect(imports.prepare(lockedSource)).rejects.toMatchObject({code:'EBUSY',path:lockedSource});
  expect(store.listBooks()).toEqual([]);
 }finally{locker.stdin.end('\n');await exited;store.close();}
 expect(readFileSync(lockedSource)).toEqual(readFileSync(source));
 const reopened=LibraryStore.open(root),retry=new ImportService(root,reopened);
 try {
  expect(reopened.listBooks()).toEqual([]);
  const preview=await retry.prepare(lockedSource);
  if(preview.kind!=='preview')throw new Error('expected retry preview');
  retry.confirm(preview.token);
  expect(reopened.listBooks()).toHaveLength(1);
 }finally{reopened.close();}
},30000);
