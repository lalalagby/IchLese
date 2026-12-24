import {test,expect} from 'vitest';
import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {writeFileSync,mkdirSync} from 'node:fs';
import {notesFixture} from './notes-fixture.js';
import {matchingExcerpt,pageSearchFields,searchTitle} from '../shared/search.js';

test('global search uses literal Unicode fields, independent boundaries, replies and stable cursors',async()=>{
 const f=notesFixture(['深度工作😀 İSTANBUL','second'],'BOOK Deep');const id=randomUUID();let p=f.store.createPage(f.store.read().revision,id,{kind:'free'}).state;
 const document={format:1 as const,blocks:[{id:randomUUID(),type:'toggle' as const,title:'toggle',expanded:false,children:[{id:randomUUID(),type:'paragraph' as const,text:'隐藏深度😀'}]},{id:randomUUID(),type:'table' as const,columns:[{id:randomUUID(),text:'列'}],rows:[{id:randomUUID(),cells:[{id:randomUUID(),text:'AND_%*'}]}]}]};
 f.store.savePage(p.workspace.revision,id,0,randomUUID(),{title:'PAGE',document,imageTokens:[]});
 const n=randomUUID();f.store.createNote(f.store.read().revision,f.bookId,n,randomUUID(),{start:f.p(0),end:f.p(2)},{kind:'thought',thoughtId:randomUUID(),text:'main'});f.store.addThought(f.store.read().revision,f.bookId,n,randomUUID(),'reply','独有回复');
 const search=(q:string)=>f.store.searchLibrary('s',q,null,()=>true);
 expect((await search('深')).items.map(x=>x.kind)).toEqual(['note','page']);expect((await search('深度')).items).toHaveLength(2);expect((await search('独有回复')).items[0]).toMatchObject({kind:'note',noteId:n});expect((await search('and_%*')).items[0]).toMatchObject({kind:'page',pageId:id});expect((await search('BOOK')).items.map(x=>x.kind)).toEqual(['book']);expect((await search('隐藏深度😀')).items[0].excerpt).toContain('隐藏深度😀');expect((await search('  ')).items).toEqual([]);expect((await search('深 度')).items).toEqual([]);
 for(let i=0;i<15;i++){const extra=randomUUID(),v=f.store.createPage(f.store.read().revision,extra,{kind:'free'}).state;f.store.savePage(v.workspace.revision,extra,0,randomUUID(),{title:'PAGE',document:{format:1,blocks:[]},imageTokens:[]});}const first=await search('PAGE');expect(first.next).not.toBeNull();f.store.savePage(f.store.read().revision,id,1,randomUUID(),{title:'CHANGED',document,imageTokens:[]});await expect(f.store.searchLibrary('s','PAGE',first.next,()=>true)).rejects.toThrow('stale-page');expect((await search('CHANGED')).items[0]).toMatchObject({pageId:id});
 f.store.close();
});

test('Unicode excerpts preserve original character boundaries and hidden traversal order',()=>{
 expect(matchingExcerpt('İSTANBUL😀','stanbul')).toContain('İSTANBUL😀');expect(matchingExcerpt('abc','bc')).toBe('abc');expect(matchingExcerpt('abc','a c')).toBeNull();
 expect([...pageSearchFields({format:1,blocks:[{id:'a',type:'mindmap',root:{id:'r',text:'根',expanded:false,children:[{id:'c',text:'子',expanded:false,children:[]}]}}]})]).toEqual(['根','子']);
});

