import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const out=path.resolve('artifacts','review-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const profile=await mkdtemp(path.join(out,'profile-')), valid=await mkdtemp(path.join(out,'valid-')), invalid=await mkdtemp(path.join(out,'invalid-'));
await writeFile(path.join(invalid,'keep.txt'),'untouched');
const executablePath=process.env.ICHLESE_EXECUTABLE;
const app=await electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000});
const evidence=[];
try{
 const page=await app.firstWindow();page.setDefaultTimeout(30000);
 await page.getByRole('heading',{name:'打开或创建资料库'}).waitFor();
 const choose=async directory=>{
  await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},directory);
  await page.locator('.directory-picker').click();
 };
 await choose(valid);
 await page.getByText(valid,{exact:true}).waitFor();
 for(let attempt=0;attempt<3;attempt++){
  await choose(invalid);
  await page.getByRole('alert').waitFor();
  assert.equal(await page.locator('.directory-picker strong').innerText(),valid);
 }
 await page.getByRole('button',{name:'创建资料库',exact:true}).click();
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor({timeout:45000});await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
 const state=await page.evaluate(()=>window.ichlese.getState());
 assert.equal(state.ok,true);assert.equal(state.value.directory,valid);
 evidence.push('invalid second choice preserves usable prior selection');
 const search=async query=>{
  const reply=await page.evaluate(async query=>{
   const current=await window.ichlese.getState();
   if(!current.ok)throw Error(current.code);
   return window.ichlese.searchLibrary(current.value.session,query,null);
  },query);
  assert.equal(reply.ok,true);
  assert.deepEqual(reply.value.items,[]);
 };
 for(const length of [3,7]){
  for(let i=0;i<length;i++)await search('before-'+i);
  await page.reload();
  await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();
  await search('first-after-reload');
 }
 evidence.push('first search after each real document reload succeeds despite older higher sequence numbers');
 await page.evaluate(() => {
  const frame = document.createElement('iframe');
  frame.id = 'untrusted-frame';
  frame.sandbox = 'allow-scripts';
  frame.srcdoc = '<html><body>frame boundary</body></html>';
  document.body.append(frame);
 });
 const frame = page.frameLocator('#untrusted-frame');
 await frame.locator('body').getByText('frame boundary').waitFor();
 const capabilities = await frame.locator('body').evaluate(() => {
  let parentBlocked = false;
  try { void parent.ichlese; } catch { parentBlocked = true; }
  return {bridge:typeof window.ichlese, require:typeof require, process:typeof process, parentBlocked};
 });
 assert.deepEqual(capabilities, {bridge:'undefined', require:'undefined', process:'undefined', parentBlocked:true});
 await page.locator('#untrusted-frame').evaluate(element => element.remove());
 evidence.push('sandboxed child frame has no bridge or Node and cannot access parent bridge');
 await app.evaluate(async () => {
  const { Worker } = process.getBuiltinModule('node:worker_threads');
  const original = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function () {
   Worker.prototype.postMessage=original;
   void this.terminate();
  };
 });
 const pending=await page.evaluate(session=>window.ichlese.getWorkspace(session),state.value.session);
 assert.equal(pending.code,'worker-failed');
 const scoped=await page.evaluate(async session=>[
  await window.ichlese.listBooks(session),await window.ichlese.getReaderSettings(session)
 ],state.value.session);
 for(const reply of scoped)assert.equal(reply.code,'stale-session');
 await page.getByRole('heading', {name:'暂时无法打开资料库'}).waitFor({timeout:3000});
 await page.getByText('资料库进程已停止，请重新启动应用。', {exact:true}).waitFor();
 evidence.push('terminated worker replaces ready UI with repair state');
 await writeFile(path.join(out,'results.json'),JSON.stringify({evidence},null,2));
 console.log(JSON.stringify({out,evidence},null,2));
}catch(e){await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(e),evidence},null,2));throw e;}
finally{await app.evaluate(({app})=>app.exit());}
