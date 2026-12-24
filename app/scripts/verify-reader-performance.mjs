import {prepareReaderWindow,checkReaderWindow} from './reader-window.mjs';
import {_electron as electron} from 'playwright';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const out=path.resolve('artifacts','reader-performance-'+new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(out,{recursive:true});
const profile=await mkdtemp(path.join(out,'profile-')),library=await mkdtemp(path.join(out,'library-'));
const executablePath=process.env.ICHLESE_EXECUTABLE,app=await electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000}),evidence=[];
try {
 const page=await app.firstWindow();page.setDefaultTimeout(120000);
 await app.evaluate(({BrowserWindow})=>{const window=BrowserWindow.getAllWindows()[0];window.setAlwaysOnTop(true);window.show();window.focus();});
 await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
 await page.getByRole('button',{name:'选择本地数据目录'}).click();await page.getByRole('button',{name:'创建资料库',exact:true}).click();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
 const source=path.resolve('../resources/v1g/gutenberg-jack-ballington-noimages.pdf');
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
 await page.getByRole('button',{name:'导入书籍',exact:true}).click();await page.getByRole('button',{name:'确认导入',exact:true}).click();await page.getByRole('button',{name:'完成',exact:true}).click();
 const restoredBeforeOpen=await prepareReaderWindow(app);
 const card=page.getByRole('button',{name:/gutenberg-jack-ballington-noimages.*开始阅读/});await card.evaluate(button=>button.addEventListener('click',()=>{window.readerOpenStarted=performance.now();},{once:true}));await card.click();await page.locator('.reader-content').waitFor();
 const openMs=await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(performance.now()-window.readerOpenStarted)))));
 await checkReaderWindow(app);
 await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'分页阅读',exact:true}).click();await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'下一页',exact:true}).waitFor();
 const cdp=process.env.ICHLESE_PROFILE_READER?await page.context().newCDPSession(page):null;if(cdp){await cdp.send('Profiler.enable');await cdp.send('Profiler.start');}
 if(process.env.ICHLESE_TRACE_READER)await app.evaluate(({contentTracing})=>contentTracing.startRecording({included_categories:['devtools.timeline','blink','cc','gpu']}));
 const measurements=[],idleFrames=[],restoredBeforeTurn=[];
 const measure=async()=>{
  // Compare two idle frames with the same interval after a real turn.
  idleFrames.push(await page.evaluate(()=>new Promise(resolve=>{
   const start=performance.now();
   requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(performance.now()-start)));
  })));
  const next=page.getByRole('button',{name:'下一页',exact:true});
  for(let i=0;i<15;i++){
   if(await prepareReaderWindow(app))restoredBeforeTurn.push(measurements.length);
   assert.equal(await next.isEnabled(),true);
   measurements.push(await next.evaluate(button=>new Promise(resolve=>{
    const view=document.querySelector('.reader-viewport'),before=view.scrollLeft;
    const visibility=document.visibilityState,focused=document.hasFocus(),start=performance.now();
    button.click();
    const handlerMs=performance.now()-start;
    let timerMs=null;
    const timer=setTimeout(()=>{timerMs=performance.now()-start;},0);
    requestAnimationFrame(()=>{
     const firstFrameMs=performance.now()-start;
     requestAnimationFrame(()=>{
      const paintMs=performance.now()-start;
      clearTimeout(timer);
      resolve({handlerMs,timerMs,firstFrameMs,paintMs,moved:view.scrollLeft>before,visibility,focused});
     });
    });
   })));
   await checkReaderWindow(app);
  }
 };
 await measure();
 await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
 const targets=await page.evaluate(async()=>{const s=await window.ichlese.getState();const c=(await window.ichlese.getBook(s.value.session,s.value.snapshot.activeTab.objectId)).value.content;return [.5,.8].map(f=>c.identity.units.slice(Math.floor(c.identity.units.length*f)).find(u=>u.text?.length>40).text);});
 for(const target of targets){await page.locator('.reader-directory summary').click();await page.getByLabel('搜索本书内容').fill(target);await page.locator('.reader-outline .outline-link').first().click();await measure();}
 if(process.env.ICHLESE_TRACE_READER)await app.evaluate(({contentTracing},file)=>contentTracing.stopRecording(file),path.join(out,'trace.json'));
 if(cdp){const profile=await cdp.send('Profiler.stop');await writeFile(path.join(out,'cpu-profile.json'),JSON.stringify(profile));}
 const turns=measurements.map(m=>m.paintMs);
 assert.ok(measurements.every(m=>m.moved),'every measured turn changes the visible page');
 assert.ok(measurements.every(m=>m.visibility==='visible'),'every measured turn is in a visible window');
 await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
 const content=await page.evaluate(async()=>{const s=await window.ichlese.getState();const c=(await window.ichlese.getBook(s.value.session,s.value.snapshot.activeTab.objectId)).value.content;return {pages:c.pageCount,units:c.identity.units.length,codePoints:c.identity.units.reduce((n,u)=>n+Array.from(u.text??'').length,0)};});
 const environment=await app.evaluate(({screen})=>({versions:process.versions,displays:screen.getAllDisplays().map(d=>({scaleFactor:d.scaleFactor,bounds:d.bounds}))}));
 const results={source,sourceBytes:(await readFile(source)).length,content,openMs,turnsMs:turns,restoredBeforeOpen,restoredBeforeTurn,idleFrames,measurements,maxTurnMs:Math.max(...turns),target:{openMs:2000,turnMs:100},package:executablePath??'development build',cpu:os.cpus()[0].model,memory:os.totalmem(),environment};
 await writeFile(path.join(out,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({out,content,openMs,maxTurnMs:results.maxTurnMs}));
 assert.ok(openMs<=2000,'real book opens within 2 seconds');assert.ok(results.maxTurnMs<=100,'page paints within 100ms');
}catch(e){await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(e),evidence},null,2));throw e;}finally{await app.close();}
