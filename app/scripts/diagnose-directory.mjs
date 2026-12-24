import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {_electron as electron} from 'playwright';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const out=path.resolve('artifacts','directory-diagnosis-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const root=await mkdtemp(path.join(out,'中文 目录-'));
const {inspectDirectory}=await import('../dist-main/main/library/files.js');
const systemRoot=process.env.SystemRoot;
for(const key of Object.keys(process.env))if(key.toLowerCase()==='path')delete process.env[key];
process.env.Path=[path.join(systemRoot,'System32'),systemRoot,path.join(systemRoot,'System32','WindowsPowerShell','v1.0')].join(';');
const results=[];
for(let i=0;i<8;i++){const start=performance.now();try{results.push({mode:'sequential',result:await inspectDirectory(root),elapsedMs:performance.now()-start});}catch(e){results.push({mode:'sequential',error:String(e),code:e.code,signal:e.signal,killed:e.killed,stdout:e.stdout,stderr:e.stderr,elapsedMs:performance.now()-start});}}
for(let round=0;round<2;round++)await Promise.all(Array.from({length:4},async()=>{const start=performance.now();try{results.push({mode:'parallel-4',result:await inspectDirectory(root),elapsedMs:performance.now()-start});}catch(e){results.push({mode:'parallel-4',error:String(e),code:e.code,signal:e.signal,killed:e.killed,stdout:e.stdout,stderr:e.stderr,elapsedMs:performance.now()-start});}}));
const packaged=JSON.parse(await readFile('artifacts/latest-package.json','utf8'));
const profile=await mkdtemp(path.join(out,'profile-'));
const app=await electron.launch({executablePath:path.join(packaged.path,'IchLese.exe'),args:['--user-data-dir='+profile],env:process.env,timeout:60000});
try {
 const moduleUrl=pathToFileURL(path.join(packaged.path,'resources/app/dist-main/main/library/files.js')).href;
 const inspect=async(mode)=>{
  const result=await app.evaluate(async({},args)=>{
   const require=process.getBuiltinModule('module').createRequire(args.moduleUrl);
   const {inspectDirectory}=require('./files.js');const start=performance.now();
   try {return {result:await inspectDirectory(args.root),elapsedMs:performance.now()-start};}
   catch(e){return {error:String(e),code:e.code,signal:e.signal,killed:e.killed,stderr:e.stderr,stdout:e.stdout,elapsedMs:performance.now()-start};}
  },{moduleUrl,root});
  results.push({mode,...result});
 };
 for(let i=0;i<4;i++)await inspect('packaged-sequential');
 await Promise.all(Array.from({length:4},()=>inspect('packaged-parallel-4')));
}finally{await app.close();}
await writeFile(path.join(out,'results.json'),JSON.stringify({package:packaged.path,results},null,2));
const failures=results.filter(r=>r.error);
console.log(JSON.stringify({out,total:results.length,failures,rangeMs:[Math.min(...results.map(r=>r.elapsedMs)),Math.max(...results.map(r=>r.elapsedMs))]}));
if(failures.length)process.exitCode=1;
