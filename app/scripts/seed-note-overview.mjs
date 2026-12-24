import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const db=new Database('/fixture/library.sqlite'),time='2026-10-25T00:00:00.000Z',scale=process.argv.includes('--scale');
const result=[];
db.transaction(()=>{
 for(const book of db.prepare('SELECT * FROM books ORDER BY title').all()){
  const content=JSON.parse(db.prepare('SELECT content_json FROM book_content WHERE book_id=?').get(book.book_id).content_json),units=content.identity.units.filter(u=>u.kind==='paragraph');
  const count=book.title==='第一本'?(scale?1000:2):1;
  for(let i=scale?2:0;i<count;i++){
   const id=randomUUID(),unit=units[i],marker=book.title==='第一本';
   db.prepare('INSERT INTO reading_notes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,randomUUID(),book.book_id,content.identity.content_id,unit.id,4,unit.id,8,marker?'highlight':null,marker?'blue':null,time,time);
   const main=book.title==='第一本'?(i===0?'主想法 ABC . 😀':'主想法'+i):'第二本独立想法';
   db.prepare('INSERT INTO note_thoughts VALUES(?,?,?,?,?,?,?)').run(randomUUID(),id,'main',0,main,time,time);
   for(let j=1;j<=2;j++)db.prepare('INSERT INTO note_thoughts VALUES(?,?,?,?,?,?,?)').run(randomUUID(),id,'reply',j,'回复命中'+i,time,time);
   result.push({id,bookId:book.book_id,title:book.title,position:{contentId:content.identity.content_id,unitId:unit.id,offset:4}});
  }
 }
})();db.close();writeFileSync('/fixture/'+(scale?'scale':'seed')+'.json',JSON.stringify(result));
