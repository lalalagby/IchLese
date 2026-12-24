import {_electron as electron} from 'playwright';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const out=path.resolve('artifacts','s4-close-return-'+new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(out,{recursive:true});
const profile=await mkdtemp(path.join(out,'profile-')),library=await mkdtemp(path.join(out,'library-'));
const executablePath=process.env.ICHLESE_EXECUTABLE,app=await electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000});
try{
 const page=await app.firstWindow();page.setDefaultTimeout(30000);
 await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
 await page.getByRole('button',{name:'选择本地数据目录'}).click();await page.getByRole('button',{name:'创建资料库',exact:true}).click();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});globalThis.closeNotices=[];dialog.showMessageBox=async(_window,options)=>{globalThis.closeNotices.push(options.message);return {response:1,checkboxChecked:false};};},path.resolve('../prototype/v1e/corpus_data/structure_truth.docx'));
 await app.evaluate(({BrowserWindow})=>{const contents=BrowserWindow.getAllWindows()[0].webContents,send=contents.send.bind(contents);globalThis.closeIds=[];contents.send=(channel,...args)=>{if(channel==='reader:close-request')globalThis.closeIds.push(args[0]);return send(channel,...args);};});
 const pending=await page.evaluate(async()=>{const state=await window.ichlese.getState();if(!state.ok)throw Error(state.code);const files=await window.ichlese.chooseImportFiles(state.value.session);if(!files.ok)throw Error(files.code);return {session:state.value.session,files:files.value};});
 for(let attempt=1;attempt<=3;attempt++){
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
  await page.waitForFunction(async session=>(await window.ichlese.listNotes(session,{bookId:null,filter:'all',query:''},null)).ok,pending.session);
  await app.evaluate(async(_electron,count)=>{
   for(let i=0;i<100&&globalThis.closeNotices.length<count;i++)await new Promise(r=>setTimeout(r,20));
   if(globalThis.closeNotices.length!==count)throw Error('Close notice missing');
  },attempt);
  const result=await page.evaluate(session=>window.ichlese.listNotes(session,{bookId:null,filter:'all',query:''},null),pending.session);
  assert.equal(result.ok,true,JSON.stringify(result));
 }
 await page.getByRole('button',{name:'笔记',exact:true}).click();await page.getByText('还没有读书笔记。',{exact:true}).waitFor();
 await app.evaluate(({ipcMain})=>{const handlers=ipcMain._invokeHandlers,original=handlers.get('reader:close-complete');handlers.set('reader:close-complete',async(...args)=>{handlers.set('reader:close-complete',original);await new Promise(resolve=>{globalThis.releaseClose=resolve;});return original(...args);});});
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
 await app.evaluate(async()=>{for(let i=0;i<100&&!globalThis.releaseClose;i++)await new Promise(r=>setTimeout(r,20));if(!globalThis.releaseClose)throw Error('Close completion not intercepted');});
 const old=await app.evaluate(()=>globalThis.closeIds.slice(0,-1));
 assert.equal(new Set(old).size,3);
 for(const id of [...old].reverse().concat(old)){
  await app.evaluate(({BrowserWindow},id)=>BrowserWindow.getAllWindows()[0].webContents.send('reader:close-cancelled',id),id);
  const result=await page.evaluate(session=>window.ichlese.listNotes(session,{bookId:null,filter:'all',query:''},null),pending.session);
  assert.equal(result.code,'closing');
 }
 await app.evaluate(async({BrowserWindow})=>{const window=BrowserWindow.getAllWindows()[0];window.emit('unresponsive');window.emit('responsive');await new Promise(r=>setTimeout(r,50));globalThis.releaseClose();});
 const resumed=await page.evaluate(session=>window.ichlese.listNotes(session,{bookId:null,filter:'all',query:''},null),pending.session);assert.equal(resumed.ok,true,JSON.stringify(resumed));
 await page.evaluate(async({session,files})=>{for(const file of files)await window.ichlese.cancelImport(session,file.id);},pending);
 await writeFile(path.join(out,'results.json'),JSON.stringify({passed:true,evidence:['Return from pending-import close leaves ordinary paged reads and notes navigation usable','Stale cancellation cannot unlock newer close; return from unresponsive close resumes reads after delivered close request'],profile,library,executablePath},null,2));console.log(out);
}catch(error){await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(error.stack)},null,2));console.error(out);throw error;}finally{await app.evaluate(({app})=>app.exit()).catch(()=>{});}
