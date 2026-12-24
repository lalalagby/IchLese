// Linux-only test boundary: Windows drive classification, not SQLite, IPC, picker or app logic.
import {createRequire,syncBuiltinESMExports} from 'node:module';
const require=createRequire(import.meta.url),threads=require('node:worker_threads'),ActualWorker=threads.Worker;
threads.Worker=class extends ActualWorker{
 constructor(filename,options){
  if(filename instanceof URL&&filename.pathname.endsWith('/library/worker.js')){
   const source=`import {createRequire,syncBuiltinESMExports} from 'node:module';const require=createRequire(${JSON.stringify(new URL('../package.json',import.meta.url).pathname)}),child=require('node:child_process'),original=child.execFile;child.execFile=(...args)=>original(...args);child.execFile[Symbol.for('nodejs.util.promisify.custom')]=async(file,...args)=>file==='powershell.exe'?{stdout:'ok',stderr:''}:require('node:util').promisify(original)(file,...args);const actualSpawn=child.spawn;child.spawn=(executable,args,options)=>args?.[0]?.endsWith('/converter/page_image.py')?actualSpawn(executable,['-c','import sys,time,runpy;time.sleep(2);runpy.run_path(sys.argv[1],run_name="__main__")',args[0]],options):actualSpawn(executable,args,options);syncBuiltinESMExports();await import(${JSON.stringify(filename.href)});`;
   super(new URL('data:text/javascript,'+encodeURIComponent(source)),options);
  }else super(filename,options);
 }
};syncBuiltinESMExports();await import('../dist-main/main/main.js');
