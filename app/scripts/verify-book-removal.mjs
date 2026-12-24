import {_electron as electron} from 'playwright';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {LibraryStore} from '../dist-main/main/library/store.js';
import {randomUUID,createHash} from 'node:crypto';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';

const out=await mkdtemp(path.resolve('artifacts/next03-desktop-'));
const profile=path.join(out,'profile'),library=path.join(out,'library'),source=path.join(out,'导入样本.docx');
await mkdir(library);
await copyFile(path.resolve('../prototype/v1e/corpus_data/structure_truth.docx'),source);
const hash=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
const original=await hash(source),evidence=[];
let app,page,lock;
async function launch(){
  const executablePath=process.env.ICHLESE_EXECUTABLE;
  app=await electron.launch({executablePath,args:[...(executablePath?[]:['.']),'--user-data-dir='+profile],timeout:60000});
  page=await app.firstWindow();page.setDefaultTimeout(12000);
}
const button=name=>page.getByRole('button',{name,exact:true});
async function choose(file){await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);}
async function remove(){
  await button('导入样本，更多').click();await button('移除图书').click();
  await page.getByRole('heading',{name:'书库为空'}).waitFor();
}
async function cleanup(){await button('设置资料库位置').click();await button('管理与清理').click();}
try{
  await launch();await choose(library);await button('选择本地数据目录').click();await button('创建资料库').click();
  await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
  await choose(source);await button('导入书籍').click();await button('确认导入').click();await button('完成').click();
  const getBooks=()=>page.evaluate(async()=>{const s=await window.ichlese.getState();return (await window.ichlese.listBooks(s.value.session)).value;});
  const [book]=await getBooks(),managed=path.join(library,'resources',book.original_path);
  await remove();await app.close();await launch();await page.getByRole('heading',{name:'书库为空'}).waitFor();
  await choose(source);await button('导入书籍').click();await button('恢复图书').click();await button('完成').click();
  assert.deepEqual((await getBooks()).map(b=>b.book_id),[book.book_id]);evidence.push('removed state survived restart; reimport restored original ID');
  await app.close();
  const seed=LibraryStore.open(library),content=seed.getBook(book.book_id).content;
  const start={contentId:content.identity.content_id,unitId:content.identity.units.find(u=>u.kind==='paragraph'&&u.text.length>2).id,offset:0};
  const noteId=randomUUID(),pageId=randomUUID();
  seed.createNote(seed.read().revision,book.book_id,noteId,randomUUID(),{start,end:{...start,offset:2}},{kind:'thought',thoughtId:randomUUID(),text:'回跳验收'});
  seed.createPage(seed.read().revision,pageId,{kind:'from-note',noteId});
  seed.savePage(seed.read().revision,pageId,0,randomUUID(),{title:'关联验收页',document:{format:1,blocks:[]},imageTokens:[]});
  const snapshot=seed.read();
  seed.save(seed.libraryId,snapshot.revision,{...snapshot.snapshot,tabs:[{kind:'library'},{kind:'page',objectId:pageId}],activeTab:{kind:'library'}});seed.close();
  await launch();await remove();await cleanup();await button('永久清理').click();
  const impact=page.getByRole('dialog',{name:'管理与清理'});
  assert.equal(await impact.getByRole('button',{name:'确认永久清理'}).isDisabled(),true);
  await impact.getByText('关联验收页',{exact:true}).waitFor();
  await button('关闭').click();await button('返回工作区').click();
  await page.locator('.workspace-tabs').getByRole('button',{name:'关联验收页',exact:true}).click();
  await button('来源（1）').click();await page.locator('.source-card').click();
  await button('取消').click();assert.deepEqual(await getBooks(),[]);
  await page.locator('.source-card').click();await button('恢复并返回原文').click();
  await page.locator('.reader-content').waitFor();await page.locator('[data-note-id="'+noteId+'"]').first().waitFor();
  await page.locator('[data-note-id="'+noteId+'"]').first().hover();
  await button('解除与关联验收页的关联').click();
  await page.waitForFunction(()=>!document.querySelector('button[aria-label="解除与关联验收页的关联"]'));
  evidence.push('linked page blocked purge; cancellation retained removal; restoring from the page opened the original note; user explicitly unlinked it');
  await page.locator('.workspace-tabs').getByRole('button',{name:'书库',exact:true}).click();
  await remove();await cleanup();await button('恢复图书').click();await page.getByText('没有已移除的图书',{exact:true}).waitFor();
  await button('关闭').click();await button('返回工作区').click();await remove();await cleanup();
  await button('永久清理').click();await button('取消').click();assert.equal(await hash(managed),original);
  await button('永久清理').click();await page.screenshot({path:path.join(out,'confirm.png')});
  lock=spawn('powershell.exe',['-NoProfile','-Command',"$f=[IO.File]::Open($env:ICHLESE_TEST_LOCK,'Open','Read','Read');try{[Console]::WriteLine('locked');[Console]::ReadLine()|Out-Null}finally{$f.Dispose()}"],{env:{...process.env,ICHLESE_TEST_LOCK:managed},windowsHide:true,stdio:['pipe','pipe','inherit']});
  assert.match(String((await once(lock.stdout,'data'))[0]),/locked/);
  await button('确认永久清理').click();await button('重试文件清理').waitFor();assert.equal(await hash(managed),original);
  await button('重试文件清理').click();await button('重试文件清理').waitFor();
  await button('关闭').click();
  const blockedZip=path.join(out,'blocked.zip');
  await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath});},blockedZip);
  await button('创建备份').click();await button('确认创建备份').click();
  await page.getByText('请先在管理与清理中完成待删文件的清理。',{exact:true}).waitFor();
  await assert.rejects(readFile(blockedZip),{code:'ENOENT'});evidence.push('backup refused while the managed file remained locked; no ZIP was published');
  await button('关闭').click();await button('返回工作区').click();await app.close();
  const exited=once(lock,'exit');lock.stdin.end('release\n');await exited;lock=undefined;
  await launch();await page.getByRole('heading',{name:'书库为空'}).waitFor();await cleanup();
  await page.getByText('没有已移除的图书',{exact:true}).waitFor();
  assert.equal(await button('重试文件清理').count(),0);
  await assert.rejects(readFile(managed),{code:'ENOENT'});assert.equal(await hash(source),original);
  evidence.push('settings restore and cancel preserved the file; Windows deny-delete lock retained pending work; restart removed the managed copy and preserved the external original');
  await writeFile(path.join(out,'results.json'),JSON.stringify({evidence,sourceHash:original},null,2));console.log(out);
}catch(error){
  await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(error),evidence,visible:await page?.locator('body').innerText().catch(()=>'')},null,2));
  console.error(out);throw error;
}finally{lock?.stdin.end();if(app)await app.close();}
