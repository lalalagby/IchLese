import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import assert from 'node:assert/strict';
const exec=promisify(execFile);
const out=path.resolve('artifacts','windows-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const profile=await mkdtemp(path.join(out,'profile-'));
const library=await mkdtemp(path.join(out,'资料库-'));
const executablePath=process.env.ICHLESE_EXECUTABLE??path.join(JSON.parse(await readFile('artifacts/latest-package.json','utf8')).path,'IchLese.exe');
const systemRoot=process.env.SystemRoot;assert.ok(systemRoot);
const runtimeEnv={...Object.fromEntries(Object.entries(process.env).filter(([key])=>key.toLowerCase()!=='path')),Path:[path.join(systemRoot,'System32'),systemRoot,path.join(systemRoot,'System32','WindowsPowerShell','v1.0')].join(';')};
const launch=()=>electron.launch({env:runtimeEnv,chromiumSandbox:true,executablePath,args:['--user-data-dir='+profile],timeout:60000});
let app,pid;
const evidence=[],network=[],nativeEvents=[];
const native=async(action,dir,files)=>{
 const result=await exec('powershell.exe',['-NoProfile','-NonInteractive','-File','scripts/native-dialog.ps1','-ApplicationProcessId',String(pid),'-Action',action,...dir?['-Directory',dir]:[]],{windowsHide:true,timeout:20000,encoding:'utf8',env:{...process.env,ICHLESE_TEST_FILES_JSON:JSON.stringify(files??[])}});
 nativeEvents.push(JSON.parse(result.stdout.trim()));
};
const observe=async(stage)=>{
 const ids=await app.evaluate(({app})=>app.getAppMetrics().map(p=>p.pid));
 const script="$ErrorActionPreference='Stop';$ids=$env:ICHLESE_PIDS|ConvertFrom-Json;$rows=@(Get-NetTCPConnection | Where-Object { $ids -contains $_.OwningProcess -and $_.State -in @('Established','SynSent') } | Select-Object OwningProcess,LocalAddress,LocalPort,RemoteAddress,RemotePort,State);ConvertTo-Json -InputObject $rows -Compress";
 const result=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:20000,env:{...process.env,ICHLESE_PIDS:JSON.stringify(ids)}});
 const connections=JSON.parse(result.stdout.trim());network.push({stage,ids,connections});
 assert.deepEqual(connections.filter(c=>!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(c.RemoteAddress)),[]);
};
try {
 for(const tool of ['node.exe','python.exe']){await assert.rejects(exec(path.join(systemRoot,'System32','where.exe'),[tool],{env:runtimeEnv,windowsHide:true}),e=>e.code===1);}
 evidence.push('packaged runtime PATH contains no Node or Python executable');
 app=await launch();let page=await app.firstWindow();page.setDefaultTimeout(30000);
 await page.getByRole('heading',{name:'打开或创建资料库',exact:true}).waitFor();
 pid=await app.evaluate(()=>process.pid);
 const environment=await app.evaluate(({screen})=>({platform:process.platform,versions:process.versions,displays:screen.getAllDisplays().map(d=>({scaleFactor:d.scaleFactor,bounds:d.bounds}))}));
 await observe('first-launch');
 let click=page.getByRole('button',{name:'选择本地数据目录'}).click();
 await native('cancel');await click;
 assert.equal(await page.getByRole('button',{name:'创建资料库',exact:true}).isDisabled(),true);
 assert.deepEqual(await readdir(library),[]);
 evidence.push('real native directory dialog cancellation');
 click=page.getByRole('button',{name:'选择本地数据目录'}).click();
 await native('select',library);await click;
 await page.getByRole('button',{name:'创建资料库',exact:true}).click();
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
 const first=await page.evaluate(()=>window.ichlese.getState());assert.equal(first.ok,true);
 assert.equal(first.value.directory,library);
 evidence.push('real native folder selection with Chinese path and creation');
 await observe('created');
 click=page.getByRole('button',{name:'导入书籍',exact:true}).click();
 await native('cancel');await click;
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
 evidence.push('real native import chooser cancellation');
 click=page.getByRole('button',{name:'导入书籍',exact:true}).click();
 await native('select',undefined,[path.resolve('../prototype/v1e/corpus_data/structure_truth.docx'),path.resolve('../prototype/v1d/corpus_data/clear_two_column.pdf')]);await click;
 for(let i=0;i<2;i++) {
  await page.getByRole('button',{name:'确认导入',exact:true}).waitFor({timeout:60000});
  await page.getByRole('button',{name:'确认导入',exact:true}).click();
 }
 await page.getByRole('button',{name:'完成',exact:true}).click();
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('2 本书',{exact:true}).waitFor();
 evidence.push('native multi-file DOCX/PDF selection and bundled conversion with restricted PATH');
 await observe('imported');
 const displays=await app.evaluate(({screen})=>screen.getAllDisplays().map(d=>({id:d.id,scaleFactor:d.scaleFactor,workArea:d.workArea})));
 const originalBounds=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds());
 const displayChecks=[];
 try {
  for(const d of displays){
   await app.evaluate(({BrowserWindow},area)=>BrowserWindow.getAllWindows()[0].setBounds({x:area.x,y:area.y,width:Math.min(1000,area.width),height:Math.min(720,area.height)}),d.workArea);
   await page.waitForFunction(expected=>Math.abs(devicePixelRatio-expected)<0.02,d.scaleFactor);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.getByRole('button',{name:'设置资料库位置',exact:true}).focus();
   assert.equal(await page.getByRole('button',{name:'设置资料库位置',exact:true}).evaluate(el=>el===document.activeElement),true);
   displayChecks.push({id:d.id,expected:d.scaleFactor,actual:await page.evaluate(()=>devicePixelRatio)});
  }
 }finally{await app.evaluate(({BrowserWindow},bounds)=>BrowserWindow.getAllWindows()[0].setBounds(bounds),originalBounds);}
 evidence.push('real monitor DPI transition and keyboard focus at existing system settings');
 const hostile=await app.evaluate(async({BrowserWindow,app})=>{
  const preload=app.getAppPath()+'/dist-main/main/preload.cjs';
  const other=new BrowserWindow({show:false,webPreferences:{preload,sandbox:true,contextIsolation:true,nodeIntegration:false}});
  try {await other.loadURL('ichlese://bundle/index.html');return await other.webContents.executeJavaScript('window.ichlese.getState()');}
  finally {other.destroy();}
 });
 assert.deepEqual(hostile,{ok:false,code:'invalid-sender'});
 evidence.push('real foreign webContents IPC denied');
 const outbound=await app.evaluate(async({net})=>{
  try {await net.fetch('https://example.invalid/');return 'unexpected-success';}
  catch(e){return e.message;}
 });
 assert.match(outbound,/ERR_BLOCKED_BY_CLIENT/);
 evidence.push('Electron session denies external request before connection');
 const changed=await page.evaluate(async()=>{
  const {value:s}=await window.ichlese.getState();s.snapshot.readerPanels.outlineWidth=301;
  return window.ichlese.saveWorkspace(s.session,s.revision,s.snapshot);
 });assert.equal(changed.ok,true);
 await app.close();app=undefined;
 app=await launch();page=await app.firstWindow();
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor({timeout:60000});await page.locator('.library-tools').getByText('2 本书',{exact:true}).waitFor();
 pid=await app.evaluate(()=>process.pid);
 const reopened=await page.evaluate(()=>window.ichlese.getState());
 assert.equal(reopened.value.libraryId,first.value.libraryId);assert.equal(reopened.value.snapshot.readerPanels.outlineWidth,301);
 await observe('reopened');
 evidence.push('restart after native selection and durable save');
 evidence.push('four OS TCP snapshots have no external connections');
 await writeFile(path.join(out,'results.json'),JSON.stringify({evidence,nativeEvents,network,environment,displayChecks,runtimePath:runtimeEnv.Path,limitations:['TCP snapshots are not continuous network capture','No system-wide disconnection or DPI changes','Not a clean Windows environment']},null,2));
 console.log(JSON.stringify({out,passed:evidence.length,evidence},null,2));
} catch(e) {
 if(app){const failedPage=await app.firstWindow();await writeFile(path.join(out,'page.txt'),await failedPage.locator('body').innerText());await failedPage.screenshot({path:path.join(out,'failure.png')});}
 try {await native('cancel');} catch {}
 await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(e),evidence,nativeEvents,network},null,2));
 throw e;
} finally {if(app)await app.close();}
