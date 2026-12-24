import {_electron as electron} from 'playwright';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import Database from 'better-sqlite3';
import path from 'node:path';
import assert from 'node:assert/strict';
import { runDesktopCheck } from './desktop-check.mjs';

await runDesktopCheck('reader-failures', async (out, work) => {
  const profile=await mkdtemp(path.join(work,'profile-')),library=await mkdtemp(path.join(work,'library-')),source=path.join(work,'保存故障.docx');
  execFileSync(path.resolve('../il_env/Scripts/python.exe'),['-c',`from docx import Document
import sys
d=Document()
for i in range(100):d.add_paragraph('保存故障验收第'+str(i)+'段。'*50)
d.save(sys.argv[1])`,source]);
  const executablePath=process.env.ICHLESE_EXECUTABLE,app=await electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000}),evidence=[];
  let lock;
  try {
   const page=await app.firstWindow();page.setDefaultTimeout(15000);
   await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
   await page.getByRole('button',{name:'选择本地数据目录'}).click();await page.getByRole('button',{name:'创建资料库',exact:true}).click();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
   await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
   await page.getByRole('button',{name:'导入书籍',exact:true}).click();await page.getByRole('button',{name:'确认导入',exact:true}).click();await page.getByRole('button',{name:'完成',exact:true}).click();await page.getByRole('button',{name:/保存故障.*开始阅读/}).click();await page.locator('.reader-content').waitFor();
   await page.getByRole('tab',{name:'书签',exact:true}).click();await page.getByRole('button',{name:'添加书签',exact:true}).click();await page.getByLabel('书签标题（可选）').fill('关闭时不能丢失');
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await page.getByText('请先保存或取消书签编辑。',{exact:false}).waitFor();assert.equal(await page.getByLabel('书签标题（可选）').inputValue(),'关闭时不能丢失');await page.getByRole('button',{name:'取消编辑',exact:true}).click();
   evidence.push('native close cancels for unfinished bookmark input and preserves draft');
   lock=new Database(path.join(library,'library.sqlite'));lock.exec('BEGIN IMMEDIATE');
   await page.locator('.reader-viewport').evaluate(el=>{el.scrollTop=1500;});await page.getByRole('alert').filter({hasText:'资料库正忙'}).waitFor();
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await page.waitForFunction(()=>!document.querySelector('main').inert);assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
   lock.exec('ROLLBACK');lock.close();lock=undefined;await page.getByRole('button',{name:'重试保存',exact:true}).click();await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
   const saved=await page.evaluate(async()=>{const s=await window.ichlese.getState();return (await window.ichlese.getReader(s.value.session,s.value.snapshot.activeTab.objectId)).value;});assert.ok(saved.position);
   evidence.push('real SQLite lock keeps pending scroll, close stays open, release/retry persists');
   const external=await page.evaluate(async()=>{const s=await window.ichlese.getState(),r=await window.ichlese.getReader(s.value.session,s.value.snapshot.activeTab.objectId);return window.ichlese.saveReader(s.value.session,r.value.bookId,r.value.workspace.revision,{settings:{...r.value.settings,theme:'eye'}});});assert.equal(external.ok,true);
   await page.getByRole('button',{name:'阅读设置',exact:true}).click();await page.getByRole('slider',{name:'字号',exact:true}).focus();await page.keyboard.press('End');await page.getByRole('alert').filter({hasText:'保存状态已变化'}).waitFor();assert.equal(await page.getByRole('slider',{name:'字号',exact:true}).inputValue(),'22');
   await page.getByRole('button',{name:'重试保存',exact:true}).click();await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();evidence.push('stale revision rereads and preserves visible intent until explicit retry');
   await app.evaluate(()=>{
     const {Worker}=process.getBuiltinModule('node:worker_threads'),original=Worker.prototype.postMessage;
     Worker.prototype.postMessage=function(message,...rest){if(message.command==='save'){Worker.prototype.postMessage=original;globalThis.releaseNavigation=()=>original.call(this,message,...rest);return;}return original.call(this,message,...rest);};
   });
   await page.getByRole('button',{name:'书库',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.reader-view').inert);
   await page.getByRole('button',{name:'设置资料库位置',exact:true}).click();
   assert.equal(await page.getByRole('heading',{name:'管理你的资料库位置',exact:true}).count(),0);
   assert.equal(await page.locator('.reader-view').isVisible(),true);
   assert.equal(await page.getByRole('slider',{name:'字号',exact:true}).inputValue(),'22');
   await app.evaluate(()=>globalThis.releaseNavigation());await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('1 本书',{exact:true}).waitFor();
   evidence.push('navigation freezes reader and prevents rail settings from unmounting it until the workspace transaction completes');
   await app.evaluate(({dialog,BrowserWindow})=>{
     const window=BrowserWindow.getAllWindows()[0],send=window.webContents.send.bind(window.webContents);globalThis.closeIds=[];
     globalThis.restoreCloseSend=()=>{window.webContents.send=send;};
     window.webContents.send=(channel,...args)=>{if(channel==='reader:close-request'){globalThis.closeIds.push(args[0]);return;}send(channel,...args);};
     dialog.showMessageBox=()=>new Promise(resolve=>{globalThis.returnFromCloseNotice=()=>resolve({response:0,checkboxChecked:false});});
     window.close();window.emit('unresponsive');window.emit('responsive');
   });
   const oldId=(await app.evaluate(()=>globalThis.closeIds))[0];
   const late=await page.evaluate(id=>window.ichlese.completeClose(id,'saved'),oldId);assert.equal(late.ok,false);
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());assert.equal((await app.evaluate(()=>globalThis.closeIds)).length,1);
   await app.evaluate(()=>globalThis.returnFromCloseNotice());await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
   const newId=(await app.evaluate(()=>globalThis.closeIds))[1];assert.ok(newId&&newId!==oldId);await page.evaluate(id=>window.ichlese.completeClose(id,'cancel'),newId);await app.evaluate(()=>globalThis.restoreCloseSend());
   evidence.push('unresponsive/responsive event race invalidates late saved replies while Return dialog remains open');
   await app.evaluate(({dialog,BrowserWindow})=>{globalThis.closeWarnings=[];dialog.showMessageBox=async(_window,options)=>{globalThis.closeWarnings.push(options.message);return {response:0,checkboxChecked:false};};BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer();});
   await new Promise(resolve=>setTimeout(resolve,200));
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
   assert.match((await app.evaluate(()=>globalThis.closeWarnings))[0],/未响应/);assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
   assert.equal((await app.evaluate(()=>globalThis.closeWarnings)).length,2);evidence.push('actual renderer crash cancels native close and allows another return request');
   await writeFile(path.join(out,'results.json'),JSON.stringify({evidence},null,2));console.log(JSON.stringify({out,evidence}));
  }catch(e){await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(e),evidence},null,2));throw e;}finally{if(lock){lock.exec('ROLLBACK');lock.close();}await app.evaluate(({app})=>app.exit());}
});
