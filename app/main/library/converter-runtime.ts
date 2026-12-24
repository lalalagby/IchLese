import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
export const converterTimeoutMs = 5 * 60 * 1000;
export const converterOutputByteLimit = 64 * 1024 * 1024;
let decoderTail=Promise.resolve();
/** Page images and book covers share the single full-resolution decoder. */
export async function acquireImageDecoder(signal?:AbortSignal) {
 signal?.throwIfAborted();
 const previous=decoderTail;
 let release!:()=>void;
 decoderTail=new Promise<void>(resolve=>{release=resolve;});
 if(!signal){await previous;return release;}
 // Cancel a queued transfer immediately, but hand its slot on only when its predecessor releases.
 await new Promise<void>((resolve,reject)=>{
  const onAbort=()=>{void previous.then(release);reject(signal.reason);};
  signal.addEventListener('abort',onAbort,{once:true});
  void previous.then(()=>{signal.removeEventListener('abort',onAbort);resolve();});
 });
 return release;
}

export async function withImageDecoder<T>(work:()=>T|Promise<T>,signal?:AbortSignal):Promise<T> {
 const release=await acquireImageDecoder(signal);
 try{signal?.throwIfAborted();return await work();}finally{release();}
}

/** Resolve the shipped converter or the supported project virtual environment. */
export function converterCommand(script:'main.py'|'page_image.py'){
 const sourceRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),appRoot=path.basename(sourceRoot)==='dist-main'?path.dirname(sourceRoot):sourceRoot,bundled=path.join(appRoot,'converter-runtime','ichlese-converter.exe');
 return existsSync(bundled)?{executable:bundled,args:[]}:{executable:process.platform==='win32'?path.resolve(appRoot,'../il_env/Scripts/python.exe'):'/workspace/il_env/bin/python',args:[path.join(appRoot,'converter',script)]};
}