test('10k pages: no hit, tail hit, first batch, payload and cancellation evidence',async()=>{
 const f=notesFixture();const db=new Database(path.join(f.root,'library.sqlite'));let bytes=0;
 db.transaction(()=>{const insert=db.prepare("INSERT INTO note_pages VALUES(?,'free',NULL,?,?,0,NULL,?,?)");for(let i=0;i<10000;i++){const document=JSON.stringify({format:1,blocks:[{id:randomUUID(),type:'paragraph',text:'深度工作日常内容😀 ABC '.repeat(64)+(i===9999?'尾部唯一命中':'')}]});bytes+=Buffer.byteLength(document);const time=new Date(Date.UTC(2026,0,1,0,0,10000-i)).toISOString();insert.run(randomUUID(),'页面 '+i,document,time,time);}})();db.close();
 const measurements=[];for(const q of ['深','深度','NO-SUCH-QUERY','尾部唯一命中']){const start=performance.now();const r=await f.store.searchLibrary('perf',q,null,()=>true);measurements.push({query:q,ms:performance.now()-start,items:r.items.length,payloadBytes:Buffer.byteLength(JSON.stringify(r))});expect(r.items).toHaveLength(q==='NO-SUCH-QUERY'?0:q==='尾部唯一命中'?1:15);}
 let active=true;const start=performance.now();const scan=f.store.searchLibrary('perf','NO-SUCH-QUERY',null,()=>active);setImmediate(()=>{active=false;});await expect(scan).rejects.toThrow('superseded');
 mkdirSync('artifacts/s6',{recursive:true});writeFileSync('artifacts/s6/search-evidence.json',JSON.stringify({root:f.root,pages:10000,documentBytes:bytes,measurements,cancelMs:performance.now()-start,platform:process.platform,node:process.version},null,2));f.store.close();
});

test('query admission counts original UTF-8 before trim/lowercase including exact boundary and expansion',async()=>{
 const f=notesFixture();await expect(f.store.searchLibrary('s',' '.repeat(262145),null,()=>true)).rejects.toThrow('query-too-large');await expect(f.store.searchLibrary('s','😀'.repeat(65537),null,()=>true)).rejects.toThrow('query-too-large');expect((await f.store.searchLibrary('s','İ'.repeat(131072),null,()=>true)).items).toEqual([]);f.store.close();
});

test('15 maximum escaped-field hits keep the IPC reply bounded and preserve matches near field tails',async()=>{
 const f=notesFixture();for(let i=0;i<15;i++){const id=randomUUID(),state=f.store.createPage(f.store.read().revision,id,{kind:'free'}).state;f.store.savePage(state.workspace.revision,id,0,randomUUID(),{title:'😀'.repeat(256),document:{format:1,blocks:[{id:randomUUID(),type:'paragraph',text:'\0'.repeat(262144)}]},imageTokens:[]});}
 const reply=await f.store.searchLibrary('payload','\0'.repeat(262144),null,()=>true),bytes=Buffer.byteLength(JSON.stringify(reply));expect(reply.items).toHaveLength(15);expect(reply.next).not.toBeNull();expect(bytes).toBeLessThan(2*1048576);for(const item of reply.items)expect(item.excerpt).toContain('\0');
 const excerpt=matchingExcerpt('😀'.repeat(130000)+'尾部命中','尾部命中')!;expect(excerpt).toContain('尾部命中');expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(excerpt)).toBe(false);
 mkdirSync('artifacts/s6',{recursive:true});writeFileSync('artifacts/s6/payload-evidence.json',JSON.stringify({items:15,queryBytes:262144,replyBytes:bytes,maxAssertedReplyBytes:2*1048576},null,2));f.store.close();
});

