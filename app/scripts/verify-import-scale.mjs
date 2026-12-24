import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
const exec=promisify(execFile);
const out=path.resolve('artifacts','import-scale-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const profile=await mkdtemp(path.join(out,'profile-')),library=await mkdtemp(path.join(out,'library-'));
const executablePath=process.env.ICHLESE_EXECUTABLE??path.join(JSON.parse(await readFile('artifacts/latest-package.json','utf8')).path,'IchLese.exe');
const sources=JSON.parse(await readFile('artifacts/latest-performance-fixtures.json','utf8'));
const app=await electron.launch({chromiumSandbox:true,executablePath,args:['--user-data-dir='+profile],timeout:60000});
const results=[];
try {
 const page=await app.firstWindow();page.setDefaultTimeout(180000);
 await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
 await page.getByRole('button',{name:'选择本地数据目录'}).click();
 await page.getByRole('button',{name:'创建资料库',exact:true}).click();
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},sources[1]);
 await page.getByRole('button',{name:'导入书籍',exact:true}).click();
 await page.getByRole('button',{name:'取消转换',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'转换已取消'}).waitFor();
 await page.getByRole('button',{name:'取消此项',exact:true}).click();
 await page.getByRole('button',{name:'完成',exact:true}).click();
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
 const pid=await app.evaluate(()=>process.pid);
 for(const [index,source] of sources.entries()) {
  const samples=[];let done=false;
  const sampling=(async()=>{while(!done){
   const command=`$rows=Get-CimInstance Win32_Process;$ids=@(${pid});do{$next=@($rows|Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId }|Select-Object -ExpandProperty ProcessId);$ids+=$next}while($next.Count);$sum=($rows|Where-Object {$ids -contains $_.ProcessId}|Measure-Object WorkingSetSize -Sum).Sum;[Console]::Write($sum)`;
   const value=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,timeout:20000});samples.push(Number(value.stdout));
   if(!done) await new Promise(resolve=>setTimeout(resolve,1000));
  }})();
  try {
   await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
   const start=performance.now();
   await page.getByRole('button',{name:'导入书籍',exact:true}).click();
   await page.getByRole('button',{name:'确认导入',exact:true}).waitFor();
   await page.getByRole('button',{name:'确认导入',exact:true}).click({trial:true});
   const previewMs=performance.now()-start;
   const commit=performance.now();
   await page.getByRole('button',{name:'确认导入',exact:true}).click();
   await page.locator('.library-tools').getByText((index+1)+' 本书',{exact:true}).waitFor();
   const commitMs=performance.now()-commit;
   await page.getByRole('button',{name:'完成',exact:true}).click();
   const books=await page.evaluate(async()=>{const state=await window.ichlese.getState();return window.ichlese.listBooks(state.value.session);});
   assert.equal(books.value.length,index+1);
   results.push({source,bytes:(await stat(source)).size,previewMs,commitMs,sampledPeakWorkingSetBytes:Math.max(...samples),memorySamples:samples.length});
  } finally {done=true;await sampling;}
 }
 await writeFile(path.join(out,'results.json'),JSON.stringify({package:path.dirname(executablePath),largeFileCancellation:true,method:'Synthetic fixtures; elapsed UI choose-to-preview/confirmation; sampled aggregate working set of app process tree, not guaranteed peak',results},null,2));
 console.log(JSON.stringify({out,results}));
} finally {await app.close();}
