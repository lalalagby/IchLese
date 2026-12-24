import {_electron as electron} from 'playwright';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { runDesktopCheck } from './desktop-check.mjs';

await runDesktopCheck('reader-layout', async (out, work) => {
  const profile=await mkdtemp(path.join(work,'profile-')),library=await mkdtemp(path.join(work,'library-')),source=path.join(work,'排版边界.docx');
  execFileSync(path.resolve(import.meta.dirname,'../../il_env/Scripts/python.exe'),['-c',`from docx import Document
from docx.shared import Inches
from PIL import Image
import sys,os
image=os.path.join(os.path.dirname(sys.argv[1]),'tall.png')
Image.new('RGB',(600,1800),(40,100,180)).save(image)
d=Document();d.add_heading('第一章',1);d.add_paragraph('长段落甲😀乙。'*350)
for i in range(4):d.add_paragraph('连续列表'+str(i)+'文字。'*180,style='List Bullet')
d.add_picture(image,width=Inches(5));t=d.add_table(rows=65,cols=2)
for i,row in enumerate(t.rows):row.cells[0].text='第'+str(i)+'行';row.cells[1].text='表格内容'+str(i)
t=d.add_table(rows=1,cols=1);t.cell(0,0).text='超高单行内容。'*1500
d.add_heading('第二章',1);d.add_paragraph('末尾文字。');d.save(sys.argv[1])
d=Document();d.add_picture(image,width=Inches(5));d.add_picture(image,width=Inches(5));d.save(os.path.join(os.path.dirname(sys.argv[1]),'只有图片.docx'))
d=Document();d.add_heading('图片起点',1);d.add_picture(image,width=Inches(4))
for i in range(75):d.add_paragraph('正文段落 '+str(i)+'。'*80)
d.add_heading('表格终点',1);d.add_table(rows=1,cols=1).cell(0,0).paragraphs[0].add_run().add_picture(image,width=Inches(2))
d.save(os.path.join(os.path.dirname(sys.argv[1]),'按需插图.docx'))`,source]);
  const executablePath=process.env.ICHLESE_EXECUTABLE,app=await electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000}),evidence=[],errors=[];
  try {
   const page=await app.firstWindow();page.setDefaultTimeout(20000);
   page.on('pageerror',error=>{errors.push(String(error));appendFileSync(path.join(out,'events.log'),String(error)+'\n');});
   page.on('crash',()=>appendFileSync(path.join(out,'events.log'),'renderer crash\n'));
   page.on('console',message=>{if(message.type()==='error')appendFileSync(path.join(out,'events.log'),message.text()+'\n');});
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.on('render-process-gone',(_event,details)=>{globalThis.readerCrash=details;}));
   await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
   await page.getByRole('button',{name:'选择本地数据目录'}).click();await page.getByRole('button',{name:'创建资料库',exact:true}).click();await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
   const importBook=async(file,name)=>{await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);await page.getByRole('button',{name:'导入书籍',exact:true}).click();await page.getByRole('button',{name:'确认导入',exact:true}).click();await page.getByRole('button',{name:'完成',exact:true}).click();await page.getByRole('button',{name:new RegExp(name+'.*开始阅读')}).click();await page.locator('.reader-content').waitFor();};
   const readTypography=()=>page.locator('.reader-content').evaluate(element=>{
     const body=getComputedStyle(element),flow=getComputedStyle(element.querySelector('.reader-page-flow')??element);
     return {fontSize:parseFloat(body.fontSize),lineHeight:parseFloat(body.lineHeight),marginLeft:parseFloat(flow.paddingLeft),marginRight:parseFloat(flow.paddingRight),paddingTop:parseFloat(flow.paddingTop)};
   });
   const typography={margins:{},fontSizes:[],lineHeights:[]};
   await importBook(source,'排版边界');
   typography.scrolling=await readTypography();
   assert.deepEqual(typography.scrolling,{fontSize:16,lineHeight:28.8,marginLeft:34,marginRight:34,paddingTop:28});
   await page.locator('.reader-more summary').click();await page.getByRole('button',{name:'分页阅读',exact:true}).click();await page.locator('.reader-more summary').click();
   const originalSize=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getContentSize());
   for(const [w,h] of [[900,660],[1060,775],[900,775],originalSize]){
     await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(...size),[w,h]);
     await page.waitForFunction(([w,h])=>{
       const root=document.querySelector('.reader-viewport'),flows=[...document.querySelectorAll('.reader-page-flow')];
       return Math.abs(innerWidth-w)<=1&&Math.abs(innerHeight-h)<=1&&flows.length>0&&flows.every(flow=>Math.abs(flow.getBoundingClientRect().height-root.clientHeight)<=1);
     },[w,h]).catch(async error=>{
       const size=await page.evaluate(()=>({window:[innerWidth,innerHeight],viewport:document.querySelector('.reader-viewport').clientHeight,
         flows:[...document.querySelectorAll('.reader-page-flow')].map(f=>f.getBoundingClientRect().height)}));
       throw new Error(JSON.stringify({requested:[w,h],size}),{cause:error});
     });
   }
   typography.paginated=await readTypography();
   assert.deepEqual(typography.paginated,typography.scrolling);
   const geometry=await page.locator('.reader-viewport').evaluate(root=>{const box=root.getBoundingClientRect(),rows=[...root.querySelectorAll('tr')],image=root.querySelector('img').getBoundingClientRect(),cells=[...root.querySelectorAll('td>div')];return {pageWidth:root.clientWidth,pages:Math.ceil(root.scrollWidth/root.clientWidth),image:{width:image.width,height:image.height},viewport:{width:box.width,height:box.height},rowPages:rows.slice(0,65).map(r=>{const b=r.getBoundingClientRect();return {page:Math.floor((b.left-box.left+root.scrollLeft)/root.clientWidth),top:b.top-box.top,bottom:b.bottom-box.top};}),oversize:cells.map(c=>({height:c.clientHeight,scroll:c.scrollHeight})).filter(c=>c.scroll>c.height+1)};});
   assert.ok(geometry.pages>4);assert.ok(geometry.image.width<=geometry.viewport.width&&geometry.image.height<geometry.viewport.height);
   assert.ok(new Set(geometry.rowPages.map(r=>r.page)).size>1);assert.ok(geometry.rowPages.every(r=>r.top>=0&&r.bottom<=geometry.viewport.height+1));assert.ok(geometry.oversize.length>0);evidence.push('real long paragraph/list columns, scaled image, rows across pages, locally scrollable oversized row');
   const readState=()=>page.evaluate(async()=>{const s=await window.ichlese.getState();return (await window.ichlese.getReader(s.value.session,s.value.snapshot.activeTab.objectId)).value;});
   await page.getByRole('button',{name:'下一页',exact:true}).click();await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();const anchored=await readState();
   await page.getByRole('button',{name:'阅读设置',exact:true}).click();
   for(const font of ['bundled','system'])await page.getByLabel('阅读字体').selectOption(font);
   for(const [margin,expected] of Object.entries({narrow:18,standard:34,wide:60})){
     await page.getByLabel('页边距').selectOption(margin);
     const {marginLeft,marginRight}=await readTypography();
     assert.deepEqual([marginLeft,marginRight],[expected,expected]);
     typography.margins[margin]=[marginLeft,marginRight];
   }
   const fontSize=page.getByRole('slider',{name:'字号',exact:true});
   await fontSize.press('Home');
   for(let size=12;size<=22;size++){
     if(size>12)await fontSize.press('ArrowRight');
     const actual=(await readTypography()).fontSize;
     assert.equal(actual,size);
     typography.fontSizes.push(actual);
   }
   const lineHeight=page.getByRole('slider',{name:'行高',exact:true});
   for(const [key,expected] of [['Home',1],['End',2.2]]){
     await lineHeight.press(key);
     const actual=await readTypography();
     const ratio=actual.lineHeight/actual.fontSize;
     assert.ok(Math.abs(ratio-expected)<0.001);
     typography.lineHeights.push(ratio);
   }
   evidence.push('rendered reading defaults match in both modes, all 12–22px font sizes, 18/34/60px margins and 1–2.2 line-height endpoints');
   const contrast=[];for(const theme of ['eye','dark','light']){
     await page.getByLabel('阅读主题').selectOption(theme);
     const ratios=await page.evaluate(()=>{
       const luminance=color=>{const rgb=color.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>{const x=n/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
       return ['.reader-viewport','.reader-status','.reader-heading button','.reader-outline .outline-link'].map(selector=>{
         const element=document.querySelector(selector),foreground=getComputedStyle(element).color;let node=element,background;
         while(node){background=getComputedStyle(node).backgroundColor;if(background!=='rgba(0, 0, 0, 0)'&&background!=='transparent')break;node=node.parentElement;}
         const a=luminance(foreground),b=luminance(background??'rgb(255,255,255)');return {selector,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
       });
     });assert.ok(ratios.every(r=>r.ratio>=4.5));contrast.push({theme,ratios});
   }
   await page.getByRole('button',{name:'阅读设置',exact:true}).click();await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();assert.deepEqual((await readState()).position,anchored.position);
   const divider=await page.locator('.ant-splitter-bar-dragger').boundingBox();await page.mouse.move(divider.x+3,divider.y+60);await page.mouse.down();await page.mouse.move(divider.x-43,divider.y+60,{steps:8});await page.mouse.up();await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();assert.deepEqual((await readState()).position,anchored.position);assert.ok((await readState()).workspace.snapshot.readerPanels.knowledgeWidth>424);
   evidence.push('all layout controls, local font and pointer divider preserve stable position');
   for(const width of [900,560]){await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setSize(width,750),width);await page.locator('.reader-directory summary').click();await page.locator('.reader-outline').waitFor();await page.keyboard.press('Escape');assert.equal(await page.locator('.reader-directory summary').evaluate(el=>el===document.activeElement),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight),true);await page.screenshot({path:path.join(out,'width-'+width+'.png'),fullPage:true});}
   evidence.push('900px and 560px drawers, Escape focus return and no document overflow');
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1280,820));await page.getByRole('button',{name:'书库',exact:true}).click();await importBook(path.join(work,'只有图片.docx'),'只有图片');
   await page.getByRole('tab',{name:'书签',exact:true}).click();await page.getByText('本书无文字定位',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'添加书签',exact:true}).isDisabled(),true);assert.ok(await page.getByRole('button',{name:'下一页',exact:true}).isEnabled());await page.getByRole('button',{name:'下一页',exact:true}).click();assert.equal((await readState()).position,null);evidence.push('textless imported book remains viewable and paginated without invented position/bookmark');
   await page.getByRole('button',{name:'书库',exact:true}).click();await importBook(path.join(work,'按需插图.docx'),'按需插图');
   const switchMode=async name=>{await page.locator('.reader-more summary').click();await page.getByRole('button',{name,exact:true}).click();await page.locator('.reader-more summary').click();};
   const visitChapter=async name=>{await page.locator('.reader-directory summary').click();await page.locator('.chapter-list').getByRole('button',{name:new RegExp(name)}).click();};
   const assertImageWindow=async inTable=>{
     // Tall illustrations can flow to the page after their chapter heading.
     const image=page.locator(inTable?'.reader-content td img':'.reader-content figure img');
     if(await page.locator('.reader-viewport').getAttribute('data-mode')==='paginated'){
       for(let attempt=0;attempt<3;attempt++){
         await page.waitForFunction(table=>{
           const view=document.querySelector('.reader-viewport'),img=view.querySelector(table?'td img':'figure img');
           return img.getBoundingClientRect().left>=view.getBoundingClientRect().right||img.complete&&img.naturalWidth>0;
         },inTable);
         if(!await image.evaluate(img=>img.getBoundingClientRect().left>=img.closest('.reader-viewport').getBoundingClientRect().right))break;
         await page.getByRole('button',{name:'下一页',exact:true}).click();
       }
     }
     await page.waitForFunction(table=>{
     const figure=document.querySelector('.reader-content figure img'),cell=document.querySelector('.reader-content td img');
     const loaded=image=>image?.getAttribute('src')?.startsWith('data:image/png;base64,')&&image.complete&&image.naturalWidth===600;
     const released=image=>image&&!image.getAttribute('src')?.includes(';base64,');
     return table?loaded(cell)&&released(figure):loaded(figure)&&released(cell);
   },inTable);};
   for(const mode of ['滚动阅读','分页阅读']){
     await switchMode(mode);await visitChapter('图片起点');await assertImageWindow(false);
     await visitChapter('表格终点');await assertImageWindow(true);
     await visitChapter('图片起点');await assertImageWindow(false);
   }
   evidence.push('figure and table images load on viewport entry, release offscreen bytes and reload on return in both reading modes');
   await writeFile(path.join(out,'results.json'),JSON.stringify({evidence,geometry,contrast,typography},null,2));console.log(JSON.stringify({out,evidence}));
  }catch(e){const screen=await app.windows()[0]?.locator('body').innerText({timeout:3000}).catch(String);await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(e),evidence,errors,screen:screen?.slice(0,600)},null,2));await app.evaluate(({app})=>app.exit());throw e;}finally{await app.close();}
});
