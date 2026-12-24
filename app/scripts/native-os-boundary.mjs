// Linux-only test boundary: Windows drive classification, not SQLite, IPC, picker or app logic.
import {createRequire,syncBuiltinESMExports} from 'node:module';
const require=createRequire(import.meta.url),threads=require('node:worker_threads'),ActualWorker=threads.Worker;
threads.Worker=class extends ActualWorker{
 constructor(filename,options){
  if(filename instanceof URL&&filename.pathname.endsWith('/library/worker.js')){
   const source=`import {createRequire,syncBuiltinESMExports} from 'node:module';const require=createRequire(${JSON.stringify(new URL('../package.json',import.meta.url).pathname)}),child=require('node:child_process'),original=child.execFile;child.execFile=(...args)=>original(...args);child.execFile[Symbol.for('nodejs.util.promisify.custom')]=async(file,...args)=>file==='powershell.exe'?{stdout:'ok',stderr:''}:require('node:util').promisify(original)(file,...args);syncBuiltinESMExports();await import(${JSON.stringify(filename.href)});`;
   super(new URL('data:text/javascript,'+encodeURIComponent(source)),options);
  }else super(filename,options);
 }
};syncBuiltinESMExports();await import('../dist-main/main/main.js');
