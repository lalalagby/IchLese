import {test,expect} from 'vitest';
import {titleLabel} from '../renderer/Pages.js';

test('page labels preserve nonblank titles for every Unicode scalar',()=>{
  const whitespace=new Set([
    0x09,0x0a,0x0b,0x0c,0x0d,0x20,0x85,0xa0,0x1680,
    ...Array.from({length:11},(_,i)=>0x2000+i),
    0x2028,0x2029,0x202f,0x205f,0x3000,
  ]);
  expect(titleLabel('')).toBe('未命名页面');
  for(let point=0;point<=0x10ffff;point++){
    if(point>=0xd800&&point<=0xdfff)continue;
    const text=' '+String.fromCodePoint(point)+'\u3000';
    const expected=whitespace.has(point)?'未命名页面':text;
    if(titleLabel(text)!==expected)throw Error('title mismatch at U+'+point.toString(16));
  }
  expect(titleLabel('  标题  ')).toBe('  标题  ');
});
