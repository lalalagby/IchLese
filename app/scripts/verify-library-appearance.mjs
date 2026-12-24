import Database from 'better-sqlite3';
import {_electron as electron} from 'playwright';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,readFile,rename,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';

const exec=promisify(execFile);
const executablePath=process.env.ICHLESE_EXECUTABLE;
assert.ok(executablePath&&path.isAbsolute(executablePath),'provide the absolute candidate executable');
const evidenceRoot=path.resolve(process.env.ICHLESE_EVIDENCE_DIR??'artifacts');
await mkdir(evidenceRoot,{recursive:true});
const out=await mkdtemp(path.join(evidenceRoot,'appearance-'));
const profile=path.join(out,'配置'),library=path.join(out,'书库'),other=path.join(out,'另一个库');
for(const directory of [profile,library,other])await mkdir(directory);
const report={executablePath,out,checks:[],native:[]};
const titles=['书2','书10'];
const images=['封面红.png','封面蓝.jpg'];
const hash=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
report.executableSHA256=await hash(executablePath);
await exec(path.resolve('../il_env/Scripts/python.exe'),['-X','utf8','-c',[
 'from docx import Document','from PIL import Image','from pathlib import Path','import sys',
 'root=Path(sys.argv[1])','for title in sys.argv[2:4]:',' d=Document()',' d.add_heading(title,0)',
 " for i in range(100): d.add_paragraph(('真正的测试正文。'+title)*6+('😀İA乙唯一位置' if i==65 else str(i)))",
 " d.save(root/(title+'.docx'))","Image.new('RGB',(64,96),'red').save(root/sys.argv[4])",
 "Image.new('RGB',(64,96),'blue').save(root/sys.argv[5])",
].join('\n'),out,...titles,...images],{windowsHide:true});
await writeFile(path.join(out,'损坏.png'),'invalid image');
let app,page,pid;
const button=name=>page.getByRole('button',{name,exact:true});
const expectState=async()=>{const r=await page.evaluate(()=>window.ichlese.getState());assert.ok(r.ok&&r.value.kind==='ready');return r.value;};
const list=async()=>{const r=await page.evaluate(async()=>{const s=await window.ichlese.getState();return window.ichlese.listBooks(s.value.session);});assert.ok(r.ok);return r.value;};
const reader=async()=>{const r=await page.evaluate(async()=>{const s=await window.ichlese.getState();return window.ichlese.getReader(s.value.session,s.value.snapshot.activeTab.objectId);});assert.ok(r.ok);return r.value;};
async function until(read,check,description){
 const end=Date.now()+20000;let value;
 do{value=await read();if(check(value))return value;await new Promise(resolve=>setTimeout(resolve,100));}while(Date.now()<end);
 throw Error(description+' timed out');
}
async function launch(){
 app=await electron.launch({executablePath,args:['--user-data-dir='+profile],chromiumSandbox:true,timeout:60000});
 pid=await app.evaluate(({app,BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];win.show();win.focus();return process.pid;});
 assert.equal(path.resolve(await app.evaluate(({app})=>app.getPath('userData'))),profile);
 page=await app.firstWindow();page.setDefaultTimeout(30000);
}
async function picker(trigger,action,{directory,files=[]}={}){
 const click=trigger.click();
 const drive=exec('powershell.exe',['-NoProfile','-NonInteractive','-File','scripts/native-dialog.ps1','-ApplicationProcessId',String(pid),'-Action',action,...directory?['-Directory',directory]:[]],
   {windowsHide:true,timeout:22000,env:{...process.env,ICHLESE_TEST_FILES_JSON:JSON.stringify(files)}});
 const [,result]=await Promise.all([click,drive]);report.native.push(JSON.parse(result.stdout.trim()));
}
const count=async n=>page.locator('.library-tools').getByText(n+' 本书',{exact:true}).waitFor();
async function makeLibrary(dir){
 await picker(page.locator('.directory-picker'),'select',{directory:dir});
 await button('创建资料库').click();
 await until(()=>page.evaluate(()=>window.ichlese.getState()),r=>r.ok&&r.value.kind==='ready'&&r.value.directory===dir,'activated dedicated library');
 if(await button('返回工作区').isVisible())await button('返回工作区').click();
 await count(0);
 assert.equal(path.resolve((await expectState()).directory),dir);
}
async function settings(){await button('设置资料库位置').click();await page.getByRole('heading',{name:'阅读排版'}).waitFor();}
async function home(){await button('前往书库').click();await count(2);}
const themeChosen=async name=>page.waitForFunction(name=>[...document.querySelectorAll('.appearance-actions button')].some(b=>b.textContent===name&&b.getAttribute('aria-pressed')==='true'&&!b.disabled),name);
async function opened(id){await page.locator('.reader-viewport [data-unit]').first().waitFor();assert.equal((await expectState()).snapshot.activeTab.objectId,id);}
async function glyphVisible(position){
 await page.waitForFunction(pos=>{
   const view=document.querySelector('.reader-viewport');
   const unit=view?.querySelector('[data-unit="'+CSS.escape(pos.unitId)+'"]'),text=unit?.firstChild;
   if(!view||text?.nodeType!==Node.TEXT_NODE)return false;
   const points=Array.from(text.textContent),at=points.slice(0,pos.offset).join('').length;
   if(points[pos.offset]!=='乙')return false;
   const range=document.createRange();range.setStart(text,at);range.setEnd(text,at+1);
   const box=view.getBoundingClientRect();
   return [...range.getClientRects()].some(r=>r.width>0&&r.height>0&&r.right>box.left&&r.left<box.right&&r.bottom>box.top&&r.top<box.bottom);
 },position);
}
async function chooseBook(title){await page.locator('.book-entry').filter({has:page.getByRole('heading',{name:title,exact:true})}).locator('.book-card').click();}
async function orderedTitles(){return page.locator('.book-entry h2').allTextContents();}
async function coverMenu(title){await button(title+'，更多').click();}
async function coverVisible(title){
 const img=page.locator('.book-entry').filter({has:page.getByRole('heading',{name:title,exact:true})}).locator('img.book-cover-image');
 await img.waitFor();await img.evaluate(el=>el.decode());assert.ok(await img.evaluate(el=>el.naturalWidth>0&&el.naturalHeight>0));
}
async function screen(file){await page.screenshot({scale:'css',path:path.join(out,file)});}
try{
 await launch();await makeLibrary(library);await settings();
 await page.getByText('导入书籍后可预览',{exact:true}).waitFor();
 assert.ok(await button('阅读预览').isDisabled());
 await button('深色').click();await themeChosen('深色');
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1291,762));
 await screen('empty-appearance.png');await button('返回工作区').click();
 await picker(button('导入书籍'),'select',{files:titles.map(t=>path.join(out,t+'.docx'))});
 for(const title of titles)await button('确认导入').click();
 await button('完成').click();await count(2);
 const initial=await list();assert.ok(initial.every(b=>b.lastOpenedRevision===null&&b.coverDigest===null));
 assert.deepEqual(await orderedTitles(),initial.map(b=>b.title));
 const latest=initial[0],previous=initial[1];
 await settings();await button('阅读预览').click();await opened(latest.book_id);
 assert.equal(await page.locator('.reader-viewport').getAttribute('data-theme'),'dark');
 report.checks.push('empty library saves theme; preview disabled until import; first preview opens newest untouched book');
 await home();await button('列表').focus();await page.keyboard.press('Space');
 assert.ok(await button('列表').evaluate(b=>b===document.activeElement));
 await page.getByLabel('书库排序').selectOption('title');assert.deepEqual(await orderedTitles(),titles);
 await page.getByLabel('搜索书库').fill('10');await button('网格').click();assert.deepEqual(await orderedTitles(),[titles[1]]);
 assert.equal(await page.getByLabel('书库排序').inputValue(),'title');
 await page.getByLabel('搜索书库').fill('');await button('列表').click();
 await page.getByLabel('书库排序').selectOption('recent');assert.deepEqual(await orderedTitles(),[latest.title,previous.title]);
 await chooseBook(previous.title);await opened(previous.book_id);
 const req=await reader();assert.equal(req.settings.theme,'dark');
 const seq=(await list()).find(b=>b.book_id===previous.book_id).lastOpenedRevision;
 await page.locator('.workspace-tabs').getByRole('button',{name:previous.title,exact:true}).click();
 await until(list,items=>items.find(b=>b.book_id===previous.book_id).lastOpenedRevision>seq,'deliberate reopen');
 await page.locator('.reader-directory summary').click();await page.getByLabel('搜索本书内容').fill('乙唯一位置');
 await page.locator('.reader-outline .outline-link').click();
 const match=await until(reader,r=>r.position?.offset===Array.from(('真正的测试正文。'+previous.title).repeat(6)+'😀İA').length,'saved Unicode directory destination');
 const saved=match.position;
 await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
 await page.getByRole('button',{name:'阅读设置',exact:true}).click();await page.getByLabel('页边距').selectOption('wide');
 await settings();await page.getByText(/系统默认字体 · 宽边距/).waitFor();
 await button('护眼').click();await themeChosen('护眼');await button('阅读预览').click();
 await opened(previous.book_id);assert.equal(await page.locator('.reader-viewport').getAttribute('data-theme'),'eye');
 assert.deepEqual((await reader()).position,saved);await glyphVisible(saved);assert.equal((await reader()).settings.margin,'wide');
 report.checks.push('natural title sort and focused view switch preserve search and sort; deliberate reopen increments order; hidden reader flushes margin and adopts theme without changing original code-point position');
 await home();assert.equal(await button('列表').getAttribute('aria-pressed'),'true');
 assert.equal(await page.getByLabel('书库排序').inputValue(),'recent');assert.deepEqual(await orderedTitles(),[previous.title,latest.title]);
 await settings();await button('阅读预览').click();await opened(previous.book_id);assert.deepEqual((await reader()).position,saved);await glyphVisible(saved);await home();
 await coverMenu(previous.title);await picker(button('选择封面'),'select',{files:[path.join(out,images[0])]});await coverVisible(previous.title);
 const digest=async title=>(await list()).find(b=>b.title===title).coverDigest;
 assert.equal(await digest(previous.title),await hash(path.join(out,images[0])));
 await coverMenu(previous.title);await picker(button('更换封面'),'cancel');assert.equal(await digest(previous.title),await hash(path.join(out,images[0])));
 await coverMenu(previous.title);await picker(button('更换封面'),'select',{files:[path.join(out,'损坏.png')]});await page.locator('.library-content [role="alert"]').waitFor();
 assert.equal(await digest(previous.title),await hash(path.join(out,images[0])));
 await coverMenu(previous.title);await picker(button('更换封面'),'select',{files:[path.join(out,images[1])]});
 const blue=await hash(path.join(out,images[1]));
 await until(()=>digest(previous.title),value=>value===blue,'new cover digest');
 await coverMenu(latest.title);await picker(button('选择封面'),'select',{files:[path.join(out,images[1])]});await coverVisible(latest.title);
 await coverMenu(previous.title);await button('恢复默认封面').click();
 await page.locator('.book-entry').filter({has:page.getByRole('heading',{name:previous.title,exact:true})}).locator('.format-cover').waitFor();
 assert.equal(await digest(previous.title),null);assert.equal(await digest(latest.title),blue);
 await rename(path.join(out,images[1]),path.join(out,'选图原件已移动.jpg'));
 await coverVisible(latest.title);await screen('book-list.png');
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(560,762));
 await page.waitForFunction(()=>innerWidth<=600);
 assert.ok(await page.locator('.library-display').evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
 await screen('book-list-560.png');
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1291,762));
 report.checks.push('native PNG/JPEG selection, cancellation, invalid input, replacement and independent reset of shared cover; list and 560px toolbar');
 const before=await list();await app.close();app=undefined;await launch();await count(2);await coverVisible(latest.title);
 assert.equal(await button('网格').getAttribute('aria-pressed'),'true');assert.equal(await page.getByLabel('书库排序').inputValue(),'imported');
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1291,762));
 await screen('book-grid-1291.png');
 assert.deepEqual(await list(),before);
 await settings();await themeChosen('护眼');await button('阅读预览').click();await opened(previous.book_id);
 assert.deepEqual((await reader()).position,saved);await glyphVisible(saved);
 const last=(await list()).map(b=>[b.book_id,b.lastOpenedRevision]);await app.close();app=undefined;await launch();await opened(previous.book_id);await glyphVisible(saved);
 assert.deepEqual((await list()).map(b=>[b.book_id,b.lastOpenedRevision]),last);
 await home();await button('列表').click();await settings();await button('重新选择').click();await button('返回书库').click();
 if(await button('返回工作区').isVisible())await button('返回工作区').click();
 await count(2);assert.equal(await button('列表').getAttribute('aria-pressed'),'true');
 await settings();await button('重新选择').click();await makeLibrary(other);
 assert.equal(await button('网格').getAttribute('aria-pressed'),'true');assert.equal(await page.getByLabel('书库排序').inputValue(),'imported');
 report.checks.push('new process resets view/sort but keeps managed cover, theme and exact saved location; automatic reader restore leaves open order unchanged; same-session directory cancellation preserves view and opening another library resets it');
 await picker(button('导入书籍'),'select',{files:titles.map(t=>path.join(out,t+'.docx'))});
 for(const title of titles)await button('确认导入').click();
 await button('完成').click();await count(2);
 const tiedIds=(await list()).map(b=>b.book_id).sort();
 assert.equal(path.resolve((await expectState()).directory),other);
 await app.close();app=undefined;
 const db=new Database(path.join(other,'library.sqlite'),{fileMustExist:true});
 try{assert.equal(db.prepare('UPDATE books SET title=?,imported_at=?').run('同名书','2026-01-02T00:00:00.000Z').changes,2);}finally{db.close();}
 await launch();await count(2);await page.getByLabel('书库排序').selectOption('recent');
 assert.deepEqual(await orderedTitles(),['同名书','同名书']);
 await page.locator('.book-card').first().click();await opened(tiedIds[0]);await home();
 await page.getByLabel('书库排序').selectOption('title');await page.locator('.book-card').last().click();await opened(tiedIds[1]);
 report.checks.push('equal import dates in second isolated SQLite fixture: untouched and same-name books use ascending book IDs through the rendered controls');
 await home();await settings();
 const moved=path.join(out,'第二库迁移目标');await mkdir(moved);
 const old=await expectState();
 await picker(button('迁移资料库'),'select',{directory:moved});
 const modal=page.getByRole('dialog',{name:'迁移资料库',exact:true});
 await modal.getByRole('button',{name:'确认迁移资料库',exact:true}).click();
 await modal.getByText(/迁移完成/).waitFor({timeout:90000});
 const migrated=await expectState();assert.equal(migrated.directory,moved);assert.equal(migrated.libraryId,old.libraryId);assert.notEqual(migrated.session,old.session);
 await modal.getByRole('button',{name:'完成',exact:true}).click();
 await button('返回工作区').click();await count(2);await button('列表').click();
 assert.equal(await button('列表').getAttribute('aria-pressed'),'true');await page.locator('.book-card').first().click();await page.locator('.reader-viewport').waitFor();
 report.checks.push('migration replaces the session while preserving completion dialog; returned workspace accepts view and reading actions');
 report.position=saved;report.passed=true;
}catch(e){
 report.error=String(e);
 if(page&&!page.isClosed()){
   report.body=await page.locator('body').innerText().catch(()=>undefined);
   await screen('failure.png').catch(()=>{});
   await writeFile(path.join(out,'failure.json'),JSON.stringify(report,null,2));
 }
 throw e;
}finally{if(app)await app.close().catch(()=>{});await writeFile(path.join(out,'results.json'),JSON.stringify(report,null,2));console.log(out);}
