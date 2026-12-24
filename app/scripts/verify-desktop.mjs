import { _electron as electron } from 'playwright';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { spawn } from 'node:child_process';
import { runDesktopCheck } from './desktop-check.mjs';

await runDesktopCheck('desktop', async (out, work) => {
  const profile=await mkdtemp(path.join(work,'profile-')),library=await mkdtemp(path.join(work,'library-'));
  const executablePath=process.env.ICHLESE_EXECUTABLE;
  const launch=()=>electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000});
  const evidence=[],errors=[];
  let app;
  const capture=async name=>{
   const png=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64'));
   await writeFile(path.join(out,name+'.png'),Buffer.from(png,'base64'));
  };
  try{
   app=await launch();let page=await app.firstWindow();page.setDefaultTimeout(30000);
   page.on('pageerror',e=>errors.push(e.message));
   await page.getByRole('button',{name:'选择本地数据目录',exact:true}).waitFor();
   await app.evaluate(({dialog})=>{dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});});
   await page.getByRole('button',{name:'选择本地数据目录'}).click();
   assert.equal(await page.getByRole('button',{name:'创建资料库',exact:true}).isDisabled(),true);
   await capture('first-run');evidence.push('first launch and dialog cancellation');
   await app.evaluate(({dialog},dir)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[dir]});},library);
   await page.getByRole('button',{name:'选择本地数据目录'}).click();
   await page.getByRole('button',{name:'创建资料库',exact:true}).click();
   await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
   await capture('empty-library');
   const state=await page.evaluate(()=>window.ichlese.getState());assert.equal(state.ok,true);
   const id=state.value.libraryId;evidence.push('SQLite creation and real empty library');
   const boundary=await page.evaluate(async()=>({node:typeof window.require,process:typeof window.process,invalid:await window.ichlese.activate('untrusted-path','open'),methods:Object.keys(window.ichlese)}));
   assert.equal(boundary.node,'undefined');assert.equal(boundary.process,'undefined');assert.equal(boundary.invalid.ok,false);assert.equal(boundary.methods.includes('query'),false);
   evidence.push('sandbox and opaque selection');
   const saved=await page.evaluate(async()=>{const r=await window.ichlese.getState(),s=r.value;s.snapshot.readerPanels.outlineWidth=318;return window.ichlese.saveWorkspace(s.session,s.revision,s.snapshot);});
   assert.equal(saved.ok,true);assert.equal(saved.value.revision,1);
   const stale=await page.evaluate(s=>window.ichlese.saveWorkspace(s.session,0,s.snapshot),saved.value);assert.equal(stale.code,'stale-revision');
   evidence.push('committed workspace and revision conflict');
   const lock=new Database(path.join(library,'library.sqlite'));lock.exec('BEGIN IMMEDIATE');
   const failed=await page.evaluate(s=>window.ichlese.saveWorkspace(s.session,s.revision,s.snapshot),saved.value);assert.equal(failed.code,'busy');
   await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});});
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
   assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
   lock.exec('ROLLBACK');lock.close();
   await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0,checkboxChecked:false});});
   const exited=app.waitForEvent('close');await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await exited;app=undefined;
   evidence.push('actual SQLite lock and protected close with retry');
   app=await launch();page=await app.firstWindow();
   await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor({timeout:60000});await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
   const reopened=await page.evaluate(()=>window.ichlese.getState());assert.equal(reopened.value.libraryId,id);assert.equal(reopened.value.snapshot.readerPanels.outlineWidth,318);assert.equal(reopened.value.revision,2);
   evidence.push('restart restores identity and layout');
   await app.evaluate(({app})=>{globalThis.secondInvocation=false;app.once('second-instance',()=>{globalThis.secondInvocation=true;});});
   const second=spawn(await app.evaluate(()=>process.execPath),[...executablePath?[]:['.'],'--user-data-dir='+profile],{windowsHide:true,stdio:'ignore'});
   await new Promise((resolve,reject)=>{second.on('error',reject);second.on('exit',code=>code===0?resolve():reject(new Error('second exit '+code)));});
   await app.evaluate(()=>new Promise((resolve,reject)=>{const deadline=Date.now()+5000;const check=()=>{if(globalThis.secondInvocation)return resolve();if(Date.now()>deadline)return reject(new Error('second-instance event missing'));setTimeout(check,50);};check();}));
   assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
   evidence.push('real second process exits and signals first instance');
   for(const width of [1280,1024,800,640]){await app.evaluate(({BrowserWindow},w)=>BrowserWindow.getAllWindows()[0].setSize(w,720),width);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}
   await page.getByRole('button',{name:'资料库位置',exact:true}).focus();assert.equal(await page.getByRole('button',{name:'资料库位置',exact:true}).evaluate(el=>el===document.activeElement),true);evidence.push('four window widths and keyboard focus');
   assert.deepEqual(errors,[]);await app.close();app=undefined;
   const pointerFile=path.join(profile,'active-library.json'),pointer=JSON.parse(await readFile(pointerFile,'utf8'));pointer.directory=path.join(out,'missing');await writeFile(pointerFile,JSON.stringify(pointer));
   app=await launch();page=await app.firstWindow();await page.getByRole('heading',{name:'暂时无法打开资料库'}).waitFor({timeout:60000});await capture('repair');evidence.push('missing library shows repair');
   await writeFile(path.join(out,'results.json'),JSON.stringify({evidence,errors,profile,library},null,2));console.log(JSON.stringify({passed:evidence.length,out,evidence},null,2));
  }finally{if(app)await app.close();}
});
