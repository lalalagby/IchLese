import { createReadStream, createWriteStream, statfsSync, mkdirSync, renameSync, statSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import {converterCommand, converterOutputByteLimit, converterTimeoutMs} from './converter-runtime.js';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { LibraryStore } from './store.js';
import { LibraryError } from './errors.js';
import { flushVerifiedFile, readBookImage, validateContent } from './content.js';
import { noLinks } from './files.js';
import { originalPdfByteLimit, type Book, type Content, type Prepared } from '../../shared/content.js';

type Candidate = {book:Book; stage:string; published:boolean} & (
  {committed:false; content:Content} | {committed:true; resources:Content['resources']}
);
function importStream(file:string,size:number,signal:AbortSignal) {
  return size===0?Readable.from([]):createReadStream(file,{end:size-1,signal});
}
async function importDigest(file:string,size:number,signal:AbortSignal) {
  const hash=createHash('sha256');
  let bytes=0;
  for await(const chunk of importStream(file,size,signal)){
    signal.throwIfAborted();
    bytes+=chunk.length;
    hash.update(chunk);
  }
  if(bytes!==size || statSync(file).size!==size)throw new LibraryError('io-failed');
  return hash.digest('hex');
}
export class ImportService {
  private active?: AbortController;
  get pending(){return [...this.candidates.values()].some(candidate=>!candidate.committed);}
  get inFlight(){return !!this.active;}
  cancelConversion() { this.active?.abort(new LibraryError('conversion-cancelled')); }
  private candidates = new Map<string,Candidate>();
  constructor(private root:string, private store:LibraryStore) {}
  async prepare(source:string): Promise<Prepared> {
    if(this.active)throw new LibraryError('busy');
    const active=new AbortController();
    this.active=active;
    try {return await this.prepareFile(source,active.signal);}
    catch(error){active.signal.throwIfAborted();throw error;}
    finally {this.active=undefined;}
  }
  private async prepareFile(source:string,signal:AbortSignal):Promise<Prepared> {
    const format = path.extname(source).slice(1).toLowerCase();
    if (format !== 'docx' && format !== 'pdf' && format !== 'epub') return {kind:'rejected',reason:'请选择 DOCX、PDF 或 EPUB。',warnings:[]};
    const before=statSync(source);
    if (!before.isFile() || !Number.isSafeInteger(before.size)) throw new LibraryError('io-failed');
    const fingerprint=await importDigest(source,before.size,signal);
    signal.throwIfAborted();
    const stableSource=()=>{const now=statSync(source);return now.dev===before.dev && now.ino===before.ino
      && now.size===before.size && now.mtimeMs===before.mtimeMs;};
    if(!stableSource())throw new LibraryError('io-failed');
    const duplicate=this.store.findBook(fingerprint);
    if(duplicate)return {kind:'duplicate',book:duplicate,...(this.store.isRemoved(duplicate.book_id)?{removed:true}:{})};

    noLinks(this.root);
    const disk=statfsSync(this.root,{bigint:true});
    if(BigInt(before.size)+64n*1024n*1024n>disk.bavail*disk.bsize)
      throw new LibraryError('insufficient-space');
    const id=randomUUID(), stage=path.join(this.root,'.pending',id);
    if (existsSync(path.join(this.root,'.pending'))) noLinks(path.join(this.root,'.pending'));
    mkdirSync(stage,{recursive:true});
    const input=path.join(stage,'original.'+format);
    await pipeline(importStream(source,before.size,signal),createWriteStream(input,{flags:'wx'}),{signal});
    if(!stableSource())throw new LibraryError('io-failed');
    const checks=await Promise.allSettled([input,source].map(file=>importDigest(file,before.size,signal)));
    for(const result of checks){
      if(result.status==='rejected')throw result.reason;
      if(result.value!==fingerprint)throw new LibraryError('io-failed');
    }
    if(!stableSource())
      throw new LibraryError('io-failed');
    signal.throwIfAborted();
    const {executable,args}=converterCommand('main.py');
    const output=await new Promise<string | null>((resolve,reject)=>{
      const child=spawn(executable,args,{windowsHide:true,stdio:['pipe','pipe','pipe']});
      let failure:LibraryError|undefined;
      const stop=(code:string)=>{failure??=new LibraryError(code);child.kill();};
      const cancel=()=>stop('conversion-cancelled');
      signal.addEventListener('abort',cancel,{once:true});
      const deadline=setTimeout(()=>stop('conversion-timeout'),converterTimeoutMs);
      const chunks:Buffer[]=[];
      let outputBytes = 0;
      let overBudget = false;
      child.stdout.on('data', (chunk: Buffer) => {
        if (overBudget || failure) return;
        outputBytes += chunk.length;
        if (outputBytes > converterOutputByteLimit) {
          overBudget = true;
          chunks.length = 0;
          child.kill();
        } else {
          chunks.push(chunk);
        }
      });
      child.stderr.resume();
      child.on('error',()=>{failure??=new LibraryError('conversion-failed');});
      child.on('close',code=>{
        clearTimeout(deadline);
        signal.removeEventListener('abort',cancel);
        if(failure)reject(failure);
        else if(overBudget)resolve(null);
        else if(code===0)resolve(Buffer.concat(chunks,outputBytes).toString('utf8'));
        else reject(new LibraryError('conversion-failed'));
      });
      child.stdin.on('error',()=>{if(!overBudget)stop('conversion-failed');});
      child.stdin.end(JSON.stringify({input_path:input,book_id:id})+'\n');
    });
    if (output === null) return {kind:'rejected',reason:'转换后的正文超过导入上限。',warnings:[]};
    let converted;
    try { converted=JSON.parse(output); } catch { throw new LibraryError('conversion-failed'); }
    if (!converted || typeof converted!=='object' || Array.isArray(converted) || !Array.isArray(converted.warnings) || converted.warnings.some((w:unknown)=>typeof w!=='string')) throw new LibraryError('invalid-content');
    if (converted.kind==='rejected' && typeof converted.reason==='string') return converted;
    if (converted.kind!=='preview') throw new LibraryError('conversion-failed');
    const content:unknown=converted.content;
    validateContent(content,fingerprint);
    if(format==='pdf' && before.size>originalPdfByteLimit){
      if(content.layout==='original-pdf')
        converted.warnings.push('此书只能按原版阅读，原件超过 256 MiB。确认后可保存到书库，但无法在应用内打开阅读。');
      else if(content.document.children.some(node=>node.type==='table'&&node.source_map))
        converted.warnings.push('原件超过 256 MiB，可阅读流式正文，无法打开图表来源页。');
    }
    const book:Book={book_id:id,fingerprint,title:(format==='epub' && typeof converted.title==='string' && converted.title.trim()) || path.basename(source,path.extname(source)) || '未命名书籍',format,original_path:`books/${id}/original.${format}`,imported_at:new Date().toISOString()};
    this.candidates.set(id,{book,content,stage,published:false,committed:false});
    return {kind:'preview',token:id,title:book.title,format,warnings:converted.warnings,content};
  }
  confirm(token:string):Book {
    const c=this.candidates.get(token);
    if(!c) throw new LibraryError('stale-preview');
    if(c.committed) return c.book;
    const duplicate=this.store.findBook(c.book.fingerprint);
    if(duplicate) return this.finish(token,c,duplicate);
    const parent=path.join(this.root,'resources','books'), target=path.join(parent,c.book.book_id);
    // Both branches check every ancestor, including the library root.
    if(existsSync(parent)) noLinks(parent);
    else { noLinks(path.join(this.root,'resources')); mkdirSync(parent); }
    if(!c.published) {
      const files=[{file:path.join(c.stage,'original.'+c.book.format),hash:c.book.fingerprint},...c.content.resources.map(r=>({file:path.join(c.stage,'images',path.basename(r.path)),hash:r.sha256}))];
      for(const f of files) { noLinks(f.file); flushVerifiedFile(f.file,f.hash); }
      if(existsSync(target)) throw new LibraryError('io-failed');
      renameSync(c.stage,target); c.published=true;
    }
    const book=this.store.insertBook(c.book,c.content);
    return this.finish(token,c,book);
  }
  private finish(token:string,c:Extract<Candidate,{committed:false}>,book:Book) {
    this.candidates.set(token,{book,stage:c.stage,published:c.published,committed:true,resources:c.content.resources});
    return book;
  }
  cancel(token:string) { this.candidates.delete(token); }
  image(token:string,ref:string) {
    const c=this.candidates.get(token);
    if(!c)throw new LibraryError('stale-preview');
    const r=(c.committed?c.resources:c.content.resources).find(resource=>resource.ref===ref);
    if(!r) throw new LibraryError('stale-preview');
    const file=c.published ? path.join(this.root,'resources',r.path) : path.join(c.stage,'images',path.basename(r.path));
    noLinks(file);return readBookImage(file,r);
  }
}
