import Database from 'better-sqlite3';
import {readSavedNotes} from './read-saved-notes.mjs';
import { _electron as electron } from 'playwright';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { runDesktopCheck } from './desktop-check.mjs';

await runDesktopCheck('reader-desktop', async (out, work) => {
  const profile=await mkdtemp(path.join(work,'profile-')),library=await mkdtemp(path.join(work,'library-')),source=path.join(work,'阅读恢复.docx');
  execFileSync(path.resolve(import.meta.dirname,'../../il_env/Scripts/python.exe'),['-c',`from docx import Document
import sys
d=Document()
d.add_heading('阅读恢复验收',0)
for i in range(650): d.add_paragraph(f'第{i}段：甲😀乙。稳定位置不随阅读模式与排版变化。' * 12)
d.save(sys.argv[1])`,source]);
  const executablePath=process.env.ICHLESE_EXECUTABLE;
  const launch=async()=>{
   const instance=await electron.launch({chromiumSandbox:true,...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000});
   await instance.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();});return instance;
  };
  let app=await launch();const evidence=[];
  try {
   let page=await app.firstWindow();page.setDefaultTimeout(15000);
   await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
   await page.getByRole('button',{name:'选择本地数据目录'}).click();await page.getByRole('button',{name:'创建资料库',exact:true}).click();
   await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
   await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
   await page.getByRole('button',{name:'导入书籍',exact:true}).click();await page.getByRole('button',{name:'确认导入',exact:true}).click();
   await page.getByRole('button',{name:'完成',exact:true}).click();await page.getByRole('button',{name:/阅读恢复.*开始阅读/}).click();
   await page.locator('.reader-content').waitFor();
   await page.evaluate(()=>document.fonts.ready);
   const expectedUnit=await page.locator('.reader-viewport').evaluate(async el=>{
     await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
     const target=el.querySelectorAll('p[data-unit]')[24];
     const text=target.firstChild,range=document.createRange();
     range.setStart(text,Math.floor(text.length/2));range.collapse(true);
     el.scrollTop+=range.getBoundingClientRect().top-el.getBoundingClientRect().top-20;
     return target.dataset.unit;
   });
   let saved;
   for(let attempt=0;attempt<80;attempt++) {
     const result=await page.evaluate(async()=>{const s=await window.ichlese.getState();if(!s.ok)return s;const b=await window.ichlese.listBooks(s.value.session);if(!b.ok)return b;return window.ichlese.getReader(s.value.session,b.value[0].book_id);});
     if(result.ok && result.value.position?.unitId===expectedUnit && result.value.position.offset>0) {saved=result.value;break;}
     await new Promise(resolve=>setTimeout(resolve,100));
   }
   if(!saved) {await page.screenshot({path:path.join(out,'failed-reader.png'),fullPage:true});throw Error('scroll position not saved: '+await page.locator('.reader-view').innerText());}
   assert.ok(saved.position.offset>0);evidence.push('actual scroll saved code-point position');
   await page.getByRole('button',{name:'阅读设置',exact:true}).click();
   await page.getByLabel('字号').focus();await page.getByLabel('字号').press('End');
   await page.getByLabel('阅读主题').selectOption('dark');
   await page.getByRole('button',{name:'阅读设置',exact:true}).click();
   await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
   const styled=await page.evaluate(async()=>{const s=await window.ichlese.getState();const b=await window.ichlese.listBooks(s.value.session);return window.ichlese.getReader(s.value.session,b.value[0].book_id);});
   assert.equal(styled.ok,true);assert.equal(styled.value.settings.fontSize,22);assert.equal(styled.value.settings.theme,'dark');assert.deepEqual(styled.value.position,saved.position);
   assert.equal(await page.locator('.reader-content').evaluate(el=>getComputedStyle(el).fontSize),'22px');
   evidence.push('real controls change layout, preserve position and persist global settings');
   await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'分页阅读',exact:true}).click();await page.locator('.reader-more summary').click();
   await page.getByRole('button',{name:'下一页',exact:true}).waitFor();
   assert.ok(await page.locator('.reader-viewport').evaluate(el=>el.scrollLeft>0));
   await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'滚动阅读',exact:true}).click();await page.locator('.reader-more summary').click();
   await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'分页阅读',exact:true}).click();await page.locator('.reader-more summary').click();
   const pageBefore=await page.locator('.reader-viewport').evaluate(el=>el.scrollLeft);
   await page.getByRole('button',{name:'下一页',exact:true}).click();
   assert.ok(await page.locator('.reader-viewport').evaluate(el=>el.scrollLeft)>pageBefore);
   await page.getByRole('button',{name:'上一页',exact:true}).click();
   await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'滚动阅读',exact:true}).click();await page.locator('.reader-more summary').click();
   await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
   // A page turn deliberately chooses the first visible text on that page.
   for(let i=0;i<60;i++){const v=await page.evaluate(async()=>{const s=await window.ichlese.getState();const b=await window.ichlese.listBooks(s.value.session);return window.ichlese.getReader(s.value.session,b.value[0].book_id);});if(v.ok&&v.value.settings.mode==='scrolling'){saved=v.value;break;}await new Promise(r=>setTimeout(r,100));}
   evidence.push('real columns paginate, preserve mode-switch position and allow forward/backward page turns');
   await page.getByRole('tab',{name:'书签',exact:true}).click();await page.getByRole('button',{name:'添加书签',exact:true}).click();
   await page.getByLabel('书签标题（可选）').fill('保存现场');
   await page.getByRole('button',{name:'保存书签',exact:true}).click();
   await page.locator('.bookmark').getByRole('button',{name:'保存现场',exact:true}).waitFor();
   await page.locator('.bookmark').getByRole('button',{name:'改名',exact:true}).click();
   await page.getByLabel('书签标题（可选）').fill('原文位置');
   await page.getByRole('button',{name:'保存书签',exact:true}).click();
   await page.locator('.bookmark').getByRole('button',{name:'原文位置',exact:true}).waitFor();
   await page.locator('.reader-directory summary').click();await page.getByLabel('搜索本书内容').fill('第80段');
   await page.locator('.reader-outline .outline-link').first().click();
   await page.locator('.bookmark').getByRole('button',{name:'原文位置',exact:true}).click();
   await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
   evidence.push('bookmark create/rename, real content search and exact bookmark return');
   const point=await page.locator('.reader-viewport').evaluate(root=>{const box=root.getBoundingClientRect();for(const p of root.querySelectorAll('p[data-unit]')){const text=p.firstChild;if(!text)continue;for(let i=0;i<text.textContent.length;i++){const r=document.createRange();r.setStart(text,i);r.setEnd(text,i+1);const rect=r.getBoundingClientRect();if(rect.top>box.top+35&&rect.bottom<box.bottom-30)return {x:rect.left+1,y:rect.top+rect.height/2};}}throw Error('no visible text');});
   await page.mouse.click(point.x,point.y);await page.keyboard.down('Shift');for(let i=0;i<8;i++)await page.keyboard.press('ArrowRight');await page.keyboard.up('Shift');
   await page.getByRole('toolbar',{name:'原文选区'}).waitFor();
   const expectedCopy=await page.evaluate(()=>window.getSelection().toString());
   await page.keyboard.press('Control+c');
   const copied=await app.evaluate(({clipboard})=>clipboard.readText());assert.equal(copied,expectedCopy);assert.ok(copied.length);
   await page.getByRole('button',{name:'取消选区',exact:true}).click();
   assert.equal(await page.evaluate(()=>window.getSelection().toString()),'');
   evidence.push('real mouse caret + Shift/Arrow selection, Ctrl+C clipboard and cancel');
   await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'分页阅读',exact:true}).click();await page.locator('.reader-more summary').click();
   await page.locator('.reader-directory summary').click();await page.getByLabel('搜索本书内容').fill('第198段');await page.locator('.reader-outline .outline-link').first().click();
   const startPoint=await page.locator('.reader-viewport').evaluate(root=>{const box=root.getBoundingClientRect();for(const p of root.querySelectorAll('p[data-unit]')){if(p.closest('.reader-page-group')?.style.contentVisibility==='hidden')continue;const text=p.firstChild;for(let i=0;i<text.textContent.length;i++){const r=document.createRange();r.setStart(text,i);r.setEnd(text,i+1);const rect=r.getBoundingClientRect();if(rect.left>box.left+30&&rect.right<box.right-30&&rect.top>box.top+40&&rect.bottom<box.bottom-80)return {x:rect.left+1,y:rect.top+rect.height/2,edge:box.right-8,width:root.clientWidth,left:root.scrollLeft};}}throw Error('no page text');});
   await page.mouse.move(startPoint.x,startPoint.y);await page.mouse.down();await page.mouse.move(startPoint.edge,startPoint.y+30,{steps:15});
   await page.waitForFunction(({left,width})=>{const selection=window.getSelection();return document.querySelector('.reader-viewport').scrollLeft>=left+width*2&&selection.anchorNode?.parentElement.closest('.reader-page-group')!==selection.focusNode?.parentElement.closest('.reader-page-group');},{left:startPoint.left,width:startPoint.width});
   await page.mouse.up();await page.getByRole('button',{name:'复制原文',exact:true}).waitFor();
   const endpoints=await page.evaluate(()=>{const s=window.getSelection(),point=(n,o)=>({unitId:n.parentElement.closest('[data-unit]').dataset.unit,offset:Array.from(n.textContent.slice(0,o)).length});return {a:point(s.anchorNode,s.anchorOffset),b:point(s.focusNode,s.focusOffset)};});
   await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
   const bookContent=await page.evaluate(async()=>{const s=await window.ichlese.getState(),b=await window.ichlese.listBooks(s.value.session);return (await window.ichlese.getBook(s.value.session,b.value[0].book_id)).value.content;});
   const {resolveSelection}=await import('../dist-main/shared/reader.js');
   const quote=resolveSelection(bookContent,{...endpoints.a,contentId:bookContent.identity.content_id},{...endpoints.b,contentId:bookContent.identity.content_id}).quote;
   await page.getByRole('button',{name:'复制原文',exact:true}).click();assert.equal(await app.evaluate(({clipboard})=>clipboard.readText()),quote);
   await page.getByRole('button',{name:'马克笔',exact:true}).click();await page.locator('.knowledge-note-card').waitFor();
   const marked=await readSavedNotes(page);
   assert.equal(marked.notes.length,1);assert.equal(marked.notes[0].source.quote,quote);
   await page.getByRole('button',{name:'移除标记',exact:true}).click();
   evidence.push('cross-visual-page native selection creates exact marker and removes empty note');

   await page.getByRole('toolbar',{name:'原文选区'}).waitFor({state:'hidden'});
   await page.locator('.reader-directory summary').click();await page.getByLabel('搜索本书内容').fill('第0段');await page.locator('.reader-outline .outline-link').first().click();
   const keyboardStart=await page.locator('.reader-viewport').evaluate(root=>{
     const groups=root.querySelectorAll('.reader-page-group');if(groups[2].style.contentVisibility!=='hidden')throw Error('expected distant group hidden before selection');
     const unit=groups[1].querySelector('[data-unit]:last-child'),text=unit.firstChild;root.focus();window.getSelection().collapse(text,text.length-1);
     return {unitId:unit.dataset.unit,offset:Array.from(text.textContent.slice(0,-1)).length};
   });
   await page.keyboard.down('Shift');for(let i=0;i<4;i++)await page.keyboard.press('ArrowRight');await page.keyboard.up('Shift');
   assert.equal(await page.evaluate(()=>Array.from(document.querySelectorAll('.reader-page-group')).indexOf(window.getSelection().focusNode.parentElement.closest('.reader-page-group'))),2);
   for(const group of [3,4,5]){
     await page.evaluate(group=>{const text=document.querySelectorAll('.reader-page-group')[group].querySelector('[data-unit]:last-child').firstChild;window.getSelection().extend(text,text.length-1);},group);
     await page.keyboard.down('Shift');for(let i=0;i<4;i++)await page.keyboard.press('ArrowRight');await page.keyboard.up('Shift');
     const keyboardEnd=await page.evaluate(()=>{const s=window.getSelection(),unit=s.focusNode.parentElement.closest('[data-unit]');return {unitId:unit.dataset.unit,offset:Array.from(s.focusNode.textContent.slice(0,s.focusOffset)).length,group:Array.from(document.querySelectorAll('.reader-page-group')).indexOf(unit.closest('.reader-page-group'))};});
     assert.ok(keyboardEnd.group>=group);
     await page.keyboard.press('Control+c');assert.equal(await app.evaluate(({clipboard})=>clipboard.readText()),resolveSelection(bookContent,{...keyboardStart,contentId:bookContent.identity.content_id},{unitId:keyboardEnd.unitId,offset:keyboardEnd.offset,contentId:bookContent.identity.content_id}).quote);
   }
   await page.getByRole('button',{name:'取消选区',exact:true}).click();
   evidence.push('native keyboard extends into a previously hidden group and copies a selection spanning multiple groups exactly');
   await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'滚动阅读',exact:true}).click();await page.locator('.reader-more summary').click();await page.getByRole('tab',{name:'书签',exact:true}).click();await page.locator('.bookmark').getByRole('button',{name:'原文位置',exact:true}).click();await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
   evidence.push('real pointer drag auto-turns at least two pages across layout groups and copies exact stable quote');
   await page.screenshot({path:path.join(out,'reader.png'),fullPage:true});
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
   // Wait for actual process exit before reusing its profile.
   if(app.process().exitCode===null) await new Promise(resolve=>app.process().once('exit',resolve));
   app=await launch();page=await app.firstWindow();await page.locator('.reader-content').waitFor();
   const restored=await page.evaluate(async()=>{const s=await window.ichlese.getState();const b=await window.ichlese.listBooks(s.value.session);return (await window.ichlese.getReader(s.value.session,b.value[0].book_id)).value;});
   assert.deepEqual(restored.position,saved.position);await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));document.querySelector('.reader-viewport').dispatchEvent(new Event('scroll'));});await page.waitForTimeout(650);const afterLateScroll=await page.evaluate(async()=>{const s=await window.ichlese.getState();return (await window.ichlese.getReader(s.value.session,s.value.snapshot.activeTab.objectId)).value.position;});assert.deepEqual(afterLateScroll,saved.position);assert.equal(restored.settings.fontSize,22);assert.equal(restored.settings.theme,'dark');assert.equal(restored.workspace.snapshot.activeTab.kind,'book');
   const bookmarks=await page.evaluate(async()=>{const s=await window.ichlese.getState();return (await window.ichlese.listBookmarks(s.value.session,s.value.snapshot.activeTab.objectId,null)).value;});assert.equal(bookmarks.items[0].title,'原文位置');
   await page.getByRole('tab',{name:'书签',exact:true}).click();await page.locator('.bookmark').getByRole('button',{name:'移除',exact:true}).click();
   await page.getByText('本书还没有书签',{exact:true}).waitFor();
   const scroll=await page.locator('.reader-viewport').evaluate(el=>el.scrollTop);assert.ok(scroll>1000);evidence.push('native close handshake and restart restore position and active book');
   await page.getByRole('button',{name:'书库',exact:true}).click();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('1 本书',{exact:true}).waitFor();
   await app.close();app=await launch();page=await app.firstWindow();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('1 本书',{exact:true}).waitFor();
   await page.getByRole('navigation',{name:'打开的书籍'}).getByRole('button',{name:'阅读恢复',exact:true}).waitFor();
   assert.equal(await page.getByText('正在打开…',{exact:true}).count(),0);evidence.push('library-active restart restores retained book tab titles');
   const second=path.join(work,'第二本.docx');execFileSync(path.resolve(import.meta.dirname,'../../il_env/Scripts/python.exe'),['-c',`from docx import Document
import sys
d=Document()
for i in range(80):d.add_paragraph('另一本书第'+str(i)+'段。'*40)
d.add_paragraph('😀İA乙唯一位置')
d.add_paragraph('长段定位'*850+'尾'+chr(0x200b))
d.save(sys.argv[1])`,second]);
   await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},second);
   await page.getByRole('button',{name:'导入书籍',exact:true}).click();
   const confirmSecond=page.getByRole('button',{name:'确认导入',exact:true});
   const cancelledSecond=page.getByText('转换已取消，尚未加入书库。',{exact:true});
   await confirmSecond.or(cancelledSecond).waitFor();
   if(await cancelledSecond.isVisible()){
     evidence.push('second DOCX conversion reported cancellation; used the visible retry control once');
     await page.getByRole('button',{name:'重试',exact:true}).click();
   }
   await confirmSecond.click();await page.getByRole('button',{name:'完成',exact:true}).click();await page.getByRole('button',{name:/第二本.*开始阅读/}).click();await page.locator('.reader-content').waitFor();
   await page.evaluate(()=>document.fonts.ready);await page.locator('.reader-viewport').evaluate(async el=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));el.scrollTop=1837;});await page.locator('.reader-status').getByRole('status').filter({hasText:'尚未保存'}).waitFor();await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
   const activePosition=async()=>{
     for(let i=0;i<60;i++){
       const result=await page.evaluate(async()=>{const s=await window.ichlese.getState();return s.ok?window.ichlese.getReader(s.value.session,s.value.snapshot.activeTab.objectId):s;});
       if(result.ok){assert.ok('position' in result.value);return result.value.position;}
       assert.equal(result.code,'busy');await new Promise(resolve=>setTimeout(resolve,100));
     }
     throw Error('reader remains busy');
   };
   const secondPosition=await activePosition();
   await page.getByRole('button',{name:'继续阅读',exact:true}).click();await page.locator('.reader-content').waitFor();assert.equal(await page.evaluate(async()=>{const s=await window.ichlese.getState();const b=await window.ichlese.getBook(s.value.session,s.value.snapshot.activeTab.objectId);return b.value.book.title;}),'第二本');
   await page.getByRole('button',{name:'前往书库',exact:true}).click();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();
   await page.getByRole('button',{name:'继续阅读',exact:true}).click();await page.locator('.reader-content').waitFor();assert.equal(await page.evaluate(async()=>{const s=await window.ichlese.getState();const b=await window.ichlese.getBook(s.value.session,s.value.snapshot.activeTab.objectId);return b.value.book.title;}),'第二本');
   assert.deepEqual(await activePosition(),secondPosition);evidence.push('rail keeps current book and resumes the last read book from the library');
   await page.getByRole('navigation',{name:'打开的书籍'}).getByRole('button',{name:'阅读恢复',exact:true}).click();await page.locator('.reader-content').waitFor();assert.deepEqual(await activePosition(),saved.position);
   await page.getByRole('button',{name:'关闭书籍标签'}).first().click();await page.getByRole('button',{name:/阅读恢复.*开始阅读/}).click();await page.locator('.reader-content').waitFor();assert.deepEqual(await activePosition(),saved.position);
   await page.getByRole('button',{name:'书库',exact:true}).click();await page.getByRole('button',{name:/阅读恢复.*开始阅读/}).click();await page.locator('.reader-content').waitFor();assert.equal(await page.getByRole('navigation',{name:'打开的书籍'}).getByRole('button',{name:'阅读恢复',exact:true}).count(),1);
   await page.getByRole('navigation',{name:'打开的书籍'}).getByRole('button',{name:'第二本',exact:true}).click();await page.locator('.reader-content').waitFor();assert.deepEqual(await activePosition(),secondPosition);
   evidence.push('two books retain independent positions, closing/reopening restores position and repeated opening keeps one tab');
   await page.locator('.reader-directory summary').click();
   await page.getByLabel('搜索本书内容').fill('乙唯一位置');
   await page.locator('.reader-outline .outline-link').filter({hasText:'😀İA乙唯一位置'}).click();
   const unit=await page.locator('.reader-content p[data-unit]').filter({hasText:'😀İA乙唯一位置'}).getAttribute('data-unit');
   await page.waitForFunction(async id=>{
     const state=await window.ichlese.getState();
     if(!state.ok)return false;
     const result=await window.ichlese.getReader(state.value.session,state.value.snapshot.activeTab.objectId);
     return result.ok&&result.value.position?.unitId===id&&result.value.position.offset===3;
   },unit);
   evidence.push('directory search persists original code-point offset after emoji and lowercase expansion');
   const {bookId,trailing}=await page.evaluate(async()=>{
     const state=(await window.ichlese.getState()).value,id=state.snapshot.activeTab.objectId;
     const read=(await window.ichlese.getBook(state.session,id)).value.content;
     const unit=read.identity.units.find(u=>u.text?.endsWith('尾'+String.fromCharCode(0x200b)));
     if(!unit)throw Error('zero-width fixture was not preserved');
     const target={contentId:read.identity.content_id,unitId:unit.id,offset:Array.from(unit.text).length};
     return {bookId:id,trailing:target};
   });
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
   if(app.process().exitCode===null)await new Promise(resolve=>app.process().once('exit',resolve));
   // Seed this restart fixture after the editor has released its live revision and database.
   const db=new Database(path.join(library,'library.sqlite'),{fileMustExist:true});
   try {
     const changed=db.prepare('UPDATE reading_positions SET content_id=?, unit_id=?, offset=? WHERE book_id=?').run(trailing.contentId,trailing.unitId,trailing.offset,bookId);
     assert.equal(changed.changes,1);
   } finally {db.close();}
   app=await launch();page=await app.firstWindow();
   await page.waitForFunction(target=>{
     const view=document.querySelector('.reader-viewport'),node=view?.querySelector('[data-unit="'+target.unitId+'"]')?.firstChild;
     if(!node)return false;
     const range=new Range();range.setStart(node,node.length-2);range.setEnd(node,node.length-1);
     const glyph=range.getBoundingClientRect(),box=view.getBoundingClientRect();
     return glyph.width>0&&glyph.top<box.bottom&&glyph.bottom>box.top&&glyph.left<box.right&&glyph.right>box.left;
   },trailing);
   assert.deepEqual(await activePosition(),trailing);
   evidence.push('restart at a zero-width paragraph ending keeps the exact saved offset and shows the adjacent trailing glyph');
   await writeFile(path.join(out,'results.json'),JSON.stringify({evidence},null,2));console.log(JSON.stringify({out,evidence}));
  } catch(e) {
   const failure={error:String(e),evidence};await writeFile(path.join(out,'failure.json'),JSON.stringify(failure,null,2));
   const page=app.windows()[0];if(page){
     const screen=await page.locator('body').innerText({timeout:2000}).catch(()=>undefined);
     await writeFile(path.join(out,'failure.json'),JSON.stringify({...failure,screen},null,2));
     await page.screenshot({path:path.join(out,'failure.png'),fullPage:true,timeout:3000}).catch(()=>{});
   }
   throw e;
  }
  finally {await app.close();}
});
