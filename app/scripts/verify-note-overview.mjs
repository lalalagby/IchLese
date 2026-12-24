import {_electron as electron} from 'playwright';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { runDesktopCheck } from './desktop-check.mjs';

await runDesktopCheck('s4-t3', async (out, work) => {
  const profile=await mkdtemp(path.join(work,'profile-')),library=await mkdtemp(path.join(work,'library-'));
  const files=['第一本','第二本'].map(name=>path.join(out,name+'.docx'));
  execFileSync(path.resolve('../il_env/Scripts/python.exe'),['-c',`from docx import Document
import sys
for file in sys.argv[1:]:
 d=Document()
 d.add_heading('共同章节',1)
 for i in range(1000): d.add_paragraph(f'第{i}段：甲😀乙丙丁。相同正文用于定位。')
 d.save(file)`,...files]);
  // Different metadata keeps identical body content in two independent imported books.
  execFileSync(path.resolve('../il_env/Scripts/python.exe'),['-c',`from docx import Document
import sys
d=Document(sys.argv[1]);d.core_properties.title='第二本';d.save(sys.argv[1])`,files[1]]);
  let app,page;const errors=[],evidence=[],samples=[],viewports=[];
  function record(message){evidence.push(message);console.log(message);}
  async function launch(){app=await electron.launch({...process.env.ICHLESE_EXECUTABLE?{executablePath:process.env.ICHLESE_EXECUTABLE}:{},args:[...process.env.ICHLESE_EXECUTABLE?[]:['.'],'--user-data-dir='+profile],timeout:60000});page=await app.firstWindow();page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1291,762));}
  async function seed(scale=false){execFileSync('docker',['run','--rm','--network','none','--mount',`type=bind,source=${library},target=/fixture`,'--mount',`type=bind,source=${path.resolve('scripts/seed-note-overview.mjs')},target=/workspace/app/seed-note-overview.mjs,readonly`,'ichlese-verify','node','seed-note-overview.mjs',...scale?['--scale']:[]],{timeout:60000});}
  const state=()=>page.evaluate(async()=>{const r=await window.ichlese.getState();if(!r.ok)throw Error(r.code);return r.value;});
  const overview=async()=>{await page.getByRole('button',{name:'笔记',exact:true}).click();await page.getByRole('heading',{name:'笔记总览',exact:true}).waitFor();await page.locator('.notes-list article').first().waitFor();};
  const search=()=>page.getByPlaceholder('搜索本书笔记');
  async function openNote(note){await page.locator(`.notes-list article[data-note-id="${note.id}"]`).getByRole('button',{name:'查看原文',exact:true}).click();await page.locator(`.knowledge-note-card[data-note-id="${note.id}"]`).waitFor({state:"attached"});const s=await state();assert.equal(s.snapshot.activeTab.objectId,note.bookId);const r=await page.evaluate(async({session,bookId})=>window.ichlese.getReader(session,bookId),{session:s.session,bookId:note.bookId});assert.deepEqual(r.value.position,note.position);assert.equal(s.snapshot.tabs.filter(t=>t.kind==='book'&&t.objectId===note.bookId).length,1);}
  try{
   await launch();await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
   await page.getByRole('button',{name:'选择本地数据目录'}).click();await page.getByRole('button',{name:'创建资料库',exact:true}).click();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();
   for(const file of files){await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);await page.getByRole('button',{name:'导入书籍',exact:true}).click();await page.getByRole('button',{name:'确认导入',exact:true}).click();await page.getByRole('button',{name:'完成',exact:true}).click();}
   await app.close();await seed();const notes=JSON.parse(await readFile(path.join(library,'seed.json'),'utf8'));await launch();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();
   await overview();assert.equal(await page.locator('.notes-list article').count(),3);await page.getByRole('button',{name:/只看标注/}).click();await page.waitForFunction(()=>document.querySelectorAll('.notes-list article').length===2);assert.equal(await page.locator('.notes-list article').count(),2);await page.getByRole('button',{name:/全部笔记/}).click();
   await page.screenshot({path:path.join(out,'overview.png'),scale:'css',fullPage:true});record('all-book projections, two filters and real titles');
   const a=notes.find(n=>n.title==='第一本'),b=notes.find(n=>n.title==='第二本');
   await openNote(a);await overview();await openNote(b);await overview();await openNote(a);record('identical source in two books resolves correct stable position; tabs reused');
   await page.getByRole('tab',{name:'总览',exact:true}).click();
   for(const [q,count] of [['甲😀',2],['主想法 ABC',1],['回复命中0',1],['abc',0],['.',1],['不存在',0],['　 ',2]]){await search().fill(q);await page.waitForFunction(n=>document.querySelectorAll('.knowledge-note-entry:not([hidden]) .knowledge-note-card').length===n,count);}
   record('saved quote/main/replies literal case-sensitive search; duplicate hits coalesce; blank/all and no match');
   await search().fill('回复命中0');const card=()=>page.locator('.knowledge-note-entry:not([hidden]) .knowledge-note-card').first();await card().getByRole('textbox',{name:'回复笔记'}).fill('尚未保存');await page.getByRole('button',{name:'笔记',exact:true}).click();assert.equal(await page.getByRole('heading',{name:'笔记总览',exact:true}).count(),0);await card().getByRole('textbox',{name:'回复笔记'}).fill('');
   await card().getByRole('button',{name:'查看原文',exact:true}).focus();await card().getByRole('button',{name:'查看原文',exact:true}).click();await page.getByRole('tab',{name:'总览',exact:true}).click();assert.equal(await search().inputValue(),'回复命中0');
   await card().getByRole('textbox',{name:'回复笔记'}).fill('新增保存词');await card().getByRole('button',{name:'发送想法回复'}).click();await card().getByText('新增保存词',{exact:true}).waitFor();await page.getByRole('tab',{name:'总览',exact:true}).click();await search().fill('新增保存词');await card().waitFor();assert.equal(await card().count(),1);record('draft blocks overview navigation; confirmed reply enters search; current/overview retains query');
   for(const width of [1027,647,360,1291]){await overview();await app.evaluate(({BrowserWindow},w)=>BrowserWindow.getAllWindows()[0].setContentSize(w,762),width);await page.screenshot({path:path.join(out,'overview-'+width+'.png'),scale:'css',fullPage:true});const v=await page.evaluate(()=>({width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth||document.documentElement.scrollHeight>innerHeight}));assert.equal(v.overflow,false);viewports.push({requested:width,...v});if(width<=647){await openNote(a);await page.getByRole('button',{name:'切换知识台'}).click();await page.getByRole('dialog',{name:'知识台'}).waitFor();await card().getByRole('button',{name:'查看原文',exact:true}).focus();await card().getByRole('button',{name:'查看原文',exact:true}).click();await page.getByRole('dialog',{name:'知识台'}).waitFor({state:'hidden'});}}
   record('responsive overview without document overflow; narrow source jump closes drawer');
   // Transport delays and invalid envelopes must not replace a newer view.
   await page.getByRole('button',{name:'前往书库',exact:true}).click();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();
   for(const invalid of ['revision','session']){
    await app.evaluate(({ipcMain},invalid)=>{const handlers=ipcMain._invokeHandlers,original=handlers.get('notes:list');handlers.set('notes:list',async(...args)=>{handlers.set('notes:list',original);const r=structuredClone(await original(...args));if(r.ok)r.value.workspace[invalid]=invalid==='revision'?-1:'old-session';return r;});},invalid);
    await page.getByRole('button',{name:'笔记',exact:true}).click();await page.getByText('读取未完成，请重试。',{exact:false}).waitFor();assert.equal(await page.locator('.notes-list article').count(),0);await page.getByRole('button',{name:'重试读取'}).click();await page.locator('.notes-list article').first().waitFor();
    await page.getByRole('button',{name:'前往书库',exact:true}).click();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();
   }
   await app.evaluate(({ipcMain})=>{const handlers=ipcMain._invokeHandlers,original=handlers.get('notes:list');handlers.set('notes:list',async(...args)=>{handlers.set('notes:list',original);const r=await original(...args);return new Promise(resolve=>{globalThis.releaseList=()=>resolve(r);});});});
   await page.getByRole('button',{name:'笔记',exact:true}).click();await page.locator('.notes-view').getByText('正在读取…',{exact:true}).waitFor();await page.getByRole('button',{name:'前往书库',exact:true}).click();await app.evaluate(()=>globalThis.releaseList());await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.equal(await page.getByRole('heading',{name:'我的书库',exact:true}).count(),1);
   await app.evaluate(({ipcMain})=>{globalThis.fullBookReads=0;const handlers=ipcMain._invokeHandlers,original=handlers.get('library:book');handlers.set('library:book',(...args)=>{globalThis.fullBookReads++;return original(...args);});});
   await overview();assert.equal(await app.evaluate(()=>globalThis.fullBookReads),0);record('old revision/session rejected with retry; late list cannot replace library; overview makes no per-book full content IPC');
   // Observe first rendered opening feedback independently of full reader load.
   const response=await page.locator('.notes-list article').first().getByRole('button',{name:'查看原文',exact:true}).evaluate(async el=>{const start=performance.now();el.click();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return {elapsed:performance.now()-start,responded:el.disabled||!el.isConnected};});samples.push({kind:'open',...response});assert.equal(response.responded,true);assert.ok(response.elapsed<=100);
   await page.locator('.reader-content').waitFor();await overview();await openNote(a);
   // Failed edits and drafts must not change saved search matches.
   await page.getByRole('tab',{name:'总览',exact:true}).click();await search().fill('主想法 ABC');await card().getByRole('button',{name:/编辑这条想法：主想法 ABC/}).focus();await card().getByRole('button',{name:/编辑这条想法：主想法 ABC/}).click();
   const modal=page.getByRole('dialog',{name:'编辑这条想法'});await modal.getByLabel('想法内容').fill('编辑后词');
   await app.evaluate(({ipcMain})=>{const h=ipcMain._invokeHandlers,o=h.get('notes:update-thought');h.set('notes:update-thought',async()=>{h.set('notes:update-thought',o);return {ok:false,code:'io-failed'};});});
   await modal.getByRole('button',{name:'保存修改',exact:true}).click();await modal.getByRole('button',{name:'核对并重试笔记保存'}).waitFor();assert.equal(await card().locator('.knowledge-note-thought p').first().textContent(),'主想法 ABC . 😀');
   await modal.getByRole('button',{name:'核对并重试笔记保存'}).click();await modal.waitFor({state:'hidden'});await page.getByRole('tab',{name:'总览',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.knowledge-note-entry:not([hidden]) .knowledge-note-card').length===0);await search().fill('编辑后词');await card().waitFor();
   await card().getByRole('button',{name:'查看原文',exact:true}).focus();await card().getByRole('button',{name:'查看原文',exact:true}).click();await card().getByRole('button',{name:'删除读书笔记',exact:true}).focus();await card().getByRole('button',{name:'删除读书笔记',exact:true}).click();await page.getByRole('button',{name:'确认删除',exact:true}).click();await page.getByRole('tab',{name:'总览',exact:true,selected:true}).waitFor();assert.equal(await page.getByRole('tab',{name:'总览',exact:true}).getAttribute('aria-selected'),'true');await page.getByText('没有匹配的笔记。',{exact:true}).waitFor();record('failed edit retains saved match; success removes old match; current deletion returns overview');
   // Restore one real note through the public contract before the scale fixture.
   const replacement=await page.evaluate(async note=>{const s=await window.ichlese.getState();const r=await window.ichlese.createNote(s.value.session,s.value.revision,note.bookId,crypto.randomUUID(),crypto.randomUUID(),{start:note.position,end:{...note.position,offset:8}},{kind:'marker',marker:{style:'highlight',color:'blue'}});if(!r.ok)throw Error(r.code);return r.value;},a);assert.equal(replacement.kind,'created');
   await page.reload();await page.locator('.reader-content').waitFor();await overview();

   await page.getByRole('button',{name:'回到阅读',exact:true}).click();await page.locator('.reader-content').waitFor();await app.close();await seed(true);await launch();await page.locator('.reader-content').waitFor();await page.getByRole('tab',{name:'总览',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.knowledge-note-entry:not([hidden]) .knowledge-note-card').length===15,null,{timeout:60000});
   for(const [query,count] of [['回复命中999',1],['',15],['不存在',0],['',15],['回复命中998',1]]){const elapsed=await page.evaluate(async({query,count})=>{const el=document.querySelector('input[aria-label="搜索本书笔记"]'),start=performance.now();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,query);el.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(resolve=>{const check=()=>document.querySelectorAll('.knowledge-note-entry:not([hidden]) .knowledge-note-card').length===count&&!document.querySelector('.knowledge-content [role="status"]')&&(count>0||document.querySelector('.knowledge-content .empty-mini'))?requestAnimationFrame(()=>requestAnimationFrame(resolve)):requestAnimationFrame(check);check();});return performance.now()-start;},{query,count});samples.push({query,count,elapsed});}

   const far=JSON.parse(await readFile(path.join(library,'scale.json'),'utf8')).at(-2);
   for(const mode of ['分页阅读','滚动阅读']){
    await page.locator('.reader-more summary').click();await page.getByRole('button',{name:mode,exact:true}).click();await page.locator('.reader-more summary').click();
    await page.getByRole('button',{name:'阅读设置',exact:true}).click();await page.getByRole('slider',{name:'字号',exact:true}).focus();await page.keyboard.press(mode==='分页阅读'?'End':'Home');await page.getByRole('button',{name:'阅读设置',exact:true}).click();
    await page.getByRole('tab',{name:'总览',exact:true}).click();await search().fill('回复命中998');await card().getByRole('button',{name:'查看原文',exact:true}).focus();await card().getByRole('button',{name:'查看原文',exact:true}).click();
    await page.waitForFunction(position=>{const v=document.querySelector('.reader-viewport'),node=document.querySelector('[data-unit="'+position.unitId+'"]');if(!v||!node?.firstChild)return false;const r=document.createRange(),start=Array.from(node.textContent).slice(0,position.offset).join('').length;r.setStart(node.firstChild,start);r.setEnd(node.firstChild,start+1);const a=r.getBoundingClientRect(),b=v.getBoundingClientRect();return a.right>b.left&&a.left<b.right&&a.bottom>b.top&&a.top<b.bottom;},far.position);
   }
   record('far source remains visible in pagination/scrolling after font changes');
   await writeFile(path.join(out,'performance.json'),JSON.stringify(samples,null,2));record('1000 persisted notes search measured through rendered frames');
   assert.deepEqual(errors,[]);await writeFile(path.join(out,'results.json'),JSON.stringify({evidence,errors,viewports,samples,profile,library},null,2));console.log(JSON.stringify({out,evidence,samples}));assert.ok(samples.filter(s=>s.kind!=='open').every(s=>s.elapsed<=300),'search exceeds 300ms');
  }catch(error){await page?.screenshot({path:path.join(out,'failed.png'),scale:'css',fullPage:true}).catch(()=>{});console.error(out,error);await app?.evaluate(({app})=>app.exit()).catch(()=>{});throw error;}finally{await app?.close().catch(()=>{});}
});
