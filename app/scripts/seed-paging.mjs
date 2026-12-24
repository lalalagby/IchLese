// Run only in Docker with a newly created /fixture directory.
import {seedLibrary} from './seed-library.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {digest} from '../dist-main/main/library/content.js';
import {initialWorkspace} from '../dist-main/shared/workspace.js';
const root='/fixture', {db,libraryId}=seedLibrary(root);
const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
const books=[];const time='2026-10-25T00:00:00.000Z';
db.transaction(()=>{
 for(const long of [false,true]){
  const bookId=randomUUID(),title=long?'长段落锚点':'分页验收书';
  const texts=long?['甲乙丙丁 '.repeat(1001)]:Array.from({length:1001},(_,i)=>`第${i}段 甲😀乙丙丁。完整原文用于准确定位。`);
  const document={type:'document',children:texts.map(text=>({type:'paragraph',text}))},original=Buffer.from(title),fingerprint=digest(original),contentId='sha256:'+digest(JSON.stringify(sorted({book_fingerprint:fingerprint,content:document})));
  const content={version:1,document,resources:[],outline:[],pageCount:null,pageSizes:[],identity:{type:'stable_content',book_fingerprint:fingerprint,content_id:contentId,units:texts.map((text,i)=>({id:contentId+':u'+String(i).padStart(8,'0'),section_id:contentId+':s000000',kind:'paragraph',node_index:i,text}))}};
  const originalPath='books/'+bookId+'/original.docx';mkdirSync(root+'/resources/books/'+bookId,{recursive:true});writeFileSync(root+'/resources/'+originalPath,original);
  db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?)').run(bookId,fingerprint,title,'docx',originalPath,time);db.prepare('INSERT INTO book_content VALUES(?,?,1,?)').run(bookId,contentId,JSON.stringify(content));
  const ids=[];for(let i=0;i<1001;i++){
   const noteId=randomUUID(),anchorId=randomUUID(),unit=content.identity.units[long?0:i],start=long?i*5:0,end=long?start+2:Math.min(10,Array.from(unit.text).length);
   db.prepare('INSERT INTO reading_notes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(noteId,anchorId,bookId,contentId,unit.id,start,unit.id,end,i%3===0?null:'highlight',i%3===0?null:'blue',time,time);
   const mainId=randomUUID();db.prepare('INSERT INTO note_thoughts VALUES(?,?,?,?,?,?,?)').run(mainId,noteId,'main',0,'主想法'+i,time,time);
   db.prepare('INSERT INTO bookmarks VALUES(?,?,?,?,?,?)').run(randomUUID(),bookId,contentId,unit.id,start,'书签'+i);
   ids.push({noteId,anchorId,mainId,position:{contentId,unitId:unit.id,offset:start},end:{contentId,unitId:unit.id,offset:end}});
  }
  if(!long)for(let i=1;i<=1001;i++)db.prepare('INSERT INTO note_thoughts VALUES(?,?,?,?,?,?,?)').run(randomUUID(),ids[1000].noteId,'reply',i,i===1001?'尾部命中 ABC😀 .%_':'回复'+i,time,time);
  books.push({bookId,title,notes:ids});
 }
 const snapshot=initialWorkspace();snapshot.tabs.push({kind:'book',objectId:books[0].bookId});snapshot.activeTab={kind:'book',objectId:books[0].bookId};db.prepare('UPDATE workspace_state SET snapshot_json=?').run(JSON.stringify(snapshot));
})();db.close();writeFileSync(root+'/fixture.json',JSON.stringify({libraryId,books}));
