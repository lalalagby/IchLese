import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {runNoteDesktopCheck} from './note-desktop-check.mjs';

await runNoteDesktopCheck('s4-t2',async({out,profile,library,app,page,open,select,read,errors})=>{
  const evidence=[];

   await select(4,8);await page.getByRole('button',{name:'写想法',exact:true}).click();
   const modal=()=>page.getByRole('dialog',{name:/写下此刻的想法|编辑这条想法/});
   await modal().getByLabel('想法内容').fill('取消的草稿');await modal().getByRole('button',{name:'取消',exact:true}).click();assert.equal((await read()).notes.length,0);
   await select(4,8);await page.getByRole('button',{name:'写想法',exact:true}).click();await modal().getByLabel('想法内容').fill('  主想法😀\n');await page.screenshot({path:path.join(out,'thought-dialog.png'),scale:'css',fullPage:true});
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await modal().getByText('请先保存或取消想法与回复草稿。',{exact:false}).waitFor();assert.equal(await modal().getByLabel('想法内容').inputValue(),'  主想法😀\n');
   await modal().getByLabel('想法内容').press('Control+Enter');await modal().waitFor({state:'hidden'});
   let saved=await read();assert.equal(saved.notes.length,1);assert.equal(saved.notes[0].marker,null);assert.equal(saved.notes[0].thoughts[0].text,'  主想法😀\n');const noteId=saved.notes[0].noteId,mainId=saved.notes[0].thoughts[0].thoughtId;
   await page.locator('.note-thought-cue').first().waitFor();assert.equal(await page.evaluate(()=>!!document.querySelector('.note-thought-cue')),true);evidence.push('cancel leaves no row; explicit Ctrl+Enter saves pure main text; native close retains draft');
   const reply=()=>page.getByRole('textbox',{name:'回复笔记',exact:true});
   await reply().fill('  第一条回复  ');
   await reply().evaluate(el=>{el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,isComposing:true}));});
   assert.equal((await read()).notes[0].thoughts.length,1);
   await reply().evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
   await reply().press('Enter');await page.locator('.knowledge-note-thought p').filter({hasText:'第一条回复'}).waitFor();
   await reply().fill('第一条回复');await page.getByRole('button',{name:'发送想法回复',exact:true}).click();
   await page.waitForFunction(()=>document.querySelectorAll('.knowledge-note-thought').length===3);
   saved=await read();assert.equal(saved.notes[0].thoughts[1].text,'第一条回复');assert.notEqual(saved.notes[0].thoughts[1].thoughtId,saved.notes[0].thoughts[2].thoughtId);
   evidence.push('IME composition does not submit; Enter/button append trimmed identical text with distinct identities');
   await page.locator('.knowledge-note-thought').nth(1).getByRole('button',{name:/编辑这条想法/}).focus();
   await page.locator('.knowledge-note-thought').nth(1).getByRole('button',{name:/编辑这条想法/}).click();
   await modal().getByLabel('想法内容').fill(' 编辑回复 ');await modal().getByRole('button',{name:'保存修改',exact:true}).click();await modal().waitFor({state:'hidden'});
   saved=await read();assert.equal(saved.notes[0].thoughts[1].text,' 编辑回复 ');assert.equal(saved.notes[0].thoughts[0].thoughtId,mainId);
   await page.locator('.knowledge-note-thought').first().getByRole('button',{name:/删除这条想法/}).focus();await page.locator('.knowledge-note-thought').first().getByRole('button',{name:/删除这条想法/}).click();
   await page.waitForFunction(()=>document.querySelectorAll('.knowledge-note-thought').length===2);
   saved=await read();assert.deepEqual(saved.notes[0].thoughts.map(t=>t.role),['reply','reply']);
   await page.locator('.knowledge-note-quote').click();await page.getByRole('button',{name:'写想法',exact:true}).click();
   await modal().getByLabel('想法内容').fill('新的主想法');await modal().getByRole('button',{name:'保存想法',exact:true}).click();await modal().waitFor({state:'hidden'});
   saved=await read();assert.notEqual(saved.notes[0].thoughts[0].thoughtId,mainId);assert.equal(saved.notes[0].thoughts[0].sequence,0);
   await page.getByRole('button',{name:'波浪线',exact:true}).click();saved=await read();assert.equal(saved.notes[0].marker.style,'wave');
   await page.waitForFunction(()=>!!document.querySelector('.note-thought-cue')&&CSS.highlights.has('note-wave-yellow'));
   await page.getByRole('button',{name:/选择标记颜色/}).click();await page.getByRole('menuitemradio',{name:'蓝色',exact:true}).click();await page.getByRole('button',{name:'波浪线',exact:true}).click();await page.getByRole('button',{name:'取消选区',exact:true}).click();await page.getByRole('tab',{name:'总览',exact:true}).click();await page.locator('.note-thought-cue').first().waitFor();await page.screenshot({path:path.join(out,'thought-marker.png'),scale:'css',fullPage:true});evidence.push('independent edit/delete and new main preserve replies; wave marker and thought cue coexist');

   assert.equal(await page.locator('.knowledge-note-thought p').first().evaluate(el=>getComputedStyle(el).fontSize),'12px');
   assert.equal(await page.locator('.knowledge-note-quote span').evaluate(el=>getComputedStyle(el).fontSize),'14px');
   assert.equal(await page.locator('.knowledge-thought-edit').first().evaluate(el=>getComputedStyle(el).opacity),'0');
   const cue=()=>page.locator('.note-thought-cue').first();
   await page.getByRole('button',{name:'阅读设置',exact:true}).click();await page.getByRole('slider',{name:'字号',exact:true}).focus();await page.keyboard.press('End');
   await page.waitForFunction(()=>{const range=[...CSS.highlights.get('note-wave-blue')][0],cue=document.querySelector('.note-thought-cue');return cue&&Math.abs(cue.getBoundingClientRect().top-range.getClientRects()[0].bottom-2)<1;});
   await page.keyboard.press('Home');for(let i=0;i<4;i++)await page.keyboard.press('ArrowRight');await page.getByRole('button',{name:'阅读设置',exact:true}).click();
   for(const mode of ['分页阅读','滚动阅读']){await page.locator('.reader-more summary').click();await page.getByRole('button',{name:mode,exact:true}).click();await page.locator('.reader-more summary').click();await cue().waitFor();}
   const viewports=[];
   for(const width of [1027,900,647,560,360,1291]){
    await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,762),width);await cue().waitFor();
    if(width<=980){await page.getByRole('button',{name:'切换知识台'}).click();await page.getByRole('dialog',{name:'知识台'}).waitFor();}
    await page.getByRole('tab',{name:'总览',exact:true}).click();await page.locator('.knowledge-note-thought').first().waitFor();
    const measured=await page.evaluate(()=>({width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth||document.documentElement.scrollHeight>innerHeight}));assert.equal(measured.overflow,false);viewports.push({requested:width,...measured});
    await page.screenshot({path:path.join(out,'thoughts-'+width+'.png'),scale:'css',fullPage:true});if(width<=980)await page.keyboard.press('Escape');
   }
   await writeFile(path.join(out,'viewports.json'),JSON.stringify(viewports,null,2));
   evidence.push('12px thought rows/14px quote; desktop focus controls; thought cue follows font size, modes and measured responsive widths');
   // A committed reply whose response is lost must clear the draft only after a real read.
   await app.evaluate(({ipcMain})=>{const handlers=ipcMain._invokeHandlers,original=handlers.get('notes:add-thought');handlers.set('notes:add-thought',async(...args)=>{handlers.set('notes:add-thought',original);const result=await original(...args);return result.ok?{ok:false,code:'io-failed'}:result;});});
   await reply().fill('响应丢失回复');await reply().press('Enter');await page.locator('.knowledge-note-thought p').filter({hasText:'响应丢失回复'}).waitFor();assert.equal(await reply().inputValue(),'');
   assert.equal((await read()).notes[0].thoughts.filter(t=>t.text==='响应丢失回复').length,1);evidence.push('lost committed reply response resolves with one identity and clears draft after confirmation');
   // Fail before SQL; draft remains editable only after explicit cancellation or frozen retry.
   await app.evaluate(({ipcMain})=>{const handlers=ipcMain._invokeHandlers,original=handlers.get('notes:update-thought');handlers.set('notes:update-thought',async()=>{handlers.set('notes:update-thought',original);return {ok:false,code:'io-failed'};});});
   await page.locator('.knowledge-note-thought').first().getByRole('button',{name:/编辑这条想法/}).focus();await page.locator('.knowledge-note-thought').first().getByRole('button',{name:/编辑这条想法/}).click();
   await modal().getByLabel('想法内容').fill('重试后保存');await modal().getByRole('button',{name:'保存修改',exact:true}).click();await modal().getByRole('button',{name:'核对并重试笔记保存'}).waitFor();
   assert.equal(await modal().getByLabel('想法内容').inputValue(),'重试后保存');assert.equal(await modal().getByLabel('想法内容').getAttribute('readonly'),'');
   await modal().getByRole('button',{name:'核对并重试笔记保存'}).click();await modal().waitFor({state:'hidden'});assert.equal((await read()).notes[0].thoughts[0].text,'重试后保存');
   evidence.push('failed edit retains frozen visible draft; explicit ordered retry saves and closes modal');
   await reply().fill('导航保护草稿');await page.getByRole('button',{name:'书库',exact:true}).click();await page.getByText('请先保存或取消想法与回复草稿。',{exact:false}).waitFor();assert.equal(await reply().inputValue(),'导航保护草稿');
   await page.getByRole('button',{name:'设置资料库位置',exact:true}).click();assert.equal(await page.getByRole('heading',{name:'管理你的资料库位置',exact:true}).count(),0);await reply().fill('');
   // Delay a reply in the real worker transport, then close.
   await app.evaluate(()=>{const {Worker}=process.getBuiltinModule('node:worker_threads'),original=Worker.prototype.postMessage;Worker.prototype.postMessage=function(message,...rest){if(message.command==='notes-add-thought'){Worker.prototype.postMessage=original;globalThis.releaseThought=()=>original.call(this,message,...rest);return;}return original.call(this,message,...rest);};});
   await reply().fill('关闭时保存');await reply().press('Enter');await page.waitForFunction(()=>document.querySelector('.reader-view').inert);
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
   const closing=app.waitForEvent('close');await app.evaluate(()=>globalThis.releaseThought());await closing;
   ({app,page}=await open());page.on('pageerror',e=>errors.push(e.message));await page.locator('.reader-content').waitFor();
   saved=await read();assert.equal(saved.notes[0].noteId,noteId);assert.equal(saved.notes[0].thoughts.at(-1).text,'关闭时保存');
   evidence.push('reply draft blocks navigation/location change; native close waits for reply transaction and restart preserves it');
   await page.getByRole('tab',{name:'总览',exact:true}).click();await page.locator('.knowledge-note-quote').click();
   await page.getByRole('button',{name:'移除标记',exact:true}).click();assert.equal((await read()).notes[0].marker,null);assert.equal(await page.evaluate(()=>!!document.querySelector('.note-thought-cue')),true);
   await page.locator('.knowledge-note-thought').first().getByRole('button',{name:/编辑这条想法/}).focus();await page.locator('.knowledge-note-thought').first().getByRole('button',{name:/编辑这条想法/}).click();await modal().getByLabel('想法内容').fill('　\n');await modal().getByRole('button',{name:'保存修改',exact:true}).click();await modal().waitFor({state:'hidden'});
   while((await read()).notes.length){const count=(await read()).notes[0].thoughts.length;await page.locator('.knowledge-note-thought').first().getByRole('button',{name:/删除这条想法/}).focus();await page.locator('.knowledge-note-thought').first().getByRole('button',{name:/删除这条想法/}).click();await page.waitForFunction(n=>document.querySelectorAll('.knowledge-note-thought').length<n,count);}
   assert.equal(await page.evaluate(()=>!!document.querySelector('.note-thought-cue')),false);evidence.push('clearing one thought removes only it; deleting final content releases pure-thought anchor and cue');

   await select(4,8);await page.getByRole('button',{name:'写想法',exact:true}).click();await modal().getByLabel('想法内容').fill('重启保留的主想法');await modal().getByRole('button',{name:'保存想法',exact:true}).click();await modal().waitFor({state:'hidden'});
   await app.evaluate(()=>{const {Worker}=process.getBuiltinModule('node:worker_threads'),original=Worker.prototype.postMessage;globalThis.thoughtSends=0;Worker.prototype.postMessage=function(message,...rest){if(message.command==='notes-add-thought'){globalThis.thoughtSends++;void this.terminate();return;}return original.call(this,message,...rest);};});
   await reply().fill('worker退出保留的草稿');await reply().press('Enter');
   await page.getByText('资料库进程已停止，未保存的输入仍保留在当前窗口。请记录后重新启动应用。',{exact:true}).waitFor();
   await page.waitForFunction(()=>!document.querySelector('.reader-view').inert);
   assert.equal(await reply().inputValue(),'worker退出保留的草稿');assert.equal(await app.evaluate(()=>globalThis.thoughtSends),1);
   await app.evaluate(({app})=>app.exit());({app,page}=await open());page.on('pageerror',e=>errors.push(e.message));await page.locator('.reader-content').waitFor();saved=await read();
   assert.equal(saved.notes[0].thoughts.length,1);assert.equal(saved.notes[0].thoughts[0].text,'重启保留的主想法');evidence.push('actual worker termination preserves visible unsaved reply without auto resend; restart reads only committed main');
   assert.deepEqual(errors,[]);await writeFile(path.join(out,'results.json'),JSON.stringify({evidence,errors,profile,library},null,2));console.log(JSON.stringify({out,evidence,errors}));
});
