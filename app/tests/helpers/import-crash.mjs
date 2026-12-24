import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import Database from 'better-sqlite3';
const [root,source,mode,record]=process.argv.slice(2);
const rename=fs.renameSync;
fs.renameSync=(from,to)=>{
 rename(from,to);
 if(mode==='published' && path.dirname(String(to))===path.join(root,'resources','books'))process.exit(73);
};
syncBuiltinESMExports();
const prepare=Database.prototype.prepare;
Database.prototype.prepare=function(sql){
 const statement=prepare.call(this,sql);
 if((mode==='first-row' && sql.startsWith('INSERT INTO books ')) ||
    (mode==='content-row' && sql.startsWith('INSERT INTO book_content '))){
  const run=statement.run;
  statement.run=function(...args){run.apply(this,args);process.exit(73);};
 }
 return statement;
};
const {LibraryStore}=await import('../../dist-main/main/library/store.js');
const {ImportService}=await import('../../dist-main/main/library/imports.js');
const store=LibraryStore.open(root),imports=new ImportService(root,store);
const preview=await imports.prepare(source);
if(preview.kind!=='preview')throw new Error('expected preview');
fs.writeFileSync(record,JSON.stringify(preview));
if(mode==='prepared')process.exit(73);
if(mode==='ENOSPC'||mode==='EIO'){
 const sync=fs.fsyncSync;
 fs.fsyncSync=()=>{throw Object.assign(new Error('injected sync failure'),{code:mode});};
 syncBuiltinESMExports();
 try{imports.confirm(preview.token);}catch(error){
  if(error.code===mode && store.listBooks().length===0)process.exit(73);
  throw error;
 }finally{fs.fsyncSync=sync;syncBuiltinESMExports();}
 throw new Error('sync failure did not prevent confirmation');
}
imports.confirm(preview.token);
if(mode==='committed')process.exit(73);
throw new Error('fault boundary was not reached');
