import type {VerifiedResource} from './store.js';
import {crc32} from 'node:zlib';
import {createReadStream,createWriteStream,existsSync,lstatSync,realpathSync,statSync,mkdirSync,openSync,fsyncSync,closeSync,readdirSync} from 'node:fs';
import {opendir,statfs,type FileHandle} from 'node:fs/promises';
import fsPromises from 'node:fs/promises';
import {Transform,Readable} from 'node:stream';
import {pipeline,finished} from 'node:stream/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import yauzl from 'yauzl';
import yazl from 'yazl';
import {noLinks} from './files.js';
import {LibraryError} from './errors.js';
export type TransferFile={path:string;bytes:number;sha256:string};
export type BackupManifest={backupFormatVersion:1;backupId:string;applicationVersion:string;databaseFormatVersion:5|6|7|8;sourceLibraryId:string;revision:number;createdAt:string;files:TransferFile[]};
export type TransferControl={check:()=>void;step:(step:'preparing'|'copying'|'verifying'|'publishing'|'switching')=>void};
const bufferBytes=65536;
export function overlappingPaths(a:string,b:string){const inside=(x:string,y:string)=>{const r=path.relative(x,y);return r===''||!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r);};return inside(a,b)||inside(b,a);}
export function archivePath(name:string){
 if(typeof name!=='string'||!name||Buffer.byteLength(name)>65535||/[\\:\x00-\x1f]/.test(name)||name.startsWith('/')||name.split('/').some(p=>!p||p==='.'||p==='..'||/[. ]$/.test(p)||/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(p)))throw new LibraryError('unsafe-path');
 if(name!=='library.sqlite'&&!name.startsWith('resources/'))throw new LibraryError('invalid-backup');
 return name;
}
export function assertEmptyTarget(root:string,protectedRoots:string[],input?:string){
 noLinks(root);const actual=realpathSync(root);if(!lstatSync(actual).isDirectory()||readdirSync(actual).length)throw new LibraryError('unrelated-content');
 for(const known of protectedRoots){noLinks(known);if(overlappingPaths(actual,realpathSync(known)))throw new LibraryError('unsafe-path');}
 if(input&&overlappingPaths(actual,realpathSync(input)))throw new LibraryError('unsafe-path');
 for(let parent=path.dirname(actual);;parent=path.dirname(parent)){if(existsSync(path.join(parent,'library.sqlite')))throw new LibraryError('unsafe-path');if(parent===path.dirname(parent))break;}
 return actual;
}
export async function availableSpace(root:string,bytes:number){const disk=await statfs(root,{bigint:true});if(!Number.isSafeInteger(bytes)||bytes<0||BigInt(bytes)>disk.bavail*disk.bsize)throw new LibraryError('insufficient-space');}
export async function digestFile(file:string,control:TransferControl,onVerified?:(proof:VerifiedResource)=>void):Promise<TransferFile>{
 noLinks(file);const before=statSync(file);if(!before.isFile())throw new LibraryError('unsafe-path');let bytes=0;const hash=createHash('sha256');
 for await(const chunk of createReadStream(file,{highWaterMark:bufferBytes,end:Math.max(0,before.size-1)})){control.check();bytes+=chunk.length;if(bytes>before.size)throw new LibraryError('directory-changed');hash.update(chunk);}
 const after=statSync(file);if(before.size!==bytes||after.size!==bytes||before.mtimeMs!==after.mtimeMs||before.ino!==after.ino)throw new LibraryError('directory-changed');const sha256=hash.digest('hex');
 onVerified?.({bytes,sha256,ino:after.ino,mtimeMs:after.mtimeMs});return {path:'',bytes,sha256};
}
export async function* resourceFiles(root:string,coverPaths?:ReadonlySet<string>,prefix='resources'):AsyncGenerator<string>{
 const directory=path.join(root,prefix);if(!existsSync(directory))return;noLinks(directory);
 const entries=await opendir(directory);
 for await(const entry of entries){
  const relative=prefix+'/'+entry.name;
  if(coverPaths&&relative.toLowerCase()==='resources/covers')continue;
  archivePath(relative);const file=path.join(root,relative);noLinks(file);
  if(entry.isDirectory())yield* resourceFiles(root,coverPaths,relative);else if(entry.isFile())yield relative;else throw new LibraryError('unsafe-path');
 }
 // A replaced cover may still exist on disk. Include only the files referenced by the snapshot.
 if(prefix==='resources'&&coverPaths)for(const reference of coverPaths)yield archivePath('resources/'+reference);
}
export function makeDirectories(directory:string){if(existsSync(directory)){noLinks(directory);return;}const parent=path.dirname(directory);if(parent===directory)throw new LibraryError('io-failed');makeDirectories(parent);mkdirSync(directory);noLinks(directory);}
export async function copyChecked(source:string,target:string,expected:TransferFile,control:TransferControl){
 control.check();noLinks(source);makeDirectories(path.dirname(target));noLinks(path.dirname(target));
 let bytes=0;const hash=createHash('sha256');const meter=new Transform({transform(chunk,_encoding,done){try{control.check();bytes+=chunk.length;if(bytes>expected.bytes)throw new LibraryError('corrupt');hash.update(chunk);done(null,chunk);}catch(error){done(error as Error);}}});
 await pipeline(createReadStream(source,{highWaterMark:bufferBytes}),meter,createWriteStream(target,{flags:'wx',highWaterMark:bufferBytes}));
 if(bytes!==expected.bytes||hash.digest('hex')!==expected.sha256)throw new LibraryError('corrupt');syncFile(target);const info=statSync(target);return {bytes,sha256:expected.sha256,ino:info.ino,mtimeMs:info.mtimeMs} satisfies VerifiedResource;
}
export function syncFile(file:string){const fd=openSync(file,'r+');try{fsyncSync(fd);}finally{closeSync(fd);}}
/** STORE permits a deterministic disk bound without assuming a compression ratio. */
export async function writeZip(root:string,manifest:BackupManifest,target:string,control:TransferControl,databaseFile:string){
 const zip=new yazl.ZipFile(),manifestBuffer=manifestBytes(manifest);
 const names=['manifest.json',...manifest.files.map(file=>file.path)];
 const diskBound=manifestBuffer.length+manifest.files.reduce((total,file)=>total+file.bytes,0)+1024+names.reduce((total,name)=>total+256+2*Buffer.byteLength(name),0);
 await availableSpace(path.dirname(target),diskBound);control.check();
 const output=createWriteStream(target,{flags:'wx',highWaterMark:bufferBytes}),source=zip.outputStream as Readable;
 let writtenBytes=0;const meter=new Transform({transform(chunk,_e,done){try{control.check();writtenBytes+=chunk.length;if(writtenBytes>diskBound)throw new LibraryError('directory-changed');done(null,chunk);}catch(e){done(e as Error);}}});
 const inputs=new Map<Readable,Promise<void>>();let aborted=false;
 zip.on('error',error=>source.destroy(error));const complete=pipeline(source,meter,output);
 try{
  zip.addBuffer(manifestBuffer,'manifest.json',{compress:false});for(const file of manifest.files){
   control.check();const sourceFile=file.path==='library.sqlite'?databaseFile:path.join(root,file.path);
   zip.addReadStreamLazy(file.path,{size:file.bytes,compress:false,mode:0o100600},callback=>{
    try{
     if(aborted)throw new LibraryError('io-failed');control.check();noLinks(sourceFile);const info=statSync(sourceFile);if(!info.isFile()||info.size!==file.bytes)throw new LibraryError('directory-changed');
     const input=createReadStream(sourceFile,{highWaterMark:bufferBytes,end:Math.max(0,file.bytes-1)});
     inputs.set(input,finished(input).catch(()=>{}));input.once('close',()=>inputs.delete(input));callback(null,input);
    }catch(error){callback(error,undefined as unknown as Readable);}
   });
  }
  zip.end({forceZip64Format:true,comment:''});await complete;await Promise.all(inputs.values());syncFile(target);
 }catch(error){aborted=true;const closing=[...inputs.values()];for(const input of inputs.keys())input.destroy();source.destroy();output.destroy();await Promise.all([complete.catch(()=>{}),...closing]);throw error;}
 return {diskBound,actualBytes:statSync(target).size};
}
/** Own the descriptor independently of yauzl's one-shot error forwarding. */
class ZipFileReader extends yauzl.RandomAccessReader {
 private ranges=new Map<Readable,Promise<void>>();
 private closing?:Promise<void>;
 constructor(private file:FileHandle){super();}
 _readStreamForRange(start:number,end:number){
  if(this.closing)throw new LibraryError('invalid-backup');const file=this.file;
  const input=Readable.from((async function*(){for(let position=start;position<end;){const buffer=Buffer.allocUnsafe(Math.min(bufferBytes,end-position));const {bytesRead}=await file.read(buffer,0,buffer.length,position);if(!bytesRead)return;position+=bytesRead;yield buffer.subarray(0,bytesRead);}})(),{objectMode:false,highWaterMark:bufferBytes});
  // yauzl forwards read errors; this promise only waits for range teardown before closing the file.
  const done=finished(input).catch(()=>{});this.ranges.set(input,done);void done.then(()=>this.ranges.delete(input));return input;
 }
 release(){
  if(!this.closing)this.closing=(async()=>{const pending=[...this.ranges.values()];for(const input of this.ranges.keys())input.destroy();await Promise.all(pending);await this.file.close();})();
  return this.closing;
 }
 close(callback:(error:Error|null)=>void){void this.release().then(()=>callback(null),error=>callback(error));}
}
async function openZip(file:string){
 noLinks(file);const handle=await fsPromises.open(file,'r'),reader=new ZipFileReader(handle);let zip:yauzl.ZipFile;
 try{const {size}=await handle.stat();zip=await new Promise<yauzl.ZipFile>((resolve,reject)=>yauzl.fromRandomAccessReader(reader,size,{lazyEntries:true,autoClose:false,validateEntrySizes:true,strictFileNames:true},(error,value)=>error?reject(error):resolve(value)));}
 catch(error){try{await reader.release();}catch(closeError){throw new AggregateError([error,closeError],'zip-open-and-close-failed');}throw new LibraryError('invalid-backup');}
 let readError:Error|undefined;const remember=(error:Error)=>{readError??=error;};zip.on('error',remember);
 return {zip,close:async()=>{try{zip.close();await reader.release();}catch(closeError){if(readError&&readError!==closeError)throw new AggregateError([readError,closeError],'zip-read-and-close-failed');throw closeError;}finally{zip.off('error',remember);}}};
}
export async function nextEntry(zip:yauzl.ZipFile):Promise<yauzl.Entry|null>{return new Promise((resolve,reject)=>{const clear=()=>{zip.off('entry',entry);zip.off('end',end);zip.off('error',fail);};const entry=(value:yauzl.Entry)=>{clear();resolve(value);};const end=()=>{clear();resolve(null);};const fail=(error:Error)=>{clear();reject(error);};zip.once('entry',entry);zip.once('end',end);zip.once('error',fail);zip.readEntry();});}
export function ordinaryEntry(entry:yauzl.Entry){const mode=(entry.externalFileAttributes>>>16)&0xf000;if(entry.compressionMethod!==0||entry.compressedSize!==entry.uncompressedSize||entry.isEncrypted()||(entry.externalFileAttributes&0x410)!==0||mode!==0&&mode!==0x8000||!Number.isSafeInteger(entry.uncompressedSize)||entry.uncompressedSize<0)throw new LibraryError('invalid-backup');}
export async function entryStream(zip:yauzl.ZipFile,entry:yauzl.Entry){return new Promise<Readable>((resolve,reject)=>zip.openReadStream(entry,(error,stream)=>error?reject(error):resolve(stream)));}

