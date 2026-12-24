import {randomUUID} from 'node:crypto';
import {readSync,writeFileSync,existsSync,mkdirSync,readFileSync,statSync,openSync,fsyncSync,closeSync,renameSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {acquireImageDecoder,converterCommand} from './converter-runtime.js';
import path from 'node:path';
import {LibraryStore} from './store.js';
import {LibraryError} from './errors.js';
import {noLinks} from './files.js';
import {digest} from './content.js';
import {pageResourceIds,validPageId,validatePageDocument,validatePageTitle,pageFields,compactBytes,samePageTarget,type PageTarget,type StagedPageImage} from '../../shared/pages.js';
export type PageImageMetadata={resourceId:string;pageId:string;sha256:string;mediaType:'image/png'|'image/jpeg';byteLength:number;width:number;height:number};
type Candidate=PageImageMetadata&{token:string;file:string;previewFile:string};
/** Session-owned capabilities. Only the main-process file picker supplies source paths. */
export class PageImageService {
 private candidates=new Map<string,Candidate>();
 private previews=new Map<string,string>();
 private temporaryBytes=0;
 private active=false;
 private closed=false;
 private cancellations=new Set<()=>void>();
 constructor(private root:string,private store:LibraryStore){}
 get inFlight(){return this.active||this.cancellations.size>0;}
 cancelActive(){for(const cancel of this.cancellations)cancel();}
 close(){this.closed=true;this.cancelActive();this.previews.clear();this.candidates.clear();}
 private async decode(source:string,preview:string):Promise<Omit<PageImageMetadata,'resourceId'|'pageId'>>{
  let kill:(()=>void)|undefined,cancelled=false;const cancel=()=>{cancelled=true;kill?.();};this.cancellations.add(cancel);const release=await acquireImageDecoder();
  try{if(this.closed||cancelled)throw new LibraryError('invalid-page-image');this.active=true;const {executable,args}=converterCommand('page_image.py');return await new Promise((resolve,reject)=>{
   const child=spawn(executable,args,{windowsHide:true,stdio:['pipe','pipe','pipe']});let output='',failure=false;
   const stop=()=>{failure=true;child.kill();};kill=stop;const timer=setTimeout(stop,120000);
   child.stdout.setEncoding('utf8');child.stdout.on('data',(chunk:string)=>{output+=chunk;if(output.length>4096)stop();});child.stderr.resume();
   child.on('error',()=>{failure=true;});child.stdin.on('error',()=>{failure=true;});
   child.on('close',code=>{clearTimeout(timer);if(code!==0||failure||this.closed){reject(new LibraryError('invalid-page-image'));return;}try{const value=JSON.parse(output);if(!pageFields(value,['mediaType','width','height','byteLength','sha256'])||!['image/png','image/jpeg'].includes(value.mediaType)||!Number.isSafeInteger(value.width)||!Number.isSafeInteger(value.height)||value.width<1||value.height<1||value.width*value.height>40000000||!Number.isSafeInteger(value.byteLength)||value.byteLength<1||value.byteLength>20971520||!/^[0-9a-f]{64}$/.test(value.sha256))throw Error();resolve({mediaType:value.mediaType,byteLength:value.byteLength,width:value.width,height:value.height,sha256:value.sha256});}catch{reject(new LibraryError('invalid-page-image'));}});
   child.stdin.end(JSON.stringify({kind:'page-image',source,preview})+'\n');
  });}finally{this.active=false;this.cancellations.delete(cancel);release();}
 }
 private preview(resourceId:string,file:string){noLinks(file);if(statSync(file).size>64*1048576)throw new LibraryError('image-budget');this.previews.set(resourceId,file);return 'data:image/png;base64,'+readFileSync(file).toString('base64');}

 async stage(pageId:string,source:string):Promise<StagedPageImage>{
  if(this.active||this.closed)throw new LibraryError('busy');this.store.getPage(pageId);noLinks(source);
  const before=statSync(source);if(!before.isFile()||before.size<1||before.size>20971520)throw new LibraryError('image-budget');
  // Charge files while they exist, including rejected attempts; no implicit deletion.
  if(this.temporaryBytes+before.size+64*1048576>128*1048576)throw new LibraryError('image-budget');
  const token=randomUUID(),resourceId=randomUUID(),parent=path.join(this.root,'.pending');noLinks(this.root);if(existsSync(parent))noLinks(parent);mkdirSync(parent,{recursive:true});
  const directory=path.join(parent,token);mkdirSync(directory);const file=path.join(directory,'original'),previewFile=path.join(directory,'preview.png');
  const input=openSync(source,'r'),chunk=Buffer.allocUnsafe(65536);let copied=0,output:number|undefined;
  try{output=openSync(file,'wx');for(;;){const count=readSync(input,chunk,0,chunk.length,null);if(!count)break;copied+=count;if(copied>20971520)throw new LibraryError('image-budget');writeFileSync(output,chunk.subarray(0,count));}}finally{closeSync(input);if(output!==undefined)closeSync(output);if(existsSync(file))this.temporaryBytes+=statSync(file).size;}
  try{
   const metadata=await this.decode(file,previewFile);const after=statSync(source);
   if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||digest(readFileSync(source))!==metadata.sha256||digest(readFileSync(file))!==metadata.sha256)throw new LibraryError('io-failed');
   this.store.getPage(pageId);const candidate={...metadata,resourceId,pageId,token,file,previewFile};this.candidates.set(token,candidate);
   return {token,resourceId,preview:this.preview(resourceId,previewFile),mediaType:metadata.mediaType,byteLength:metadata.byteLength,width:metadata.width,height:metadata.height};
  }finally{if(existsSync(previewFile))this.temporaryBytes+=statSync(previewFile).size;}
 }
 private target(c:PageImageMetadata){return path.join(this.root,'resources/page-images',c.pageId,c.resourceId+(c.mediaType==='image/png'?'.png':'.jpg'));}
 private verify(file:string,c:PageImageMetadata){noLinks(file);if(statSync(file).size!==c.byteLength||digest(readFileSync(file))!==c.sha256)throw new LibraryError('corrupt');}
 save(revision:number,pageId:string,expectedDocumentRevision:number,saveId:string,target:PageTarget,session:string){
  // Validate before touching files; store repeats current-state checks in its transaction.
  try{if(!validPageId(pageId)||!validPageId(saveId)||!Number.isSafeInteger(revision)||revision<0||!Number.isSafeInteger(expectedDocumentRevision)||expectedDocumentRevision<0||!pageFields(target,['title','document','imageTokens'])||!Array.isArray(target.imageTokens)||target.imageTokens.some(x=>!validPageId(x))||new Set(target.imageTokens).size!==target.imageTokens.length)throw Error();validatePageTitle(target.title);validatePageDocument(target.document);compactBytes({session,revision,pageId,expectedDocumentRevision,saveId,...target},4194304);}catch{throw new LibraryError('invalid-page');}
  const current=this.store.getPage(pageId),same=samePageTarget({title:current.page.title,document:current.document},{title:target.title,document:target.document});
  if(current.lastSaveId===saveId)return this.store.savePage(revision,pageId,expectedDocumentRevision,saveId,target,session);
  if(current.documentRevision!==expectedDocumentRevision)throw new LibraryError('stale-page-document');if(current.workspace.revision!==revision)throw new LibraryError('stale-revision');
  if(same){if(target.imageTokens.length)throw new LibraryError('invalid-page-image');return this.store.savePage(revision,pageId,expectedDocumentRevision,saveId,target,session);}
  if(revision===Number.MAX_SAFE_INTEGER||expectedDocumentRevision===Number.MAX_SAFE_INTEGER)throw new LibraryError('revision-exhausted');
  const referenced=new Set(pageResourceIds(target.document));const candidates=target.imageTokens.map(token=>{const c=this.candidates.get(token);if(!c||c.pageId!==pageId||!referenced.has(c.resourceId))throw new LibraryError('invalid-page-image');return c;});
  const needed=this.store.unpublishedPageResources(pageId,[...referenced]);if(needed.length!==candidates.length||needed.some(id=>!candidates.some(c=>c.resourceId===id)))throw new LibraryError('invalid-page-image');
  for(const c of candidates){const targetFile=this.target(c),parent=path.dirname(targetFile),base=path.dirname(parent);noLinks(path.join(this.root,'resources'));if(existsSync(base))noLinks(base);else mkdirSync(base);if(existsSync(parent))noLinks(parent);else mkdirSync(parent);
   if(existsSync(targetFile)){this.verify(targetFile,c);}else{this.verify(c.file,c);const fd=openSync(c.file,'r+');try{fsyncSync(fd);}finally{closeSync(fd);}renameSync(c.file,targetFile);this.temporaryBytes-=c.byteLength;c.file=targetFile;}
  }
  return this.store.savePage(revision,pageId,expectedDocumentRevision,saveId,target,session,candidates);
 }
 async read(pageId:string,resourceId:string){
  const metadata=this.store.pageImage(pageId,resourceId);this.verify(this.target(metadata),metadata);
  const cached=this.previews.get(resourceId);if(cached)return this.preview(resourceId,cached);
  if(this.temporaryBytes+64*1048576>128*1048576)throw new LibraryError('image-budget');
  const parent=path.join(this.root,'.pending');if(existsSync(parent))noLinks(parent);else mkdirSync(parent);const directory=path.join(parent,randomUUID());mkdirSync(directory);const file=path.join(directory,'preview.png');
  try{await this.decode(this.target(metadata),file);return this.preview(resourceId,file);}finally{if(existsSync(file))this.temporaryBytes+=statSync(file).size;}
 }
}
