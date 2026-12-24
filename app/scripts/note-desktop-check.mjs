import {readSavedNotes} from './read-saved-notes.mjs';
import {_electron as electron} from 'playwright';
import {mkdtemp} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import { runDesktopCheck } from './desktop-check.mjs';

export function runNoteDesktopCheck(name, scenario) {
 return runDesktopCheck(name, async (out, work) => {
  const profile=await mkdtemp(path.join(work,'profile-')),library=await mkdtemp(path.join(work,'library-')),source=path.join(work,'标记验收.docx');
  execFileSync(path.resolve('../il_env/Scripts/python.exe'),['-c',`from docx import Document
import sys
d=Document()
d.add_heading('标记验收',1)
for i in range(45): d.add_paragraph(f'第{i}段：甲😀乙丙丁。稳定原文标记和知识台保存验证。' * 5)
d.save(sys.argv[1])`,source]);
  const executablePath=process.env.ICHLESE_EXECUTABLE;
  const launch=()=>electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000});
  let app, page;
  const open=async()=>{
    app=await launch();page=await app.firstWindow();page.setDefaultTimeout(15000);
    return {app,page};
  };
  await open();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const readOnce=()=>readSavedNotes(page);
  const read=async()=>{for(let i=0;i<100;i++){try{return await readOnce();}catch(e){if(!String(e).includes('busy'))throw e;await new Promise(r=>setTimeout(r,50));}}throw Error('read stayed busy');};
  const select=async(start,end)=>{await page.locator('.reader-content p[data-unit]').first().evaluate((el,[a,b])=>{const native=window.getSelection();native.removeAllRanges();native.setBaseAndExtent(el.firstChild,a,el.firstChild,b);},[start,end]);await page.getByRole('toolbar',{name:'原文选区'}).waitFor();};
  try {
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1291,762));
   await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
   await page.getByRole('button',{name:'选择本地数据目录'}).click();await page.getByRole('button',{name:'创建资料库',exact:true}).click();
   await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
   await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
   await page.getByRole('button',{name:'导入书籍',exact:true}).click();await page.getByRole('button',{name:'确认导入',exact:true}).click();
   await page.getByRole('button',{name:'完成',exact:true}).click();await page.getByRole('button',{name:/标记验收.*开始阅读/}).click();
   await page.locator('.reader-content').waitFor();await page.evaluate(()=>document.fonts.ready);
   await scenario({out,profile,library,app,page,open,select,read,errors});
  } catch(error){await page.screenshot({scale:'css',path:path.join(out,'failed.png'),fullPage:true}).catch(()=>{});console.error(out,error);await app.evaluate(({app})=>app.exit()).catch(()=>{});throw error;}
  finally{await app.close();}
});
}
