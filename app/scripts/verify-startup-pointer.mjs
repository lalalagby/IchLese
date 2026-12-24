import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const out=path.resolve('artifacts','startup-pointer-'+new Date().toISOString().replace(/[:.]/g,'-'));
await mkdir(out,{recursive:true});
const profile=await mkdtemp(path.join(process.env.APPDATA,'ichlese-pointer-desktop-'));
const libraries=[await mkdtemp(path.join(out,'first-')),await mkdtemp(path.join(out,'second-'))];
const executablePath=process.env.ICHLESE_EXECUTABLE;
const launch=()=>electron.launch({...executablePath?{executablePath}:{},args:[...executablePath?[]:['.'],'--user-data-dir='+profile],timeout:60000});
const evidence=[];
let app;
async function close(){const exited=app.waitForEvent('close');await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].close());await exited;app=undefined;}
async function ready(page,directory){
 await page.getByRole('heading',{name:'我的书库',exact:true}).waitFor();
 const state=await page.evaluate(()=>window.ichlese.getState());
 assert.equal(state.ok,true);assert.equal(state.value.kind,'ready');
 assert.equal(state.value.startupLocationSaved,true);assert.equal(state.value.directory,directory);
 assert.equal(await page.locator('.startup-warning').count(),0);
 assert.deepEqual(JSON.parse(await readFile(path.join(profile,'active-library.json'),'utf8')),{libraryId:state.value.libraryId,directory});
 return state.value;
}
try{
 for(const [index,directory] of libraries.entries()){
  app=await launch();let page=await app.firstWindow();page.setDefaultTimeout(30000);
  if(index){
   await page.getByRole('button',{name:'设置资料库位置',exact:true}).click();
   await page.getByRole('button',{name:'重新选择',exact:true}).click();
  }
  await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});},directory);
  await page.getByRole('button',{name:'选择本地数据目录'}).click();
  await page.getByRole('button',{name:'创建资料库',exact:true}).click();
  if(index)await page.getByRole('button',{name:'前往书库',exact:true}).click();
  const selected=await ready(page,directory);
  await close();
  app=await launch();page=await app.firstWindow();page.setDefaultTimeout(30000);
  const restored=await ready(page,directory);assert.equal(restored.libraryId,selected.libraryId);
  await page.screenshot({path:path.join(out,'restart-'+index+'.png')});
  evidence.push(index?'replacement and native restart remember the second library':'first write and native restart remember the first library');
  await close();
 }
 await writeFile(path.join(out,'results.json'),JSON.stringify({profile,actualProfile:realpathSync.native(profile),libraries,evidence},null,2));
 console.log(JSON.stringify({out,evidence}));
}finally{if(app)await app.close();}
