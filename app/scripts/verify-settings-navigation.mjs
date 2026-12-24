import {_electron as electron} from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {runDesktopCheck} from './desktop-check.mjs';

const root=path.resolve(import.meta.dirname,'..');
await runDesktopCheck('settings-navigation',async(out,work)=>{
  const library=await mkdtemp(path.join(work,'library-'));
  const profile=await mkdtemp(path.join(work,'profile-'));
  const executablePath=process.env.ICHLESE_EXECUTABLE;
  const app=await electron.launch({executablePath,args:[...(executablePath?[]:[root]),'--user-data-dir='+profile]});
  const steps=[],errors=[];
  try{
    const page=await app.firstWindow();
    page.on('pageerror',e=>errors.push(e.message));
    const button=name=>page.getByRole('button',{name,exact:true});
    const rail=page.locator('.rail nav');
    const views={'书库':'.library-content','阅读':'.reader-viewport','笔记':'.notes-view','页面':'.page-view','设置':'.settings-view'};
    async function check(label){
      await page.locator(views[label]).waitFor({state:'visible'});
      const active=rail.locator('[aria-current="page"]');
      await active.filter({hasText:label}).waitFor();
      const current=await active.allTextContents();
      steps.push({expected:label,current});
      assert.deepEqual(current,[label]);
      const colors=await active.evaluate(el=>[getComputedStyle(el).backgroundColor,getComputedStyle(el.parentElement.querySelector('button:not([aria-current])')).backgroundColor]);
      assert.notEqual(...colors);
    }
    async function choose(file){
      await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);
    }
    async function settings(){
      await rail.getByRole('button',{name:'设置资料库位置'}).press('Enter');
      await page.getByRole('heading',{name:'设置',exact:true}).waitFor();
      await page.mouse.move(350,100);
      await check('设置');
    }
    async function back(label){
      await button('返回工作区').click();
      await page.locator('.settings-view').waitFor({state:'hidden'});
      await check(label);
    }
    await choose(library);await button('选择本地数据目录').click();await button('创建资料库').click();
    await page.locator('.library-tools').waitFor();await check('书库');
    await settings();await page.screenshot({path:path.join(out,'settings.png')});await back('书库');
    await choose(path.resolve(root,'../prototype/v1d/corpus_data/mixed_with_simple_table.pdf'));
    await button('导入书籍').click();await button('确认导入').click();await button('完成').click();
    await button('mixed_with_simple_table，开始阅读').click();await page.locator('.reader-viewport').waitFor();
    await settings();await back('阅读');await page.locator('.reader-viewport').waitFor();
    await settings();
    for(const label of ['笔记','页面']){
      await rail.getByRole('button',{name:label}).click();
      await check(label);await settings();await back(label);
    }
    const destinations=[['前往书库','书库'],['继续阅读','阅读'],['笔记','笔记'],['页面','页面']];
    for(const [entry,origin] of destinations){
      for(const [exit,destination] of destinations){
        await rail.getByRole('button',{name:entry,exact:true}).click();
        await check(origin);await settings();
        await rail.getByRole('button',{name:exit,exact:true}).click();
        await check(destination);
      }
    }
    await page.screenshot({path:path.join(out,'workspace.png')});
    assert.deepEqual(errors,[]);
  }finally{
    await writeFile(path.join(out,'results.json'),JSON.stringify({steps,errors},null,2));
    await app.close();console.log(out);
  }
});
