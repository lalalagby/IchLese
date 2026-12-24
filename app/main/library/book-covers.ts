import {execFile,execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {closeSync,existsSync,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readSync,unlinkSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {digest} from './content.js';
import {acquireImageDecoder,converterCommand} from './converter-runtime.js';
import {LibraryError} from './errors.js';
import {noLinks,publishDatabase,resourcePath} from './files.js';

export type BookCover={sha256:string;mediaType:'image/png'|'image/jpeg';bytes:number};
const maxOriginalBytes=20*1024*1024;
const maxThumbnailBytes=512*1024;
const converterOptions={windowsHide:true,timeout:120000,maxBuffer:1024*1024,encoding:'utf8' as const};

// A proof is for exact bytes and their detected type, never for a path or its timestamp.
const decoded=new Set<string>();
function remember(cover:BookCover) {
 const key=cover.mediaType+cover.sha256;
 if(decoded.size>=256&&!decoded.has(key))decoded.delete(decoded.values().next().value!);
 decoded.add(key);
}

export function bookCoverPath(cover:BookCover):string {
 if(typeof cover.sha256!=='string'||cover.sha256.length!==64||!/^[a-f0-9]{64}$/.test(cover.sha256)
  ||(cover.mediaType!=='image/png'&&cover.mediaType!=='image/jpeg')
  ||!Number.isSafeInteger(cover.bytes)||cover.bytes<1||cover.bytes>maxOriginalBytes)throw new LibraryError('corrupt');
 return 'covers/'+cover.sha256+(cover.mediaType==='image/png'?'.png':'.jpg');
}

/** Bound the allocation even when the selected file grows or is replaced during the read. */
function readOriginal(file:string) {
 noLinks(file);
 if(!lstatSync(file).isFile())throw new LibraryError('unsafe-path');
 const fd=openSync(file,'r');
 try {
  const before=fstatSync(fd);
  if(!before.isFile()||before.size<1||before.size>maxOriginalBytes)throw new LibraryError('image-budget');
  const bytes=Buffer.allocUnsafe(before.size);
  let offset=0;
  while(offset<bytes.length) {
   const count=readSync(fd,bytes,offset,bytes.length-offset,null);
   if(!count)throw new LibraryError('io-failed');
   offset+=count;
  }
  noLinks(file);
  const after=lstatSync(file);
  if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw new LibraryError('io-failed');
  return bytes;
 }finally{closeSync(fd);}
}

type DecodedCover=BookCover&{thumbnail?:string};
function parseDecoded(output:string):DecodedCover {
 const value=JSON.parse(output) as DecodedCover;
 bookCoverPath(value);
 return value;
}
function input(source:string,mode:'validate'|'thumbnail'){
 return JSON.stringify({kind:'page-image',coverMode:mode,source})+'\n';
}
function decodeCover(source:string,mode:'validate'|'thumbnail'):Promise<DecodedCover> {
 const {executable,args}=converterCommand('page_image.py');
 return new Promise((resolve,reject)=>{
  const child=execFile(executable,args,converterOptions,(error,stdout)=>{
   if(error){reject(new LibraryError('invalid-page-image'));return;}
   try{resolve(parseDecoded(stdout));}catch{reject(new LibraryError('invalid-page-image'));}
  });
  child.stdin!.on('error',()=>reject(new LibraryError('invalid-page-image')));
  child.stdin!.end(input(source,mode));
 });
}
function match(expected:BookCover,actual:BookCover){
 if(expected.mediaType!==actual.mediaType||expected.bytes!==actual.bytes||expected.sha256!==actual.sha256)throw new LibraryError('corrupt');
}

/** Check the actual regular file on every use; restoration must also reject correctly hashed invalid images. */
export function validateBookCover(root:string,cover:BookCover):void {
 const file=resourcePath(root,bookCoverPath(cover));
 const bytes=readOriginal(file);
 if(bytes.length!==cover.bytes||digest(bytes)!==cover.sha256)throw new LibraryError('corrupt');
 if(decoded.has(cover.mediaType+cover.sha256))return;
 const {executable,args}=converterCommand('page_image.py');
 try {
  const output=execFileSync(executable,args,{...converterOptions,input:input(file,'validate')});
  match(cover,parseDecoded(output));
 }catch{throw new LibraryError('corrupt');}
 remember(cover);
}

// A native chooser can return a mapped network drive or an online-only placeholder.
// Inspect the drive before resolving the path, then inspect parents before their children.
function requireLocalSource(source:string) {
 if(process.platform!=='win32')return;
 if(!/^[a-z]:[\\/]/i.test(source))throw new LibraryError('non-local');
 const script=`$ErrorActionPreference='Stop'
$source=$env:ICHLESE_COVER_SOURCE
$root=[IO.Path]::GetPathRoot($source)
if([IO.DriveInfo]::new($root).DriveType -notin @('Fixed','Removable','CDRom','Ram')){'non-local';exit}
$current=$root
foreach($part in $source.Substring($root.Length).Split([char[]]@('\\','/'),[StringSplitOptions]::RemoveEmptyEntries)){
 $current=[IO.Path]::Combine($current,$part)
 $item=Get-Item -Force -LiteralPath $current
 if($item.LinkType -in @('SymbolicLink','Junction')){'unsafe-path';exit}
 if(([int]$item.Attributes -band 0x00441000) -ne 0){'non-local';exit}
}
'ok'`;
 const verdict=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
  {windowsHide:true,encoding:'utf8',timeout:15000,env:{...process.env,ICHLESE_COVER_SOURCE:source}}).trim();
 if(verdict!=='ok')throw new LibraryError(verdict==='unsafe-path'?'unsafe-path':'non-local');
}

export async function prepareBookCover(root:string,source:string):Promise<BookCover> {
 const release=await acquireImageDecoder();
 try {
  requireLocalSource(source);
  const original=readOriginal(source),sha256=digest(original);
  noLinks(root);
  // Probe only the matching content-addressed file. Its actual bytes and decoded type decide reuse.
  const mediaType=original.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':'image/jpeg';
  const existing:BookCover={mediaType,sha256,bytes:original.length};
  if(existsSync(path.join(root,'resources',bookCoverPath(existing)))) {
   validateBookCover(root,existing);
   return existing;
  }
  const pending=path.join(root,'.pending');
  if(!existsSync(pending))mkdirSync(pending);
  noLinks(pending);
  const stage=path.join(pending,'cover-'+randomUUID());
  // Keep the exclusive file handle pinned until publication or cleanup to identify this exact stage.
  const fd=openSync(stage,'wx');
  try {
   writeFileSync(fd,original);
   fsyncSync(fd);
   const result=await decodeCover(stage,'validate');
   const cover:BookCover={mediaType:result.mediaType,sha256,bytes:original.length};
   match(cover,result);
   if(digest(readOriginal(source))!==sha256||digest(readOriginal(stage))!==sha256)throw new LibraryError('io-failed');
   const resources=path.join(root,'resources');
   noLinks(resources);
   const directory=path.join(resources,'covers');
   if(!existsSync(directory))mkdirSync(directory);
   noLinks(directory);
   const target=path.join(resources,bookCoverPath(cover));
   if(!existsSync(target)) {
    // Same-volume, no-replace publication. A concurrent publisher is accepted only after re-reading its result.
    try{publishDatabase(stage,target);}catch(error){if(!existsSync(target))throw error;}
   }
   remember(cover);
   validateBookCover(root,cover);
   return cover;
  }finally{
   try {
    noLinks(pending);
    const current=lstatSync(stage,{bigint:true,throwIfNoEntry:false});
    const owned=fstatSync(fd,{bigint:true});
    if(current?.isFile()&&current.dev===owned.dev&&current.ino===owned.ino)unlinkSync(stage);
   }finally{closeSync(fd);}
  }
 }finally{release();}
}

export async function readBookCover(root:string,cover:BookCover):Promise<string> {
 const release=await acquireImageDecoder();
 try {
  const file=resourcePath(root,bookCoverPath(cover));
  const info=lstatSync(file);
  if(!info.isFile()||info.size!==cover.bytes)throw new LibraryError('corrupt');
  let result:DecodedCover;
  try{result=await decodeCover(file,'thumbnail');}catch{throw new LibraryError('corrupt');}
  match(cover,result);
  const thumbnail=result.thumbnail;
  if(typeof thumbnail!=='string'||thumbnail.length>4*Math.ceil(maxThumbnailBytes/3)||!thumbnail.startsWith('iVBORw0KGgo'))throw new LibraryError('corrupt');
  remember(cover);
  validateBookCover(root,cover);
  return 'data:image/png;base64,'+thumbnail;
 }finally{release();}
}
