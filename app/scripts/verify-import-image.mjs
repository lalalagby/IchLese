import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const out=path.resolve('artifacts','import-desktop-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const profile=await mkdtemp(path.join(out,'profile-')),library=await mkdtemp(path.join(out,'library-'));
execFileSync(path.resolve('../il_env/Scripts/python.exe'),['-c',`
import sys
from pathlib import Path
from PIL import Image
from docx import Document
root=Path(sys.argv[1])
Image.new('RGB',(160,90),'#315bd6').save(root/'sample.png')
doc=Document();doc.add_heading('图片回归',1);doc.add_paragraph('真实图片预览。');doc.add_picture(str(root/'sample.png'));doc.save(root/'structure_truth.docx')
`,out],{windowsHide:true});
const source=path.join(out,'structure_truth.docx');
const executablePath=process.env.ICHLESE_EXECUTABLE;
const launch=()=>electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000});
let app=await launch(); const evidence=[];
try {
 let page=await app.firstWindow(); page.setDefaultTimeout(30000);
 await page.getByRole('button',{name:'选择本地数据目录'}).waitFor();
 await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
 await page.getByRole('button',{name:'选择本地数据目录'}).click();
 await page.getByRole('button',{name:'创建资料库',exact:true}).click();
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
 await app.evaluate(() => {
  const {Worker}=process.getBuiltinModule('node:worker_threads');
  const original=Worker.prototype.postMessage;
  Worker.prototype.postMessage=function(message,...rest) {
   if(message.command==='image') {
    Worker.prototype.postMessage=original;
    queueMicrotask(()=>this.emit('message',{id:message.id,result:{ok:false,code:'io-failed'}}));
    return;
   }
   return original.call(this,message,...rest);
  };
 });
 await page.getByRole('button',{name:'导入书籍',exact:true}).click({timeout:4000});
 await page.getByRole('alert').waitFor();
 await page.getByRole('button',{name:'重试读取图片',exact:true}).click({timeout:3000});
 await page.getByAltText('文档图片').waitFor();
 assert.equal(await page.getByAltText('文档图片').evaluate(img=>img.complete && img.naturalWidth>0),true);
 evidence.push('transient image IPC failure retries same preview and renders actual pixels');
 const before=await page.evaluate(async()=>{const s=await window.ichlese.getState();return window.ichlese.listBooks(s.value.session);});
 assert.deepEqual(before.value,[]);
 await page.getByRole('button',{name:'确认导入',exact:true}).click();
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('1 本书',{exact:true}).waitFor();
 await page.getByRole('button',{name:'完成',exact:true}).click();
 await page.getByRole('button',{name:/structure_truth/}).click();
 await page.getByRole('region',{name:'阅读工作台'}).waitFor();
 assert.equal(await page.getByAltText('书籍图片').evaluate(img=>img.complete&&img.naturalWidth>0),true);
 evidence.push('real DOCX preview, explicit confirmation, stored content');
 await page.screenshot({path:path.join(out,'content.png'),fullPage:true});
 await app.close(); app=await launch(); page=await app.firstWindow();
 await page.getByRole('region',{name:'阅读工作台'}).waitFor();
 evidence.push('packaged or development restart restores imported book');
 await writeFile(path.join(out,'results.json'),JSON.stringify({evidence},null,2));
 console.log(JSON.stringify({out,evidence}));
} catch(e) {await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(e),evidence},null,2)); throw e;}
finally {await app.close();}
