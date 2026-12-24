import {_electron as electron} from 'playwright';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import {runDesktopCheck} from './desktop-check.mjs';

const root=path.resolve(import.meta.dirname,'..');
const corpus=path.resolve(root,'../prototype/v1d/corpus_data');
await runDesktopCheck('reader-pdf',async(out,work)=>{
  const profile=await mkdtemp(path.join(work,'profile-')),library=await mkdtemp(path.join(work,'library-'));
  execFileSync(path.resolve(root,'../il_env/Scripts/python.exe'),['-B',path.join(root,'converter/test_pdf_illustrations.py'),work]);
  let app,page;
  const evidence=[],errors=[],remote=[];
  const button=name=>page.getByRole('button',{name,exact:true});
  async function launch(){
    const executablePath=process.env.ICHLESE_EXECUTABLE;
    app=await electron.launch({executablePath,args:[...executablePath?[]:[root],'--user-data-dir='+profile],timeout:60000});
    page=await app.firstWindow();page.setDefaultTimeout(20000);
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    page.on('request',r=>{if(/^https?:/.test(r.url()))remote.push(r.url());});
  }
  async function choose(file){await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);}
  async function shelf(){await button('前往书库').click();await page.locator('.library-tools').waitFor();}
  async function preview(file){await choose(file);await button('导入书籍').click();}
  async function openConfirmed(name){
    await button('确认导入').click();await button('完成').click();await button(name+'，开始阅读').click();
  }
  async function mode(name){
    await page.locator('.reader-more summary').click();await button(name).click();await page.locator('.reader-more summary').click();
  }
  async function checkImage(selector){
    const img=page.locator(selector);await img.scrollIntoViewIfNeeded();
    await page.waitForFunction(selector=>{const img=document.querySelector(selector);return img?.complete&&img.src.startsWith('data:image/png')&&img.naturalWidth===64;},selector);
    assert.equal(await img.evaluate(el=>el.naturalHeight),48);
  }
  async function contentOrder(selector){
    const labels=await page.locator(selector).evaluateAll(nodes=>nodes.map(n=>n.tagName==='IMG'?'[image]':n.textContent));
    assert.deepEqual(labels,['First paragraph','[image]','Last paragraph small']);
  }
  try{
    await launch();await choose(library);await button('选择本地数据目录').click();await button('创建资料库').click();await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
    await preview(path.join(work,'text.pdf'));await openConfirmed('text');await page.locator('.reader-content').getByText('First paragraph').waitFor();
    assert.equal(await page.getByRole('button',{name:/查看 PDF 原版|查看图表来源/}).count(),0);await shelf();
    await preview(path.join(work,'small.pdf'));await checkImage('.content-preview img');
    await contentOrder('.content-preview article section > :is(p,img)');await openConfirmed('small');
    for(const name of ['滚动阅读','分页阅读']){
      await mode(name);await checkImage('.reader-content figure img');
      await contentOrder('.reader-content p[data-unit],.reader-content figure img');
      assert.equal(await page.getByRole('button',{name:/查看 PDF 原版|查看图表来源/}).count(),0);
      await page.screenshot({path:path.join(out,name+'.png')});
    }
    evidence.push('pure text reflows; preview, scrolling and paginated reading show actual illustration between the two paragraphs without a generic source action');
    await shelf();await preview(path.join(work,'scan.pdf'));await page.getByRole('alert').filter({hasText:'OCR'}).waitFor();assert.equal(await button('确认导入').count(),0);await button('关闭预览').click();
    await preview(path.join(work,'mixed.pdf'));await page.getByText(/按原版阅读，共 3 页/).waitFor();await openConfirmed('mixed');
    await page.getByText('原版第 1 页',{exact:true}).waitFor();await button('下一页').click();await page.getByText('原版第 2 页',{exact:true}).waitFor();await shelf();
    evidence.push('scan rejected before confirmation; mixed text and scan keeps all three original pages');
    for(const name of ['mixed_with_simple_table','flowchart']){
      await preview(path.join(corpus,name+'.pdf'));await page.locator('.content-preview table').first().waitFor();await openConfirmed(name);
      const mapButton=page.getByRole('button',{name:/查看图表来源/}).first();
      if(name==='mixed_with_simple_table'){await mapButton.focus();await mapButton.press('Enter');}else await mapButton.click();
      await page.getByText('原版已显示，蓝框为来源区域',{exact:true}).waitFor();
      const rect=()=>page.locator('.pdf-source').evaluate(el=>['left','top','width','height'].map(k=>parseFloat(el.style[k])));
      const before=await rect();assert.ok(before[2]>0&&before[3]>0);
      if(name==='mixed_with_simple_table'){await page.getByLabel('PDF 原版第 2 页').waitFor();assert.deepEqual(before,[110,122,392,150]);}
      await page.getByLabel('原版缩放').selectOption('1.5');await page.waitForFunction(w=>parseFloat(document.querySelector('.pdf-source').style.width)>w,before[2]);
      await page.screenshot({path:path.join(out,name+'.png')});await button('返回阅读').click();
      await page.waitForFunction(()=>document.activeElement?.classList.contains('pdf-table-source'));await shelf();
    }
    evidence.push('keyboard and mouse opened table and diagram source regions; page two table bbox matched [110,122,392,150], zoom and return focus verified');
    const legacy=process.env.ICHLESE_LEGACY_CONVERTER;
    if(legacy){
      await app.close();
      const source=path.join(work,'legacy.pdf'),id=randomUUID();
      const previous=JSON.parse(execFileSync(legacy,[],{input:JSON.stringify({input_path:source,book_id:id})+'\n',encoding:'utf8',windowsHide:true}));
      assert.equal(previous.content.layout,'original-pdf');
      const {LibraryStore}=await import('../dist-main/main/library/store.js');
      const db=LibraryStore.open(library),original_path='books/'+id+'/original.pdf';
      try{
        await mkdir(path.dirname(path.join(library,'resources',original_path)),{recursive:true});
        await copyFile(source,path.join(library,'resources',original_path));
        db.insertBook({book_id:id,title:'旧版图文书',format:'pdf',original_path,imported_at:new Date().toISOString(),fingerprint:createHash('sha256').update(await readFile(source)).digest('hex')},previous.content);
      }finally{db.close();}
      await launch();await button('旧版图文书，开始阅读').click();await page.getByText('原版第 1 页',{exact:true}).waitFor();
      await button('下一页').click();await page.getByText('原版第 2 页',{exact:true}).waitFor();await app.close();await launch();
      await page.getByText('原版第 2 页',{exact:true}).waitFor();
      await page.screenshot({path:path.join(out,'legacy-restart.png')});evidence.push('persisted legacy converter output opened as original pages; restart restored page two');
    }
    assert.deepEqual(remote,[]);assert.deepEqual(errors,[]);
    await writeFile(path.join(out,'results.json'),JSON.stringify({evidence,errors,remote,legacy:legacy??null},null,2));console.log(out);
  }catch(error){
    await writeFile(path.join(out,'failure.json'),JSON.stringify({error:String(error),evidence,errors,visible:await page?.locator('body').innerText().catch(()=>'')},null,2));throw error;
  }finally{if(app?.process().exitCode===null)await app.close();}
});
