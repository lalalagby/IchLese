import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {runNoteDesktopCheck} from './note-desktop-check.mjs';

await runNoteDesktopCheck('s4-t1',async({out,profile,library,app,page,open,select,read,errors})=>{
  const evidence=[],viewports=[];
   await select(8,4);await page.getByRole('button',{name:/选择标记颜色/}).click();await page.getByRole('menuitemradio',{name:'黄色',exact:true}).focus();await page.keyboard.press('Escape');assert.equal(await page.getByRole('menu',{name:'标记颜色'}).count(),0);assert.equal(await page.getByRole('button',{name:/选择标记颜色/}).evaluate(el=>el===document.activeElement),true);await page.getByRole('button',{name:/选择标记颜色/}).click();await page.getByRole('menuitemradio',{name:'绿色',exact:true}).click();await page.getByRole('button',{name:'马克笔',exact:true}).click();
   await page.locator('.knowledge-note-card').waitFor();
   let saved=await read();assert.equal(saved.notes.length,1);assert.equal(saved.notes[0].source.quote,'甲😀乙');assert.equal(saved.notes[0].marker.color,'green');
   assert.equal(await page.evaluate(()=>CSS.highlights.size),1);evidence.push('native reverse emoji selection creates real marker and highlight');
   await page.getByRole('button',{name:/选择标记颜色/}).click();await page.getByRole('menuitemradio',{name:'蓝色',exact:true}).click();
   await page.getByRole('button',{name:'波浪线',exact:true}).click();
   saved=await read();assert.deepEqual(saved.notes[0].marker,{style:'wave',color:'blue'});assert.equal(saved.lastMarkerColor,'blue');evidence.push('default color then marker replacement uses current revision');
   await page.getByRole('tab',{name:'总览',exact:true}).click();
   await page.locator('.knowledge-note-quote').click();assert.equal(await page.getByRole('tab',{name:'当前',exact:true}).getAttribute('aria-selected'),'true');
   await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();await page.screenshot({scale:'css',path:path.join(out,'notes-1291.png'),fullPage:true});
   assert.equal(await page.locator('.knowledge-note-quote span').evaluate(el=>getComputedStyle(el).fontSize),'14px');
   assert.equal(await page.getByRole('button',{name:'扩展为页面',exact:true}).first().isEnabled(),true);
   const checkHighlights=async()=>{await page.waitForFunction(()=>CSS.highlights.size===1&&[...CSS.highlights.values()].every(h=>[...h].every(r=>r.startContainer.isConnected&&r.endContainer.isConnected)));};
   for(const mode of ['分页阅读','滚动阅读']){await page.locator('.reader-more summary').click();await page.getByRole('button',{name:mode,exact:true}).click();await page.locator('.reader-more summary').click();await checkHighlights();}
   for(const width of [1027,900,647,560,360,1291]){
    await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,762),width);await checkHighlights();
    await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight);
    if(width<=980){await page.getByRole('button',{name:'切换知识台'}).click();await page.getByRole('dialog',{name:'知识台'}).waitFor();}
    viewports.push({requested:width,...await page.evaluate(()=>({width:innerWidth,height:innerHeight}))});
    await page.getByRole('tab',{name:'总览',exact:true}).click();await page.locator('.knowledge-note-card').waitFor();
    await page.screenshot({scale:'css',path:path.join(out,'responsive-'+width+'.png'),fullPage:true});
    if(width<=980)await page.keyboard.press('Escape');
   }
   evidence.push('mode switches and actual desktop widths recorded in viewports rebuild live highlight ranges; no page overflow');
   // Return a failure after a committed create; the renderer must resolve it by reading.
   await app.evaluate(({ipcMain})=>{const handlers=ipcMain._invokeHandlers,original=handlers.get('notes:create');handlers.set('notes:create',async(...args)=>{const result=await original(...args);return result.ok?{ok:false,code:'io-failed'}:result;});});
   await select(12,17);await page.getByRole('button',{name:'直线',exact:true}).click();
   saved=await read();assert.equal(saved.notes.length,2);evidence.push('post-commit lost response resolves without duplicate or false failure');
   await page.getByRole('tab',{name:'总览',exact:true}).click();await page.locator('.knowledge-note-card').first().hover();await page.locator('.knowledge-note-card').first().getByRole('button',{name:'删除读书笔记',exact:true}).click();
   await page.getByRole('dialog',{name:'删除读书笔记'}).getByRole('button',{name:'取消',exact:true}).click();assert.equal((await read()).notes.length,2);
   await page.locator('.knowledge-note-card').first().getByRole('button',{name:'删除读书笔记',exact:true}).click();await page.getByRole('button',{name:'确认删除',exact:true}).click();
   // A second first-page request can supersede the UI's queued refresh. Observe the UI before reading back.
   await page.waitForFunction(()=>document.querySelectorAll('.knowledge-note-card').length===1);
   await page.locator('.knowledge-note-quote').click();
   const marker=page.getByRole('button',{name:'马克笔',exact:true});
   await marker.waitFor();
   saved=await read();assert.equal(saved.notes.length,1);evidence.push('deletion cancel preserves note; confirmed delete is durable');
   await app.evaluate(()=>{const {Worker}=process.getBuiltinModule('node:worker_threads'),original=Worker.prototype.postMessage;Worker.prototype.postMessage=function(message,...rest){if(message.command==='notes-marker'){Worker.prototype.postMessage=original;globalThis.releaseNote=()=>original.call(this,message,...rest);return;}return original.call(this,message,...rest);};});
   await marker.click();
   await page.waitForFunction(()=>document.querySelector('.reader-view').inert);
   // The reader becomes inert before the main process necessarily submits the write.
   await app.evaluate(async()=>{
     for(let i=0;i<500;i++){
       if(typeof globalThis.releaseNote==='function')return;
       await new Promise(resolve=>setTimeout(resolve,20));
     }
     throw Error('Marker write did not reach the worker boundary');
   });
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());
   assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
   await app.evaluate(()=>globalThis.releaseNote());await app.waitForEvent('close');
   ({app,page}=await open());await page.locator('.reader-content').waitFor();
   saved=await read();assert.equal(saved.notes.length,1);assert.deepEqual(saved.notes[0].marker,{style:'highlight',color:'blue'});
   evidence.push('native close waits for pending marker write; restart observes committed result');
   const expected=saved.notes;
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await app.waitForEvent('close');
   ({app,page}=await open());await page.locator('.reader-content').waitFor();
   assert.deepEqual((await read()).notes,expected);assert.equal((await read()).lastMarkerColor,'blue');evidence.push('normal close handshake and restart preserve marker/default color');
   await page.getByRole('tab',{name:'总览',exact:true}).click();await page.locator('.knowledge-note-quote').click();
   await page.getByRole('button',{name:'移除标记',exact:true}).click();assert.equal((await read()).notes.length,0);evidence.push('removing final marker releases empty note');
   assert.deepEqual(errors,[]);
   await writeFile(path.join(out,'results.json'),JSON.stringify({evidence,errors,viewports,profile,library},null,2));console.log(JSON.stringify({out,evidence,errors,viewports}));
});
