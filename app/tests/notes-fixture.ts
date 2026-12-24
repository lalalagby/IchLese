import Database from 'better-sqlite3';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {LibraryStore} from '../main/library/store.js';
import {digest} from '../main/library/content.js';
import {initialWorkspace} from '../shared/workspace.js';
import type {Content} from '../shared/content.js';
export function format6Fixture(texts?:string[],title?:string) {return notesFixture(texts,title,6);}
export function notesFixture(texts?:string[],title='隔离测试书',format:6|7|8=8) {
 mkdirSync('artifacts',{recursive:true});
 const root=mkdtempSync(path.resolve('artifacts/notes-')),db=new Database(path.join(root,'library.sqlite'));
 db.exec(readFileSync('main/library/migrations/0001-initialize-library.sql','utf8'));
 db.prepare('INSERT INTO library_meta VALUES(1,?)').run(randomUUID());
 db.prepare('INSERT INTO workspace_state VALUES(1,0,?)').run(JSON.stringify(initialWorkspace()));
 for(const file of ['0002-import-books','0003-reader-state','0004-reading-notes','0005-note-pages','0006-book-presentation'])db.exec(readFileSync('main/library/migrations/'+file+'.sql','utf8'));
 if(format>=7)db.transaction(()=>db.exec(readFileSync('main/library/migrations/0007-book-formats.sql','utf8'))).immediate();
 if(format===8)db.exec(readFileSync('main/library/migrations/0008-book-removal.sql','utf8'));
 db.close();
 const bookId=randomUUID(),original=Buffer.from(texts?title+JSON.stringify(texts):'isolated notes contract fixture'),fingerprint=digest(original);
 const document={type:'document' as const,children:texts?texts.map(text=>({type:'paragraph' as const,text})):[{type:'paragraph' as const,text:'甲😀乙丙丁戊'},{type:'paragraph' as const,text:'第二段文字'},{type:'heading' as const,level:1,text:'下一章'}]};
 const sorted=(v:any):any=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
 const contentId='sha256:'+digest(JSON.stringify(sorted({book_fingerprint:fingerprint,content:document})));
 const content:Content={version:1,document,resources:[],outline:[],pageCount:null,pageSizes:[],identity:{type:'stable_content',book_fingerprint:fingerprint,content_id:contentId,units:document.children.map((n,i)=>({id:contentId+':u'+String(i).padStart(8,'0'),section_id:contentId+':s'+String(!texts&&i===2?1:0).padStart(6,'0'),kind:n.type,node_index:i,text:n.text}))}};
 const relative='books/'+bookId+'/original.docx';mkdirSync(path.join(root,'resources/books',bookId),{recursive:true});writeFileSync(path.join(root,'resources',relative),original);
 const store=LibraryStore.open(root,undefined,format<8);
 store.insertBook({book_id:bookId,fingerprint,title,format:'docx',original_path:relative,imported_at:'2026-10-23T00:00:00.000Z'},content);
 const p=(offset:number,unit=0)=>({contentId,unitId:content.identity.units[unit].id,offset});
 return {root,store,bookId,content,p};
}