// Approved on 2026-11-16 after the isolated metadata and lowercase-expansion probe.
export const manifestByteLimit=32*1048576;
export const manifestFileLimit=100000;
const identity=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function manifestBytes(manifest:BackupManifest){
 if(manifest.files.length>manifestFileLimit)throw new LibraryError('backup-metadata-budget');
 // Bound serialized allocation as entries arrive, before serializing the full list.
 let size=Buffer.byteLength(JSON.stringify({...manifest,files:[]}));for(const [index,file] of manifest.files.entries()){size+=Buffer.byteLength(JSON.stringify(file))+(index?1:0);if(size>manifestByteLimit)throw new LibraryError('backup-metadata-budget');}
 const bytes=Buffer.from(JSON.stringify(manifest));if(bytes.length>manifestByteLimit)throw new LibraryError('backup-metadata-budget');return bytes;
}
export function validateManifest(value:unknown,archiveBytes:number):BackupManifest{
 const shape=(v:any,keys:string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
 if(!shape(value,['backupFormatVersion','backupId','applicationVersion','databaseFormatVersion','sourceLibraryId','revision','createdAt','files']))throw new LibraryError('invalid-backup');
 const m=value as BackupManifest;
 if(m.backupFormatVersion!==1||![5,6,7,8].includes(m.databaseFormatVersion))throw new LibraryError('unsupported-version');
 if(!identity.test(m.backupId)||!identity.test(m.sourceLibraryId)||typeof m.applicationVersion!=='string'||Buffer.byteLength(m.applicationVersion)>256||!Number.isSafeInteger(m.revision)||m.revision<0||typeof m.createdAt!=='string'||!Number.isFinite(Date.parse(m.createdAt))||!Array.isArray(m.files)||!m.files.length||m.files.length>manifestFileLimit)throw new LibraryError('invalid-backup');
 const targets=new Set<string>();let bytes=0;
 for(const file of m.files){if(!shape(file,['path','bytes','sha256'])||typeof file.path!=='string'||!Number.isSafeInteger(file.bytes)||file.bytes<0||typeof file.sha256!=='string'||!/^[0-9a-f]{64}$/.test(file.sha256))throw new LibraryError('invalid-backup');archivePath(file.path);const key=file.path.toLowerCase();if(targets.has(key))throw new LibraryError('invalid-backup');targets.add(key);bytes+=file.bytes;if(!Number.isSafeInteger(bytes)||bytes>archiveBytes)throw new LibraryError('invalid-backup');}
 if(!targets.has('library.sqlite')||m.files.find(file=>file.path.toLowerCase()==='library.sqlite')?.path!=='library.sqlite')throw new LibraryError('invalid-backup');
 for(const key of targets){let parent=path.posix.dirname(key);while(parent!=='.'){if(targets.has(parent))throw new LibraryError('invalid-backup');parent=path.posix.dirname(parent);}}
 return m;
}
export async function readZipManifest(zip:yauzl.ZipFile,archiveBytes:number,control:TransferControl){
 const entry=await nextEntry(zip);if(!entry||entry.fileName!=='manifest.json')throw new LibraryError('invalid-backup');ordinaryEntry(entry);
 if(entry.uncompressedSize>manifestByteLimit||zip.entryCount>manifestFileLimit+1)throw new LibraryError('backup-metadata-budget');
 const buffer=Buffer.alloc(entry.uncompressedSize);let used=0;const stream=await entryStream(zip,entry);
 for await(const chunk of stream){control.check();used+=chunk.length;if(used>buffer.length)throw new LibraryError('invalid-backup');chunk.copy(buffer,used-chunk.length);}
 if(crc32(buffer)!==entry.crc32)throw new LibraryError('corrupt');if(used!==buffer.length)throw new LibraryError('invalid-backup');let value:unknown;try{value=JSON.parse(buffer.toString('utf8'));}catch{throw new LibraryError('invalid-backup');}
 const manifest=validateManifest(value,archiveBytes);if(zip.entryCount!==manifest.files.length+1)throw new LibraryError('invalid-backup');return manifest;
}
/** Validate the complete central directory before creating an extraction tree. */
export async function checkZip(file:string,control:TransferControl){
 const before=statSync(file),opened=await openZip(file),{zip}=opened;try{
  const manifest=await readZipManifest(zip,before.size,control),remaining=new Map(manifest.files.map(entry=>[entry.path,entry]));
  for(let entry=await nextEntry(zip);entry;entry=await nextEntry(zip)){control.check();ordinaryEntry(entry);archivePath(entry.fileName);const expected=remaining.get(entry.fileName);if(!expected||expected.bytes!==entry.uncompressedSize||!Number.isSafeInteger(entry.relativeOffsetOfLocalHeader)||entry.relativeOffsetOfLocalHeader<0||entry.relativeOffsetOfLocalHeader+entry.compressedSize>before.size)throw new LibraryError('invalid-backup');remaining.delete(entry.fileName);}
  if(remaining.size)throw new LibraryError('invalid-backup');const after=statSync(file);if(before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw new LibraryError('directory-changed');return {manifest,identity:{ino:before.ino,size:before.size,mtimeMs:before.mtimeMs}};
 }finally{await opened.close();}
}
export async function extractZip(file:string,target:string,expected:BackupManifest,control:TransferControl){
 const opened=await openZip(file),{zip}=opened,proofs=new Map<string,VerifiedResource>();try{
  const manifest=await readZipManifest(zip,statSync(file).size,control);if(JSON.stringify(manifest)!==JSON.stringify(expected))throw new LibraryError('directory-changed');
  const remaining=new Map(manifest.files.map(entry=>[entry.path,entry]));
  for(let entry=await nextEntry(zip);entry;entry=await nextEntry(zip)){
   control.check();ordinaryEntry(entry);archivePath(entry.fileName);const declared=remaining.get(entry.fileName);if(!declared||declared.bytes!==entry.uncompressedSize)throw new LibraryError('invalid-backup');remaining.delete(entry.fileName);
   const output=path.join(target,declared.path);makeDirectories(path.dirname(output));noLinks(path.dirname(output));let written=0,checksum=0;const hash=createHash('sha256');
   const meter=new Transform({transform(chunk,_e,done){try{control.check();written+=chunk.length;checksum=crc32(chunk,checksum);if(written>declared.bytes)throw new LibraryError('invalid-backup');hash.update(chunk);done(null,chunk);}catch(error){done(error as Error);}}});
   await pipeline(await entryStream(zip,entry),meter,createWriteStream(output,{flags:'wx',highWaterMark:bufferBytes}));if(checksum!==entry.crc32||written!==declared.bytes||hash.digest('hex')!==declared.sha256)throw new LibraryError('corrupt');syncFile(output);const info=statSync(output);proofs.set(declared.path,{bytes:written,sha256:declared.sha256,ino:info.ino,mtimeMs:info.mtimeMs});
  }
  if(remaining.size)throw new LibraryError('invalid-backup');return proofs;
 }finally{await opened.close();}
}
export async function verifyZip(file:string,expected:BackupManifest,control:TransferControl){
 const opened=await openZip(file),{zip}=opened;try{const manifest=await readZipManifest(zip,statSync(file).size,control);if(JSON.stringify(manifest)!==JSON.stringify(expected))throw new LibraryError('corrupt');const remaining=new Map(manifest.files.map(item=>[item.path,item]));
  for(let entry=await nextEntry(zip);entry;entry=await nextEntry(zip)){control.check();ordinaryEntry(entry);const declared=remaining.get(entry.fileName);if(!declared||entry.uncompressedSize!==declared.bytes)throw new LibraryError('invalid-backup');remaining.delete(entry.fileName);let bytes=0,checksum=0;const hash=createHash('sha256');for await(const chunk of await entryStream(zip,entry)){control.check();bytes+=chunk.length;checksum=crc32(chunk,checksum);if(bytes>declared.bytes)throw new LibraryError('corrupt');hash.update(chunk);}if(checksum!==entry.crc32||bytes!==declared.bytes||hash.digest('hex')!==declared.sha256)throw new LibraryError('corrupt');}if(remaining.size)throw new LibraryError('invalid-backup');
 }finally{await opened.close();}
}
