import {test,expect} from 'vitest';
import {validateContent} from '../main/library/content.js';
import type {Content} from '../shared/content.js';
// Fixed identity independently derived with canonical Python JSON/SHA256.
const fingerprint='0000000000000000000000000000000000000000000000000000000000000000';
const original:Content={"version":1,"document":{"type":"document","children":[{"type":"paragraph","text":"A😀","source_map":{"page":1,"bbox":[0,0,10,10]}}]},"identity":{"type":"stable_content","book_fingerprint":"0000000000000000000000000000000000000000000000000000000000000000","content_id":"sha256:9f60c9aa2e15bde88967e16a18ce319b429b064847a79f174f424910d44501b9","units":[{"id":"sha256:9f60c9aa2e15bde88967e16a18ce319b429b064847a79f174f424910d44501b9:u00000000","section_id":"sha256:9f60c9aa2e15bde88967e16a18ce319b429b064847a79f174f424910d44501b9:s000000","kind":"paragraph","node_index":0,"text":"A😀","source_map":{"page":1,"bbox":[0,0,10,10]}}]},"outline":[],"resources":[],"pageCount":1,"pageSizes":[[100,100]]};
test.each([0,1])('canonical signed zero on axis %i survives field reordering without hiding a changed coordinate',axis=>{
 for(const reversed of [false,true]){
  const c=structuredClone(original),unit=c.identity.units[0];
  const bbox=[...unit.source_map!.bbox] as [number,number,number,number];
  bbox[axis]=-0;
  unit.source_map=reversed?{bbox,page:1}:{page:1,bbox};
  if(reversed)c.identity={units:c.identity.units,content_id:c.identity.content_id,book_fingerprint:c.identity.book_fingerprint,type:'stable_content'};
  expect(()=>validateContent(c,fingerprint)).not.toThrow();
  expect(Object.is(bbox[axis],-0)).toBe(true);
  expect(unit.text).toBe('A😀');
  bbox[axis]=1;
  expect(()=>validateContent(c,fingerprint)).toThrow('invalid-content');
 }
});
test('book identity still rejects mismatched text and extra identity fields',()=>{
 const mismatch=structuredClone(original);mismatch.identity.units[0].text='different';expect(()=>validateContent(mismatch,fingerprint)).toThrow('invalid-content');const extra=structuredClone(original);Object.assign(extra.identity,{unexpected:true});expect(()=>validateContent(extra,fingerprint)).toThrow('invalid-content');
});

test('an offset PDF validates against the actual page extent and missing origins retain the legacy bounds',()=>{
  const c=structuredClone(original), box:[number,number,number,number]=[150,-10,350,50];
  c.pageSizes=[[300,200]];
  c.pageOrigins=[[100,-30]];
  c.document.children[0].source_map!.bbox=box;
  c.identity.units[0].source_map!.bbox=box;
  expect(()=>validateContent(c,fingerprint)).not.toThrow();
  c.pageOrigins=[[180,-30]];
  expect(()=>validateContent(c,fingerprint)).toThrow('invalid-content');
  c.pageOrigins=[];
  expect(()=>validateContent(c,fingerprint)).toThrow('invalid-content');
  delete c.pageOrigins;
  expect(()=>validateContent(c,fingerprint)).toThrow('invalid-content');
});
