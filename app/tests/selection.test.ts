import { test, expect } from 'vitest';
import type { Content } from '../shared/content.js';
import { directoryHit,directoryUnitHit,resolvePosition,contentProgress,firstPosition,resolveSelection,findOverlap } from '../shared/reader.js';
const ids=Object.fromEntries(['a','b','image','c','d'].map((name,i)=>[name,'book:u'+String(i).padStart(8,'0')]));
const content={identity:{content_id:'book',units:[
  {id:ids.a,section_id:'s',text:'甲😀乙丙'}, {id:ids.b,section_id:'s',text:'重复文字'},
  {id:ids.image,section_id:'s',kind:'image'}, {id:ids.c,section_id:'s',text:'后文'},
  {id:ids.d,section_id:'next',text:'下一章'},
]}} as Content;
const p=(unitId:string,offset:number)=>({contentId:'book',unitId:ids[unitId]??unitId,offset});
test('normalizes reverse code-point ranges and reconstructs exact source text',()=>{
  expect(resolveSelection(content,p('a',1),p('a',3)).quote).toBe('😀乙');
  expect(resolveSelection(content,p('b',2),p('a',2))).toEqual({start:p('a',2),end:p('b',2),sectionId:'s',quote:'乙丙\n重复'});
});
test('rejects empty, non-text, traversed images, changed content and cross-section selection',()=>{
  for(const [a,b] of [[p('a',2),p('a',2)],[p('a',4),p('b',0)],[p('a',0),p('c',1)],[p('image',0),p('c',1)],[p('c',0),p('d',1)],[{...p('a',0),contentId:'other'},p('a',1)]])expect(()=>resolveSelection(content,a,b)).toThrow();
});
test('half-open overlap returns ordered identities and allows adjacent intervals',()=>{
  const range={start:p('a',1),end:p('b',2)};
  expect(findOverlap(content,range,[{anchorId:'adjacent',start:p('b',2),end:p('b',4)},{anchorId:'second',start:p('b',0),end:p('b',1)},{anchorId:'first',start:p('a',0),end:p('a',2)}])).toEqual(['first','second']);
});
test('directory hits retain original code-point positions across lowercase expansion and emoji',()=>{
  expect(directoryHit('İA乙','乙')).toEqual({offset:2,excerpt:'İA乙'});
  expect(directoryHit('😀İA乙','乙')?.offset).toBe(3);
  expect(directoryHit('😀甲乙','乙')?.offset).toBe(2);
  expect(directoryHit('前İ后','\u0307')?.offset).toBe(1);
  expect(directoryHit('甲乙','未命中')).toBeNull();
});

test('stable positions distinguish repeated text and progress uses code points without image weight',()=>{
  expect(resolvePosition(content,p('a',2))).toEqual({unitIndex:0,sectionId:'s',textLength:4});
  expect(contentProgress(content,p('a',0))).toBe(0);
  expect(contentProgress(content,p('a',2))).toBe(2/13);
  expect(contentProgress(content,p('d',3))).toBe(1);
  const repeated={identity:{content_id:'book',units:[{id:ids.a,section_id:'s',text:'相同'},{id:ids.b,section_id:'s',text:'相同'}]}} as Content;
  expect(contentProgress(repeated,p('a',1))).toBe(.25);expect(contentProgress(repeated,p('b',1))).toBe(.75);
  expect(firstPosition({identity:{content_id:'book',units:[{id:ids.image,kind:'image',section_id:'s'}]}} as Content)).toBeNull();
});

test('position ordinal must identify the exact unit in this content',()=>{
  for(const id of ['fake:u00000001','book:u1','book:u00000009','book:u-1','book:uNaN'])
    expect(()=>resolvePosition(content,p(id,0))).toThrow('invalid-position');
});


test('a PDF starting with a ruled table opens at that source region before the following paragraph',()=>{
  const grid={...content,version:2,identity:{...content.identity,units:[
    {id:ids.a,section_id:'s',kind:'table',node_index:0,rows:[['A']],source_map:{page:1,bbox:[10,20,80,90]}},
    content.identity.units[1],
  ]}} as Content;
  expect(firstPosition(grid)).toEqual(p('a',0));
  expect(resolvePosition(grid,p('a',0)).unitIndex).toBe(0);
});

test('a match inside a PDF table returns its own excerpt and a valid whole-table offset',()=>{
  const unit={id:'table',section_id:'s',node_index:0,kind:'table',rows:[['Label'],['DO NOT']],
    source_map:{page:1,bbox:[0,0,10,10] as [number,number,number,number]}};
  expect(directoryUnitHit(unit,'not')).toEqual({offset:0,excerpt:'DO NOT'});
  expect(directoryUnitHit(unit,'unseen')).toBeNull();
});

test('half-open conflicts agree with shared selected code points for all intervals of the fixture',()=>{
  const points=[0,1,2,3];
  for(const a of points)for(let b=a+1;b<=4;b++){
    for(const c of points)for(let d=c+1;d<=4;d++){
      const shared=points.some(i=>i>=a&&i<b&&i>=c&&i<d);
      const candidate={anchorId:'existing',start:p('a',c),end:p('a',d)};
      expect(findOverlap(content,{start:p('a',b),end:p('a',a)},[candidate])).toEqual(shared?['existing']:[]);
    }
  }
});

test('search after Unicode prefixes reports the original code-point offset',()=>{
  const alphabet=['甲','😀','İ','A','Σ'];
  for(const a of alphabet)for(const b of alphabet)for(const c of alphabet){
    const prefix=a+b+c;
    expect(directoryHit(prefix+'乙','乙')?.offset).toBe(3);
  }
});

test('cross-paragraph selections intersect on the quoted code points including the paragraph break',()=>{
  const printed=Array.from('甲😀乙丙\n重复文字');
  const endpoints=[...Array.from({length:5},(_,i)=>p('a',i)),...Array.from({length:5},(_,i)=>p('b',i))];
  const intervals=[];
  for(let left=0;left<endpoints.length;left++)for(let right=left+1;right<endpoints.length;right++){
    const quote=printed.slice(left,right).join('');
    if(quote==='\n'){
      expect(()=>resolveSelection(content,endpoints[left],endpoints[right])).toThrow('empty-selection');
      continue;
    }
    const start=endpoints[left],end=endpoints[right];
    expect(resolveSelection(content,end,start).quote).toBe(quote);
    intervals.push({start,end,positions:new Set(printed.slice(left,right).map((_,i)=>left+i))});
  }
  for(const a of intervals)for(const b of intervals){
    const intersects=[...a.positions].some(i=>b.positions.has(i));
    expect(findOverlap(content,a,[{anchorId:'existing',start:b.end,end:b.start}])).toEqual(intersects?['existing']:[]);
  }
});
