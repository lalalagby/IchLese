import {_electron as electron} from 'playwright';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { runDesktopCheck } from './desktop-check.mjs';

await runDesktopCheck('ui-baseline', async (out, work) => {
  const profile=await mkdtemp(path.join(work,'profile-')),library=await mkdtemp(path.join(work,'library-')),source=path.join(work,'设计对照.docx');
  execFileSync(path.resolve(import.meta.dirname,'../../il_env/Scripts/python.exe'),['-c',`from docx import Document
import sys
d=Document()
for chapter in range(1,6):
 d.add_heading(f'第{chapter}章 阅读与思考',1)
 for i in range(12): d.add_paragraph('阅读让思考逐渐清晰。把注意力留给文字，在理解中建立自己的知识。'*6)
d.add_paragraph('导入预览末段')
d.save(sys.argv[1])`,source]);
  const executablePath=process.env.ICHLESE_EXECUTABLE;
  const app=await electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:[path.resolve(import.meta.dirname,'..')],'--user-data-dir='+profile],timeout:60000});
  const evidence=[],errors=[];
  try{
   const page=await app.firstWindow();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(String(e)));
   const style=(selector,property)=>page.locator(selector).first().evaluate((element,property)=>getComputedStyle(element).getPropertyValue(property),property);
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1440,1024));
   await page.screenshot({scale:'css',path:path.join(out,'welcome.png')});
   await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
   await page.getByRole('button',{name:'选择本地数据目录'}).click();await page.getByRole('button',{name:'创建资料库',exact:true}).click();await page.locator('.library-header').waitFor();
   // Hold the chooser reply so the transient state can be checked independently of OS timing.
   await app.evaluate(({dialog})=>{
     dialog.showOpenDialog=()=>new Promise(resolve=>{globalThis.dismissTestPicker=()=>resolve({canceled:true,filePaths:[]});});
   });
   await page.getByRole('button',{name:'导入书籍',exact:true}).click();
   const opening=page.getByRole('button',{name:'正在打开…',exact:true});
   await opening.waitFor();
   assert.equal(await opening.isDisabled(),true);
   await app.evaluate(()=>{globalThis.dismissTestPicker();delete globalThis.dismissTestPicker;});
   await page.getByRole('button',{name:'导入书籍',exact:true}).waitFor();
   assert.equal(await page.locator('.import-modal').count(),0);
   await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
   await page.getByRole('button',{name:'导入书籍',exact:true}).click();await page.getByRole('button',{name:'确认导入',exact:true}).waitFor();await page.screenshot({scale:'css',path:path.join(out,'import-preview.png')});
   const confirm=page.getByRole('button',{name:'确认导入',exact:true});
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(560,600));
   await page.waitForFunction(()=>innerWidth<=700);
   const narrowWidth=await page.evaluate(()=>innerWidth);
   const article=page.getByRole('article',{name:'正文预览'});
   await article.focus();
   await article.press('Control+End');
   const last=article.getByText('导入预览末段',{exact:true});
   await last.waitFor();
   // The final group can grow when its estimated height is replaced by rendered text.
   await article.press('Control+End');
   await page.waitForFunction(()=>{
     const frame=document.querySelector('.content-preview'), article=frame.querySelector('article');
     const tail=Array.from(article.querySelectorAll('p')).find(p=>p.textContent==='导入预览末段');
     return tail && tail.getBoundingClientRect().bottom<=Math.min(frame.getBoundingClientRect().bottom,article.getBoundingClientRect().bottom)+1;
   },undefined,{timeout:5000});
   assert.equal(await style('.content-preview>article','scrollbar-width'),'thin');
   await page.screenshot({scale:'css',path:path.join(out,'import-narrow-end.png')});
   const confirmWidth=(await confirm.boundingBox()).width;
   await confirm.click();
   const done=page.getByRole('button',{name:'完成',exact:true});
   await done.waitFor();
   assert.ok((await done.boundingBox()).width<=confirmWidth,'完成按钮应按内容宽度显示');
   await page.screenshot({scale:'css',path:path.join(out,'import-complete.png')});
   for(const width of [600,760,900,1280]){
     await app.evaluate(({BrowserWindow},value)=>BrowserWindow.getAllWindows()[0].setContentSize(value,720),width);
     await done.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
     const box=await done.boundingBox();
     assert.ok(box.width<=confirmWidth && box.x>=0 && box.x+box.width<=await page.evaluate(()=>innerWidth));
   }
   await done.click();
   await page.locator('.import-modal').waitFor({state:'detached'});
   await page.getByRole('button',{name:/设计对照.*开始阅读/}).waitFor();
   evidence.push(narrowWidth+'px import preview scrolls to the final paragraph by keyboard and the compact completion action returns to the imported book in the library');
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1440,1024));
   await page.screenshot({scale:'css',path:path.join(out,'library-1440.png')});
   assert.equal(await style('.library-header h1','font-size'),'32px');
   assert.equal(await style('.book-card h2','font-size'),'16px');
   assert.equal(await style('.book-card','column-gap'),'16px');
   assert.equal(await style('.book-card','border-top-width'),'0px');
   assert.equal(await page.locator('.eyebrow,.format-badge,.book-open,.local-dot').count(),0);
   await page.getByLabel('搜索书库').fill('没有这本书');await page.getByRole('heading',{name:'没有匹配的书',exact:true}).waitFor();await page.getByRole('button',{name:'清除搜索',exact:true}).click();
   assert.equal(await page.locator('.book-card').count(),1);evidence.push('restored library search filters real books and clears without changing stored data');
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1291,762));await page.screenshot({scale:'css',path:path.join(out,'library-1291.png')});
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1440,1024));
   await page.getByRole('button',{name:/设计对照.*开始阅读/}).click();await page.locator('.reader-content').waitFor();await page.evaluate(()=>document.fonts.ready);
   // Exercise the rendered tab styles without creating dozens of duplicate books.
   const tabHitTargets=await page.locator('.workspace-tabs').evaluate(nav=>{
     const strip=nav.cloneNode(true);
     Object.assign(strip.style,{position:'fixed',top:'0',left:'0',width:'720px',zIndex:'9999'});
     const book=strip.lastElementChild;
     for(let i=0;i<64;i++)strip.append(book.cloneNode(true));
     document.body.append(strip);
     try{
       return [...strip.querySelectorAll('button')].every(button=>{
         button.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
         const box=button.getBoundingClientRect();
         return document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===button;
       });
     }finally{strip.remove();}
   });
   assert.ok(tabHitTargets,'Library, title and close buttons must remain clickable in a crowded tab strip');
   await page.screenshot({scale:'css',path:path.join(out,'reader-1440.png')});
   const geometry=await page.evaluate(()=>{const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};return {rail:rect('.rail'),toolbar:rect('.reader-heading'),footer:rect('.reader-status'),knowledge:rect('.reader-knowledge')};});
   await writeFile(path.join(out,'geometry.json'),JSON.stringify(geometry,null,2));
   assert.ok(Math.abs(geometry.rail.width-64)<1);assert.ok(Math.abs(geometry.toolbar.height-46)<1);assert.ok(Math.abs(geometry.footer.height-30)<1);assert.ok(Math.abs(geometry.knowledge.width-424)<1);
   assert.equal(await page.locator('.reader-heading h1').count(),0);assert.equal(await page.locator('.panel-divider').count(),0);
   const bar=page.locator('.ant-splitter-bar-dragger'),b=await bar.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+150);await page.mouse.down();await page.mouse.move(b.x-40,b.y+150,{steps:8});await page.mouse.up();
   await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
   assert.ok((await page.locator('.reader-knowledge').boundingBox()).width>450);
   await bar.hover();await page.locator('.ant-splitter-bar-collapse-bar').click();assert.equal(await page.getByRole('button',{name:'切换知识台'}).getAttribute('aria-expanded'),'false');await page.getByRole('button',{name:'切换知识台'}).click();
   evidence.push('approved 46px toolbar, 30px footer, 64px rail, actual AntD drag/collapse/restore');
   for(const width of [1291,1027,900,560]){
    await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,762),width);
    await page.locator('.reader-directory summary').click();await page.locator('.reader-outline').waitFor();await page.screenshot({scale:'css',path:path.join(out,'directory-'+width+'.png')});
    await page.getByLabel('搜索本书内容').fill('注意力');assert.ok(await page.locator('.reader-outline .outline-link').count()>0);await page.getByLabel('搜索本书内容').fill('');
    await page.locator('.chapter-list button').nth(2).click();assert.equal(await page.locator('.reader-directory').getAttribute('open'),null);
    await page.locator('.reader-directory summary').click();await page.keyboard.press('Escape');assert.equal(await page.locator('.reader-directory summary').evaluate(el=>el===document.activeElement),true);
    await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'分页阅读',exact:true}).click();await page.locator('.reader-more summary').click();
    const toolbar=await page.locator('.reader-heading').boundingBox();for(const button of await page.locator('.reader-heading>.icon-button,.reader-heading summary').all()){const r=await button.boundingBox();assert.ok(r.y>=toolbar.y&&r.y+r.height<=toolbar.y+toolbar.height);}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight));
    if(width<=980){await page.getByRole('button',{name:'切换知识台'}).click();await page.getByRole('dialog',{name:'知识台'}).waitFor();await page.keyboard.press('Escape');}
    await page.screenshot({scale:'css',path:path.join(out,'reader-'+width+'.png')});
   }
   evidence.push('1291/1027/900/560px directory popover search/jump/Escape, mode menu, knowledge drawer and no clipping');
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1291,762));
   await page.getByRole('button',{name:'全局搜索'}).click();
   await page.getByRole('textbox',{name:'搜索全部内容'}).fill('设计对照');
   await page.locator('.search-results>button').first().waitFor();
   assert.equal(await style('.search-dialog','border-top-left-radius'),'32px');
   assert.equal(await style('.search-dialog>label','padding-left'),'16px');
   await page.keyboard.press('Escape');
   await page.getByRole('button',{name:'设置资料库位置'}).click();
   await page.getByRole('heading',{name:'设置',exact:true}).waitFor();
   assert.equal(await style('.settings-view h1','font-size'),'32px');
   assert.equal(await style('.settings-grid>section','border-top-width'),'0px');
   await page.screenshot({scale:'css',path:path.join(out,'settings.png')});
   await page.getByRole('button',{name:'返回工作区',exact:true}).click();
   await page.locator('.rail nav').getByRole('button',{name:'页面',exact:true}).click();
   await page.getByRole('button',{name:'新建自由页面'}).first().click();
   await page.getByRole('textbox',{name:'页面标题'}).waitFor();
   assert.equal(await style('.page-title-input','font-size'),'32px');
   assert.equal(await style('.editor-canvas','box-shadow'),'none');
   await page.screenshot({scale:'css',path:path.join(out,'page-editor.png')});
   evidence.push('typography, grid spacing, dialog corners and flat surfaces across library, search, settings and editor');
   assert.deepEqual(errors,[]);await writeFile(path.join(out,'results.json'),JSON.stringify({evidence,errors},null,2));console.log(JSON.stringify({out,evidence}));
  }catch(error){await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(error),evidence,errors},null,2));console.error(out);await app.evaluate(({app})=>app.exit(1)).catch(()=>{});throw error;}
  finally{if(app.process().exitCode===null)await app.close();}
});
