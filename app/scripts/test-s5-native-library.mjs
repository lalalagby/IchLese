import {createNativeLibrary} from './s5-native-library.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {LibraryStore} from '../dist-main/main/library/store.js';
const libraries=new Set(),pages=new Set();
for(let i=0;i<9;i++){
 const x=createNativeLibrary(),s=LibraryStore.open(x.library);
 try{
  assert.equal(s.libraryId,x.libraryId);
  assert.deepEqual(JSON.parse(fs.readFileSync(x.profile+'/active-library.json')), {directory:x.library,libraryId:s.libraryId});
  assert.equal(s.getPage(x.pageId).page.pageId,x.pageId);
  assert.equal(fs.readFileSync(x.source).subarray(1,4).toString(),'PNG');
  libraries.add(s.libraryId);pages.add(x.pageId);
 }finally{s.close()}
}
assert.equal(libraries.size,9);assert.equal(pages.size,9);
console.log('9 distinct libraries and pages persisted');
