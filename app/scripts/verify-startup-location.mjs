import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
const out=path.resolve('artifacts','startup-location-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
// An optional existing parent reproduces the host filesystem failure in a new isolated profile.
const profile=await mkdtemp(path.join(process.argv[2]??out,'pointer-check-'));
if(!process.argv[2])await mkdir(path.join(profile,'active-library.json'));
const library=await mkdtemp(path.join(out,'library-')),source=path.join(out,'启动位置验收.docx');
execFileSync(path.resolve('../il_env/Scripts/python.exe'),['-c',`from docx import Document
import sys
d=Document()
d.add_heading('启动位置验收',0)
for i in range(50): d.add_paragraph(f'第{i}段：启动位置失败不影响阅读和保存。' * 10)
d.save(sys.argv[1])`,source]);
const executablePath=process.env.ICHLESE_EXECUTABLE;
const launch=()=>electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000});
let app=await launch();const evidence=[];
async function open(mode){
 const page=await app.firstWindow();page.setDefaultTimeout(20000);
 await app.evaluate(({dialog},directory)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[directory]});},library);
 await page.getByRole('button',{name:'选择本地数据目录'}).click();
 await page.getByRole('button',{name:mode,exact:true}).click();
 await page.locator('.startup-warning').waitFor();
 assert.match(await page.locator('.startup-warning').innerText(),/下次启动请手动选择/);
 return page;
}
async function waitForBook(page){
 await page.locator('.workspace-tabs').getByRole('button',{name:'启动位置验收',exact:true}).and(page.locator('[aria-current="page"]')).waitFor();
 await page.locator('.reader-content').waitFor();
}
async function reader(page){
 return page.evaluate(async()=>{const s=await window.ichlese.getState();const b=await window.ichlese.listBooks(s.value.session);return window.ichlese.getReader(s.value.session,b.value[0].book_id);});
}
try{
 let page=await open('创建资料库');
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();evidence.push('failed pointer save opens valid library with persistent warning');
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},source);
 await page.getByRole('button',{name:'导入书籍',exact:true}).click();await page.getByRole('button',{name:'确认导入',exact:true}).click();
 await page.getByRole('button',{name:'完成',exact:true}).click();await page.getByRole('button',{name:/启动位置验收.*开始阅读/}).click();
 await waitForBook(page);
 await page.getByRole('button',{name:'阅读设置',exact:true}).click();await page.getByLabel('阅读主题').selectOption('dark');
 await page.getByRole('button',{name:'阅读设置',exact:true}).click();
 await page.locator('.reader-status').getByRole('status').filter({hasText:'已保存'}).waitFor();
 let saved=await reader(page);assert.equal(saved.ok,true);assert.equal(saved.value.settings.theme,'dark');assert.equal(saved.value.workspace.startupLocationSaved,false);
 await page.getByRole('tab',{name:'书签',exact:true}).click();
 await page.getByRole('button',{name:'添加书签',exact:true}).click();await page.getByLabel('书签标题（可选）').fill('位置失败仍保存');
 await page.getByRole('button',{name:'保存书签',exact:true}).click();await page.locator('.bookmark').getByRole('button',{name:'位置失败仍保存',exact:true}).waitFor();
 assert.equal(await page.locator('.startup-warning').isVisible(),true);
 // innerHeight rounds fractional CSS pixels at non-integer desktop scaling.
 const visible=await page.locator('.reader-status').evaluate(el=>new Promise(resolve=>{
  const observer=new IntersectionObserver(([entry])=>{
   observer.disconnect();
   resolve(entry.boundingClientRect.height>0&&entry.intersectionRatio===1);
  },{threshold:1});
  observer.observe(el);
 }));
 assert.equal(visible,true,'entire reader status must fit in the viewport');
 await page.screenshot({path:path.join(out,'reader-warning.png')});evidence.push('import, reader settings and bookmark save succeed without hiding warning or clipping reader status');
 const closed=app.waitForEvent('close');await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await closed;
 app=await launch();page=await open('打开资料库');await waitForBook(page);
 saved=await reader(page);assert.equal(saved.ok,true);assert.equal(saved.value.settings.theme,'dark');assert.equal(saved.value.workspace.startupLocationSaved,false);
 await page.getByRole('tab',{name:'书签',exact:true}).click();
 await page.locator('.bookmark').getByRole('button',{name:'位置失败仍保存',exact:true}).waitFor();evidence.push('native close and restart/manual selection restore book, settings and bookmark with warning');
 await writeFile(path.join(out,'results.json'),JSON.stringify({profile,library,evidence},null,2));console.log(JSON.stringify({out,evidence}));
}catch(error){await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(error),evidence},null,2));throw error;}
finally{await app.evaluate(({app})=>app.exit()).catch(()=>{});}
