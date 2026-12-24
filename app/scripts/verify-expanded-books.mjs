import {_electron as electron} from 'playwright';
import assert from 'node:assert/strict';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,rename,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';

const executablePath=process.env.ICHLESE_EXECUTABLE;
assert.ok(executablePath&&path.isAbsolute(executablePath),'Provide a packaged Windows candidate');
const samples=path.resolve(process.env.ICHLESE_EXPANSION_INPUTS??'artifacts/expanded-import-review-20261201-samples-v2');
const root=path.resolve(process.env.ICHLESE_EVIDENCE_DIR??'artifacts');
await mkdir(root,{recursive:true});
const out=await mkdtemp(path.join(root,'import-desktop-'));
const inputs=path.join(out,'输入'),profile=path.join(out,'配置'),library=path.join(out,'资料库'),restored=path.join(out,'恢复库');
for(const dir of [inputs,profile,library,restored])await mkdir(dir);
const files=['cell-images.docx','illustrated.pdf','illustrated-no-outline.pdf','edition-2.epub','edition-3.epub','fallback.epub','rights.epub','fixed.epub','cell-vector.docx','inline-fragments.epub'];
const hash=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
const report={executablePath,executableSHA256:await hash(executablePath),out,inputs:{},checks:[],native:[],network:[],passed:false};
for(const file of files){await copyFile(path.join(samples,file),path.join(inputs,file));report.inputs[file]=await hash(path.join(inputs,file));}
const exec=promisify(execFile),red='204,51,17',blue='34,68,238';
let app,page,pid,dialogPending=false;
const bookByFile={};
const btn=name=>page.getByRole('button',{name,exact:true});
const save=()=>writeFile(path.join(out,'results.json'),JSON.stringify(report,null,2));
const log=async description=>{report.checks.push(description);console.log(description);await save();};
async function launch(){
 app=await electron.launch({executablePath,args:['--user-data-dir='+profile],chromiumSandbox:true,timeout:60000});
 pid=await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setContentSize(1200,680);w.show();w.focus();return process.pid;});
 assert.equal(path.resolve(await app.evaluate(({app})=>app.getPath('userData'))),profile);
 page=await app.firstWindow();page.setDefaultTimeout(30000);
 page.on('request',r=>{if(/^https?:/.test(r.url()))report.network.push(r.url());});
}
async function native(action='select',files=[],directory){
 dialogPending=true;
 const result=await exec('powershell.exe',['-NoProfile','-NonInteractive','-File','scripts/native-s6-dialog.ps1','-ApplicationProcessId',String(pid),'-Action',action,...directory?['-Directory',directory]:[]],
   {windowsHide:true,timeout:25000,encoding:'utf8',env:{...process.env,ICHLESE_TEST_ROOT:out,ICHLESE_TEST_FILES_JSON:JSON.stringify(files)}});
 report.native.push(JSON.parse(result.stdout.trim()));dialogPending=false;
}
async function pick(trigger,files=[],directory,action='select'){await Promise.all([trigger.click(),native(action,files,directory)]);}
const state=()=>page.evaluate(async()=>{const r=await window.ichlese.getState();if(!r.ok||r.value.kind!=='ready')throw Error('No active test library');return r.value;});
async function readerPosition(id){return page.evaluate(async id=>{const s=await window.ichlese.getState();const r=await window.ichlese.getReader(s.value.session,id);if(!r.ok)throw Error(r.code);return r.value.position;},id);}
async function waitPosition(id,unit,offset=0){
 await page.waitForFunction(async({id,unit,offset})=>{const s=await window.ichlese.getState();if(!s.ok||s.value.kind!=='ready')return false;const r=await window.ichlese.getReader(s.value.session,id);return r.ok&&r.value.position?.unitId===unit&&r.value.position.offset===offset;},{id,unit,offset});
}
async function openBook(file){
 const b=bookByFile[file];
 await btn('前往书库').click();
 const matches=Object.values(bookByFile).filter(book=>book.title===b.title).sort((a,b)=>b.imported_at.localeCompare(a.imported_at)||a.book_id.localeCompare(b.book_id));
 await page.locator('.book-entry').filter({has:page.getByRole('heading',{name:b.title,exact:true})}).nth(matches.findIndex(book=>book.book_id===b.book_id)).locator('.book-card').click();
 if(file.endsWith('.pdf'))await page.locator('.pdf-book-scroll[aria-busy="false"] canvas').waitFor();
 else await page.locator('.reader-viewport [data-unit]').first().waitFor();
 assert.equal((await state()).snapshot.activeTab.objectId,b.book_id);
}
async function orderedCells(selector){
 const actual=await page.locator(selector).evaluateAll(async cells=>{
   const rows=[];
   for(const cell of cells){
     const parts=[],root=cell.firstElementChild?.tagName==='DIV'?cell.firstElementChild:cell;
     for(const item of root.childNodes){
       if(item.nodeType===Node.TEXT_NODE){const text=item.textContent.trim();if(text)parts.push(text);}
       if(item.nodeName==='IMG'){await item.decode();const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.drawImage(item,0,0,1,1);parts.push(Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3).join(','));}
     }
     rows.push(parts);
   }
   return rows;
 });
 assert.deepEqual(actual,[['Left before',red,'left after'],[red,'Right middle',blue],['Plain cell']]);
}
async function epub(file,withNavigation=true){
 await openBook(file);
 const sequence=await page.locator('.reader-viewport [data-unit]').evaluateAll(async units=>{
   const tokens=[];
   for(const u of units){
     const img=u.querySelector('img');if(!img){tokens.push(u.textContent.trim());continue;}
     await img.decode();const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.drawImage(img,0,0,1,1);tokens.push(Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3).join(','));
   }
   return tokens;
 });
 assert.deepEqual(sequence,['B lead','Shared heading','B before',blue,'B after','A lead','Shared heading','A before',red,'A after']);
 if(!withNavigation){await page.locator('.reader-directory summary').click();await page.getByText('无可靠目录',{exact:true}).waitFor();return;}
 const heads=await page.locator('.reader-viewport [data-unit]').filter({hasText:/^Shared heading$/}).evaluateAll(nodes=>nodes.map(n=>n.dataset.unit));
 assert.equal(heads.length,2);assert.notEqual(heads[0],heads[1]);
 for(let i=0;i<2;i++){
   await page.locator('.reader-directory summary').click();const links=page.locator('.reader-directory .outline-link');
   assert.equal(await links.count(),2);
   const indents=await links.evaluateAll(nodes=>nodes.map(el=>parseFloat(getComputedStyle(el).paddingLeft)));assert.ok(indents[1]>indents[0]);
   await links.nth(i).click();await waitPosition(bookByFile[file].book_id,heads[i]);
   const target=page.locator('.reader-viewport [data-unit="'+heads[i]+'"]');
   assert.ok(await target.evaluate(el=>{const a=el.getBoundingClientRect(),b=el.closest('.reader-viewport').getBoundingClientRect();return a.bottom>b.top&&a.top<b.bottom&&a.right>b.left&&a.left<b.right;}));
 }
}
async function pdfPixels(){
 const evidence=await page.locator('.pdf-book-scroll canvas').evaluate(c=>{
   const scale=c.width/600,ctx=c.getContext('2d');
   const image=Array.from(ctx.getImageData(Math.floor(100*scale),Math.floor(220*scale),1,1).data).slice(0,3).join(',');
   function dark(x,y,w,h){const d=ctx.getImageData(Math.floor(x*scale),Math.floor(y*scale),Math.ceil(w*scale),Math.ceil(h*scale)).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]<145&&d[i+1]<145&&d[i+2]<145)n++;return n;}
   return {width:c.width,height:c.height,image,captionInk:dark(70,270,145,20),gapInk:dark(70,265,145,4)};
 });
 assert.equal(evidence.image,red);assert.ok(evidence.captionInk>20&&evidence.gapInk===0,JSON.stringify(evidence));
 return evidence;
}
async function destination(name,top){
 await page.locator('.reader-directory summary').click();await btn(name).click();
 await page.waitForFunction(top=>{const m=document.querySelector('.pdf-destination');return m&&!m.hidden&&Math.abs(parseFloat(m.style.top)-top)<.01&&Math.abs(parseFloat(m.style.left)-72)<.01&&document.querySelector('.pdf-book-scroll')?.getAttribute('aria-busy')==='false';},top);
 const visible=await page.locator('.pdf-destination').evaluate(m=>{const a=m.getBoundingClientRect(),b=m.closest('.pdf-book-scroll').getBoundingClientRect();return a.left>=b.left&&a.right<=b.right&&a.top>=b.top&&a.bottom<=b.bottom;});
 assert.ok(visible);
}
async function pageNumber(n){await page.locator('.pdf-book-scroll[aria-busy="false"] canvas[aria-label="PDF 原版第 '+n+' 页"]').waitFor();}
async function importFile(file){
 await pick(btn('导入书籍'),[path.join(inputs,file)]);const modal=page.getByRole('dialog',{name:'导入书籍'});
 if(file==='rights.epub'||file==='fixed.epub'){
   await modal.locator('.import-heading p').filter({hasText:file==='rights.epub'?/DRM/:/固定版式/}).waitFor();
   assert.equal(await btn('确认导入').count(),0);await btn('下一项').click();
 }else{
   await btn('确认导入').waitFor();
   if(file==='cell-images.docx'){await modal.locator('td img').first().waitFor();await page.waitForFunction(()=>[...document.querySelectorAll('.content-preview td img')].length===3&&[...document.querySelectorAll('.content-preview td img')].every(img=>img.complete&&img.naturalWidth>0));await orderedCells('.content-preview td');}
   if(file.endsWith('.pdf'))await modal.getByText(/按原版阅读，共 2 页/).waitFor();
   if(file==='cell-vector.docx')await modal.locator('.import-warning').getByText(/表 1 第 1 行第 2 列/).waitFor();
   if(file==='fallback.epub')await modal.getByText('无可靠目录',{exact:true}).waitFor();
   await btn('确认导入').click();
 }
 await btn('完成').click();
 const result=await page.evaluate(async()=>{const s=await window.ichlese.getState();const r=await window.ichlese.listBooks(s.value.session);if(!r.ok)throw Error(r.code);return r.value;});
 const book=result.find(b=>b.fingerprint.toLowerCase()===report.inputs[file]);if(file==='rights.epub'||file==='fixed.epub'){assert.equal(book,undefined);return;}
 assert.ok(book,file+' accepted');bookByFile[file]=book;
}
async function verifyCollection(stage){
 await openBook('cell-images.docx');await orderedCells('.reader-viewport td');await epub('edition-2.epub');await epub('edition-3.epub');
 await openBook('illustrated.pdf');await destination('First section',90);await pdfPixels();await destination('Second section',440);
 await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
 await log(stage+' read DOCX mixed cells, EPUB2/3 nested destinations and chapter-relative illustrations, illustrated PDF pixels and both original points');
}
async function closeWindow(){
 const closed=app.waitForEvent('close',{timeout:30000});await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await closed;app=undefined;
}
try{
 await launch();await pick(page.locator('.directory-picker'),[],library);await btn('创建资料库').click();await page.getByRole('heading',{name:'我的书库'}).waitFor();assert.equal((await state()).directory,library);
 for(const file of files)await importFile(file);
 assert.equal(Object.keys(bookByFile).length,8);
 assert.equal(bookByFile['edition-2.epub'].title,'Inside edition 2');assert.equal(bookByFile['edition-3.epub'].title,'Inside edition 3');assert.equal(bookByFile['fallback.epub'].title,'fallback');
 await log('native picker and actual preview for eight accepted books including exact VML cell warning; concrete DRM and fixed-layout rejection, title fallback and table cell image order');
 await openBook('inline-fragments.epub');
 const sameParagraph=page.locator('.reader-viewport [data-unit]').filter({hasText:/^😀 X \/ Y$/}).first();
 const anchorUnit=await sameParagraph.getAttribute('data-unit');
 for(const [i,offset] of [2,6].entries()){
   await page.locator('.reader-directory summary').click();await page.locator('.reader-directory .outline-link').nth(i).click();
   await waitPosition(bookByFile['inline-fragments.epub'].book_id,anchorUnit,offset);
 }
 await log('EPUB inline fragments share one rendered paragraph and restore independent Unicode offsets 2 and 6');
 await epub('fallback.epub',false);await openBook('illustrated-no-outline.pdf');await page.locator('.reader-directory summary').click();await page.getByText(/没有内置目录/).waitFor();await page.locator('.reader-directory summary').click();
 await page.getByLabel('页码',{exact:false}).selectOption('2');await pageNumber(2);await page.locator('.pdf-book-scroll').focus();await page.keyboard.press('PageUp');await pageNumber(1);
 await verifyCollection('before restart');
 assert.equal(await btn('阅读设置').count(),0);assert.equal(await page.locator('.selection-tools').count(),0);
 await page.getByLabel('原版缩放').selectOption('1.25');await page.waitForFunction(()=>document.querySelector('.pdf-destination')?.style.top==='550px');await page.getByLabel('原版缩放').selectOption('1');await page.waitForFunction(()=>document.querySelector('.pdf-destination')?.style.top==='440px');
 await btn('下一页').click();await pageNumber(2);await btn('上一页').click();await pageNumber(1);
 await destination('First section',90);await destination('Second section',440);await page.screenshot({path:path.join(out,'pdf-destination.png')});
 await rename(inputs,path.join(out,'已移动的原件'));await closeWindow();await launch();await pageNumber(1);
 const pdfId=bookByFile['illustrated.pdf'].book_id;const saved=await readerPosition(pdfId);assert.ok(saved&&saved.offset===0);
 await page.waitForFunction(()=>document.querySelector('.pdf-destination')?.style.top==='440px');await pdfPixels();report.savedPdfPosition=saved;
 await verifyCollection('after restart with original input directory moved');assert.deepEqual(await readerPosition(pdfId),saved);
 const before=await state();const zip=path.join(out,'完整备份.zip');await btn('设置资料库位置').click();await pick(btn('创建备份'),[zip],undefined,'save');
 let modal=page.getByRole('dialog',{name:'创建备份',exact:true});await modal.getByRole('button',{name:'确认创建备份'}).click();await modal.getByText(/完整备份已保存/).waitFor({timeout:90000});await modal.getByRole('button',{name:'完成'}).click();
 const choosing=btn('恢复备份').click();await native('select',[zip]);await native('select',[],restored);await choosing;
 modal=page.getByRole('dialog',{name:'恢复备份',exact:true});await modal.getByRole('button',{name:'确认恢复备份'}).click();await modal.getByText(/当前资料库未切换/).waitFor({timeout:90000});
 assert.equal((await state()).libraryId,before.libraryId);await modal.getByRole('button',{name:'打开恢复的资料库'}).click();
 await page.waitForFunction(async dir=>{const s=await window.ichlese.getState();return s.ok&&s.value.kind==='ready'&&s.value.directory===dir;},restored);
 assert.notEqual((await state()).libraryId,before.libraryId);assert.deepEqual(await readerPosition(pdfId),saved);
 if(await btn('返回工作区').isVisible())await btn('返回工作区').click();
 await verifyCollection('after restore into independent new directory');assert.deepEqual(report.network,[]);
 report.backupSHA256=await hash(zip);report.passed=true;await closeWindow();
}catch(error){
 report.error=String(error.stack??error);
 if(page&&!page.isClosed()){report.body=await page.locator('body').innerText().catch(String);await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});}
 throw error;
}finally{
 if(dialogPending&&app)await native('cancel').catch(()=>{});
 if(app){if(report.error)await app.evaluate(({app})=>app.exit(0)).catch(()=>{});else await app.close().catch(()=>{});}
 await save();console.log(out);
}
