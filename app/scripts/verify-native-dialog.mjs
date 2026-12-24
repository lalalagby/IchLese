import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, readFile, writeFile, copyFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import assert from 'node:assert/strict';
const exec=promisify(execFile);
const out=path.resolve('artifacts','native-dialog-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const profile=await mkdtemp(path.join(out,'profile-'));
const files=[path.join(out,'中文 1.docx'),path.join(out,'中文 2.pdf')];
await copyFile('../prototype/v1e/corpus_data/structure_truth.docx',files[0]);
await copyFile('../prototype/v1d/corpus_data/clear_two_column.pdf',files[1]);
const packaged=JSON.parse(await readFile('artifacts/latest-package.json','utf8'));
const app=await electron.launch({executablePath:path.join(packaged.path,'IchLese.exe'),args:['--user-data-dir='+profile],timeout:60000});
const evidence=[];
try {
 await app.firstWindow();
 const pid=await app.evaluate(()=>process.pid);
 for(const action of ['cancel','select']) {
  const pending=app.evaluate(({dialog,BrowserWindow})=>dialog.showOpenDialog(BrowserWindow.getAllWindows()[0],{title:'原生多选回归',properties:['openFile','multiSelections'],filters:[{name:'DOCX / PDF',extensions:['docx','pdf']}]}));
  const native=await exec('powershell.exe',['-NoProfile','-NonInteractive','-File','scripts/native-dialog.ps1','-ApplicationProcessId',String(pid),'-Action',action],{windowsHide:true,timeout:20000,env:{...process.env,ICHLESE_TEST_FILES_JSON:JSON.stringify(files)}});
  const result=await pending;
  assert.deepEqual(result,action==='cancel'?{canceled:true,filePaths:[]}:{canceled:false,filePaths:files});
  evidence.push({action,result,native:JSON.parse(native.stdout)});
 }
 await writeFile(path.join(out,'results.json'),JSON.stringify({package:packaged.path,evidence},null,2));
 console.log(JSON.stringify({out,passed:evidence.length}));
} finally {await app.close();}
