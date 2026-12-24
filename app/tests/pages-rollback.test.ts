import {beforeAll,test,expect} from 'vitest';
import Database from 'better-sqlite3';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,symlinkSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {LibraryStore} from '../main/library/store.js';
import {format6Fixture} from './notes-fixture.js';
let oldRuntime:string;
beforeAll(()=>{
 oldRuntime=mkdtempSync(path.join(tmpdir(),'s5-old-validator-'));const fixture=JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/s4-validator.json.gz',import.meta.url))).toString('utf8')) as {files:Record<string,{sha256:string;text:string}>};
 for(const [relative,file]of Object.entries(fixture.files)){const target=path.resolve(oldRuntime,relative);expect(path.relative(oldRuntime,target).startsWith('..')).toBe(false);expect(createHash('sha256').update(file.text).digest('hex')).toBe(file.sha256);mkdirSync(path.dirname(target),{recursive:true});writeFileSync(target,file.text);}
 expect(fixture.files['main/library/store.ts'].text).not.toContain('0005-note-pages');symlinkSync(path.resolve('node_modules'),path.join(oldRuntime,'node_modules'),process.platform==='win32'?'junction':'dir');
 const compiled=spawnSync(process.execPath,[path.resolve('node_modules/typescript/bin/tsc'),'-p','tsconfig.main.json'],{cwd:oldRuntime,encoding:'utf8',timeout:30000});expect(compiled.status,compiled.stdout+compiled.stderr).toBe(0);mkdirSync(oldRuntime+'/dist-main/main/library/migrations',{recursive:true});cpSync(oldRuntime+'/main/library/migrations',oldRuntime+'/dist-main/main/library/migrations',{recursive:true});
},30000);
test.each([1,2,3,4])('source%i backup plus original resources opens independently with the frozen old validator',async version=>{
 const f=format6Fixture();if(version===4)f.store.createNote(0,f.bookId,randomUUID(),randomUUID(),{start:f.p(0),end:f.p(2)},{kind:'marker',marker:{style:'wave',color:'red'}});f.store.close();
 const db=new Database(path.join(f.root,'library.sqlite'));db.exec('DROP TABLE book_presentation; DROP TABLE page_images;DROP TABLE note_page_links;DROP TABLE note_pages;');if(version<4)db.exec('DROP TABLE note_thoughts;DROP TABLE reading_notes;DROP TABLE note_settings;');else db.exec("UPDATE note_settings SET last_marker_color='red'");if(version<3)db.exec('DROP TABLE bookmarks;DROP TABLE reading_positions;DROP TABLE reader_settings;');if(version<2)db.exec('DROP TABLE book_content;DROP TABLE books;');db.pragma('user_version='+version);const identity=(db.prepare('SELECT library_id FROM library_meta').get() as {library_id:string}).library_id;db.close();
 const original=readFileSync(path.join(f.root,'resources/books',f.bookId,'original.docx')),digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
 await LibraryStore.upgrade(f.root);const upgraded=LibraryStore.open(f.root),newPage=randomUUID();upgraded.createPage(upgraded.read().revision,newPage,{kind:'free'});expect(upgraded.getPage(newPage).documentRevision).toBe(0);upgraded.close();const stage=readdirSync(path.join(f.root,'.pending'),{withFileTypes:true}).find(e=>e.isDirectory())!.name,restored=mkdtempSync(path.resolve('artifacts/pages-restored-'));cpSync(path.join(f.root,'.pending',stage,'before-upgrade.sqlite'),path.join(restored,'library.sqlite'));cpSync(path.join(f.root,'resources'),path.join(restored,'resources'),{recursive:true});expect(digest(readFileSync(path.join(restored,'resources/books',f.bookId,'original.docx')))).toBe(digest(original));
 const script=`const {LibraryStore}=await import(${JSON.stringify(pathToFileURL(path.join(oldRuntime,'dist-main/main/library/store.js')).href)});const s=LibraryStore.open(process.argv[1],process.argv[2],true);s.read();s.close();`;
 const opened=spawnSync(process.execPath,['--input-type=module','-e',script,restored,identity],{encoding:'utf8',timeout:10000});expect(opened.status,opened.stderr).toBe(0);const unsupported=spawnSync(process.execPath,['--input-type=module','-e',script,f.root,identity],{encoding:'utf8',timeout:10000});expect(unsupported.status).not.toBe(0);expect(unsupported.stderr).toContain('unsupported-version');const check=new Database(path.join(restored,'library.sqlite'));expect(check.pragma('user_version',{simple:true})).toBe(version);check.close();
},30000);