test('all nine saved block types expose only ordered independent text fields including collapsed content',()=>{
 const id=()=>randomUUID(),document={format:1 as const,blocks:[{id:id(),type:'paragraph' as const,text:'段落'},{id:id(),type:'heading' as const,level:2 as const,text:'标题'},{id:id(),type:'quote' as const,text:'引用'},{id:id(),type:'list' as const,style:'task' as const,items:[{id:id(),text:'任务',checked:true}]},{id:id(),type:'table' as const,columns:[{id:id(),text:'列甲'},{id:id(),text:'列乙'}],rows:[{id:id(),cells:[{id:id(),text:'格甲'},{id:id(),text:'格乙'}]}]},{id:id(),type:'image' as const,resourceId:id(),alt:'替代文字'},{id:id(),type:'toggle' as const,title:'收起标题',expanded:false,children:[{id:id(),type:'paragraph' as const,text:'收起正文'}]},{id:id(),type:'mindmap' as const,root:{id:id(),text:'导图根',expanded:false,children:[{id:id(),text:'导图子',expanded:false,children:[]}]}},{id:id(),type:'divider' as const}]},before=JSON.stringify(document);
 const fields=[...pageSearchFields(document)];expect(fields).toEqual(['段落','标题','引用','任务','列甲','列乙','格甲','格乙','替代文字','收起标题','收起正文','导图根','导图子']);expect(fields.some(field=>matchingExcerpt(field,'格甲格乙')!==null)).toBe(false);expect(fields.some(field=>field.includes(document.blocks[0].id))).toBe(false);expect(JSON.stringify(document)).toBe(before);
});

test('keyset continuation keeps the confirmed date/ID order across timestamp ties without skips or duplicate pages',async()=>{
 const f=notesFixture(),db=new Database(path.join(f.root,'library.sqlite')),ids=Array.from({length:37},()=>randomUUID()),dates=ids.map((_,index)=>index<25?'2026-11-16T00:00:00.000Z':'2026-11-15T00:00:00.000Z');db.transaction(()=>{const insert=db.prepare("INSERT INTO note_pages VALUES(?,'free',NULL,?,?,0,NULL,?,?)");ids.forEach((id,index)=>insert.run(id,'ORDER',JSON.stringify({format:1,blocks:[]}),dates[index],dates[index]));})();db.close();
 const expected=ids.map((id,index)=>({id,date:dates[index]})).sort((a,b)=>a.date===b.date?(a.id<b.id?-1:1):a.date>b.date?-1:1).map(row=>row.id),actual:string[]=[];let cursor=null as import('../shared/search.js').SearchCursor|null,rounds=0;
 do{const reply=await f.store.searchLibrary('ordered','ORDER',cursor,()=>true);for(const item of reply.items){expect(item.kind).toBe('page');if(item.kind==='page')actual.push(item.pageId);}cursor=reply.next;expect(++rounds).toBeLessThan(5);}while(cursor);
 expect(actual).toEqual(expected);expect(new Set(actual).size).toBe(37);f.store.close();
});

test('displayed search title and excerpt include ellipses within 256 UTF-16 units without splitting characters',()=>{
 const query='n'.repeat(256),excerpt=matchingExcerpt('x'.repeat(200)+query+'x'.repeat(600),query)!;
 expect(searchTitle('x'.repeat(300))).toHaveLength(256);expect(searchTitle('x'.repeat(256))).toBe('x'.repeat(256));expect(excerpt.length).toBeLessThanOrEqual(256);expect(excerpt.startsWith('…')).toBe(true);expect(excerpt.endsWith('…')).toBe(true);expect(excerpt).toContain('n');
 for(const value of [searchTitle('x'.repeat(254)+'😀'.repeat(100)),matchingExcerpt('x'.repeat(200)+'😀'.repeat(300),'😀'.repeat(150))!]){expect(value.length).toBeLessThanOrEqual(256);expect(value).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u);}
});

test('title and matched excerpt keep complete Unicode characters at every clipping boundary',()=>{
  for(const filler of ['a','😀','İ','"','\\']){
    for(const count of [0,1,47,48,49,191,192,193,253,254,255,256,257]){
      const text=filler.repeat(count)+'针'+'🐉'.repeat(160);
      const excerpt=matchingExcerpt(text,'针');
      expect(excerpt).toContain('针');
      for(const result of [searchTitle(text),excerpt!]){
        expect(result.length).toBeLessThanOrEqual(256);
        expect(Buffer.from(result).toString('utf8')).toBe(result);
        expect(JSON.parse(JSON.stringify(result))).toBe(result);
      }
    }
  }
});
