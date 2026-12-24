import {_electron as electron} from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {runDesktopCheck} from './desktop-check.mjs';

const root=path.resolve(import.meta.dirname,'..');
await runDesktopCheck('application-appearance',async(out,work)=>{
  const [a,b,profile]=await Promise.all(['A-','B-','profile-'].map(prefix=>mkdtemp(path.join(work,prefix))));
  const evidence=[],errors=[];
  let app,page;
  const button=name=>page.getByRole('button',{name,exact:true});
  const css=(selector,prop)=>page.locator(selector).first().evaluate((el,k)=>getComputedStyle(el)[k],prop);
  async function launch(){
    const executablePath=process.env.ICHLESE_EXECUTABLE;
    app=await electron.launch({executablePath,args:[...(executablePath?[]:[root]),'--user-data-dir='+profile]});
    page=await app.firstWindow();page.setDefaultTimeout(12000);
    page.on('pageerror',e=>errors.push(e.message));
  }
  async function choose(file){
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);
  }
  async function settings(){
    await button('设置资料库位置').click();await page.getByRole('heading',{name:'应用外观'}).waitFor();
  }
  async function activate(dir,create){
    await choose(dir);await button('选择本地数据目录').click();await button(create?'创建资料库':'打开资料库').click();
    await button('设置资料库位置').waitFor({timeout:45000});
    assert.equal(await page.evaluate(async()=>(await window.ichlese.getState()).value.directory),dir);
    await settings();
  }
  async function checkApp(theme,font){
    assert.equal(await page.getByLabel('应用主题').inputValue(),theme);
    assert.equal(await page.getByLabel('界面字体').inputValue(),font);
    assert.equal(await css('.rail','backgroundColor'),{dark:'rgb(37, 45, 57)',eye:'rgb(237, 242, 230)',light:'rgb(255, 255, 255)'}[theme]);
    assert.equal((await css('.rail button','fontFamily')).includes('Noto Serif SC'),font==='bundled');
    const selected=page.locator('.rail [aria-current="page"]');
    const contrast=await selected.evaluate(el=>{
      function luminance(rgb){
        const channels=rgb.match(/\d+/g).slice(0,3).map(Number).map(n=>n/255)
          .map(s=>s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4);
        return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722;
      }
      const style=getComputedStyle(el),a=luminance(style.color),b=luminance(style.backgroundColor);
      return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
    });
    assert.ok(contrast>=4.5,'selected navigation text contrast '+contrast);
  }
  const reading=pageTheme=>page.getByRole('group',{name:'设置阅读主题'}).getByRole('button',{name:pageTheme,exact:true});
  async function readTheme(name){
    await page.waitForFunction(label=>[...document.querySelectorAll('[aria-label="设置阅读主题"] button')].some(el=>el.textContent===label&&el.getAttribute('aria-pressed')==='true'&&!el.disabled),name);
  }
  async function state(){
    return page.evaluate(async()=>{const s=(await window.ichlese.getState()).value;
      const r=await window.ichlese.getReader(s.session,s.snapshot.activeTab.objectId);
      if(!r.ok)throw Error(r.code);return {settings:r.value.settings,position:r.value.position};});
  }
  async function pdf(){
    await page.getByRole('button',{name:/查看图表来源/}).first().click();
    await page.getByText('原版已显示，蓝框为来源区域',{exact:true}).waitFor();
    const img=page.locator('.pdf-page canvas');
    assert.equal(await css('.pdf-page canvas','filter'),'none');
    const hash=createHash('sha256').update(await img.evaluate(el=>el.toDataURL())).digest('hex');
    await button('返回阅读').click();return hash;
  }
  try{
    await launch();await button('选择本地数据目录').waitFor();
    assert.equal(await css('body','backgroundColor'),'rgb(238, 241, 245)');
    // Corrupt fields must fall back independently, including values coercible to a valid key.
    for(const theme of [null, ['dark'], {}, 'eye']){
      for(const font of [false, ['bundled'], 'bundled']){
        await page.evaluate(v=>localStorage.setItem('ichlese.applicationAppearance',JSON.stringify(v)),{theme,font});
        await page.reload();await button('选择本地数据目录').waitFor();
        assert.deepEqual(await page.locator('html').evaluate(el=>[el.dataset.appTheme,el.dataset.appFont]),
          [theme==='eye'?'eye':'light',font==='bundled'?'bundled':'system']);
      }
    }
    await page.evaluate(()=>localStorage.removeItem('ichlese.applicationAppearance'));
    await page.reload();await button('选择本地数据目录').waitFor();
    evidence.push('independent fallback for 12 generated profile field combinations');
    await activate(a,true);await checkApp('light','system');
    await reading('护眼').click();await readTheme('护眼');
    await button('返回工作区').click();
    await choose(path.resolve(root,'../prototype/v1d/corpus_data/mixed_with_simple_table.pdf'));
    await button('导入书籍').click();await button('确认导入').click();await button('完成').click();
    await button('mixed_with_simple_table，开始阅读').click();await page.locator('.reader-content').waitFor();
    const original=await pdf();
    await settings();const saved=await state();
    await page.getByLabel('应用主题').selectOption('eye');await checkApp('eye','system');
    await page.getByLabel('界面字体').selectOption('bundled');await checkApp('eye','bundled');
    await page.getByLabel('应用主题').selectOption('dark');await checkApp('dark','bundled');
    await page.getByLabel('界面字体').focus();await page.keyboard.press('Shift+Tab');
    assert.equal(await page.getByLabel('应用主题').evaluate(el=>el.matches(':focus-visible')),true);
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(560,762));
    await page.waitForFunction(()=>innerWidth<=600);
    const width=await page.evaluate(()=>innerWidth);evidence.push({narrowViewport:width});
    for(const label of ['应用主题','界面字体']){
      const box=await page.getByLabel(label).boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);
    }
    await page.screenshot({path:path.join(out,'settings-560.png')});
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1291,762));
    await button('返回工作区').click();await page.locator('.reader-content').waitFor();
    assert.equal(await css('.reader-viewport','backgroundColor'),'rgb(231, 239, 223)');
    assert.equal(await css('.reader-heading','backgroundColor'),'rgb(37, 45, 57)');
    assert.equal(await pdf(),original);
    await settings();assert.deepEqual(await state(),saved);
    evidence.push({case:'A: independent reader appearance and position; identical original PDF pixels',saved,original});
    await button('重新选择').click();assert.equal(await css('body','backgroundColor'),'rgb(27, 34, 45)');
    await activate(b,true);await checkApp('dark','bundled');await readTheme('浅色');
    await reading('深色').click();await readTheme('深色');
    await app.close();await launch();await settings();await checkApp('dark','bundled');await readTheme('深色');
    assert.equal(await page.evaluate(async()=>(await window.ichlese.getState()).value.directory),b);
    evidence.push('B: profile appearance followed library switch and restart; B retained its own dark reading theme');
    await button('重新选择').click();await activate(a,false);await checkApp('dark','bundled');await readTheme('护眼');
    await app.close();await launch();await page.locator('.reader-content').waitFor();
    assert.deepEqual(await state(),saved);
    assert.equal((await css('.reader-content','fontFamily')).includes('Noto Serif SC'),saved.settings.font==='bundled');
    await settings();await checkApp('dark','bundled');await readTheme('护眼');
    evidence.push('A: switched back and restarted, same reader settings, font and position');
    await page.screenshot({path:path.join(out,'settings-A-restarted.png')});
    await button('前往书库').click();await page.locator('.library-content').waitFor();
    assert.equal(await css('.library-content','backgroundColor'),'rgb(27, 34, 45)');
    const rail=page.locator('.rail nav');
    await rail.getByRole('button',{name:'笔记'}).click();await page.locator('.notes-view').waitFor();
    assert.equal(await css('.notes-view','backgroundColor'),'rgb(27, 34, 45)');
    await rail.getByRole('button',{name:'页面'}).click();await page.locator('.page-view').waitFor();
    assert.equal(await css('.page-list','backgroundColor'),'rgb(27, 34, 45)');
    await page.locator('.page-list-header').getByRole('button',{name:'新建自由页面'}).click();await page.locator('.editor-canvas:visible').waitFor();
    assert.equal(await css('.editor-canvas:visible','backgroundColor'),'rgb(37, 45, 57)');
    assert.match(await css('.editor-canvas:visible','fontFamily'),/Noto Serif SC/);
    await button('全局搜索').click();await page.locator('.search-dialog').waitFor();
    assert.equal(await css('.search-dialog','backgroundColor'),'rgb(37, 45, 57)');
    await page.keyboard.press('Escape');await settings();
    evidence.push('dark library, notes, page editor and global search verified with rendered colors');

    const zip=path.join(work,'library.zip'),restored=await mkdtemp(path.join(work,'restored-'));
    await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath});},zip);
    await button('创建备份').click();await button('确认创建备份').click();
    await page.getByText(/完整备份已保存/).waitFor({timeout:90000});await button('完成').click();
    await page.getByLabel('应用主题').selectOption('eye');await page.getByLabel('界面字体').selectOption('system');
    await app.evaluate(({dialog},paths)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[paths.shift()]});},[zip,restored]);
    await button('恢复备份').click();await button('确认恢复备份').click();await button('打开恢复的资料库').click();
    await settings();await checkApp('eye','system');await readTheme('护眼');
    assert.equal(await page.evaluate(async()=>(await window.ichlese.getState()).value.directory),restored);
    evidence.push('restored backup of A retains library reading preferences and current profile appearance selected after backup');
    assert.deepEqual(errors,[]);
  }catch(error){
    if(page&&!page.isClosed())await writeFile(path.join(out,'failure.txt'),String(error)+'\n'+await page.locator('body').innerText());
    throw error;
  }finally{
    await writeFile(path.join(out,'results.json'),JSON.stringify({libraries:[a,b],profile,evidence,errors},null,2));
    await app?.close();console.log(out);
  }
});
