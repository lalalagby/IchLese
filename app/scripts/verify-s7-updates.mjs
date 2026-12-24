import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';

const executablePath = process.env.ICHLESE_EXECUTABLE;
assert.ok(executablePath && path.isAbsolute(executablePath));
const out = await mkdtemp(path.join(process.env.ICHLESE_EVIDENCE_DIR, 'updates-'));
const profile = path.join(out, 'profile'), library = path.join(out, '测试库');
await mkdir(profile);
await mkdir(library);
const report = { executablePath, checks: [], requests: [] };
const app = await electron.launch({executablePath, chromiumSandbox:true, args:['--user-data-dir='+profile]});
try {
 const page = await app.firstWindow();
 page.on('request', r => report.requests.push(r.url()));
 const actualProfile = await app.evaluate(({app}) => app.getPath('userData'));
 assert.equal(path.resolve(actualProfile), profile);
 await app.evaluate(({dialog}, dir) => { dialog.showOpenDialog=async()=>({canceled:false,filePaths:[dir]}); },library);
 await page.getByRole('button',{name:'选择本地数据目录'}).click();
 await page.getByRole('button',{name:'创建资料库',exact:true}).click();
 await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
 const diagram = await PDFDocument.load(await readFile('../prototype/v1d/corpus_data/block_diagram.pdf'));
 diagram.getPages()[0].drawLine({start:{x:60,y:40},end:{x:90,y:70}});
 const rejected = path.join(out, 'unattached-diagram-line.pdf');
 await writeFile(rejected, await diagram.save());
 await app.evaluate(({dialog}, file) => { dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]}); },rejected);
 await page.getByRole('button',{name:'导入书籍',exact:true}).click();
 await page.locator('.import-heading p').filter({hasText:/框图|非线性|表格/}).waitFor();
 report.rejected = await page.locator('.import-heading p').innerText();
 assert.equal(await page.getByRole('button',{name:'确认导入'}).count(),0);
 await page.getByRole('button',{name:'下一项'}).click();
 await page.getByRole('button',{name:'完成',exact:true}).click();
 await page.locator('.library-tools').getByText('0 本书',{exact:true}).waitFor();
 report.checks.push('nonlinear PDF refused before confirmation, zero books');

 // Observe only this isolated main process. The first click uses its real network boundary.
 const version = await app.evaluate(({app})=>app.getVersion());
 const beta = version.includes('-beta.');
 await app.evaluate(({shell}, beta) => {
  const request=globalThis.fetch;
  globalThis.updateProbe={calls:[],opens:[],fixture:false};
  globalThis.fetch=async(url,options)=>{
   const probe=globalThis.updateProbe;
   probe.calls.push(String(url));
   if(!probe.fixture)return request(url,options);
   const stable={tag_name:'v0.2.0',published_at:'2026-01-01T00:00:00Z',draft:false,prerelease:false};
   return Response.json(beta?[stable]:stable);
  };
  shell.openExternal=async url=>{globalThis.updateProbe.opens.push(url);};
 },beta);
 await page.getByRole('button',{name:'设置资料库位置'}).click();
 const section=page.locator('section').filter({has:page.getByRole('heading',{name:'应用更新'})}).last();
 const button=section.getByRole('button',{name:'检查更新'});
 await button.waitFor();
 assert.deepEqual(await app.evaluate(()=>globalThis.updateProbe.calls),[]);
 assert.equal(await section.getByRole('button',{name:'打开发布页'}).count(),0);
 await button.focus(); await page.keyboard.press('Enter');
 const open=section.getByRole('button',{name:'打开发布页'});
 await open.waitFor({timeout:18000});
 report.liveStatus=await section.getByRole('status').innerText();
 assert.match(report.liveStatus,/最新公开版本|无法获取公开版本/);
 assert.deepEqual(await app.evaluate(()=>globalThis.updateProbe.opens),[]);
 await app.evaluate(()=>{globalThis.updateProbe.fixture=true;});
 await button.focus(); await page.keyboard.press('Space');
 await section.getByRole('status').filter({hasText:'最新公开版本 v0.2.0'}).waitFor();
 report.fixtureStatus=await section.getByRole('status').innerText();
 assert.equal(report.fixtureStatus,'当前版本 '+version+'，最新公开版本 v0.2.0。');
 await page.keyboard.press('Tab');
 assert.equal(await open.evaluate(el=>el===document.activeElement),true);
 await page.keyboard.press('Enter');
 const probe=await app.evaluate(()=>globalThis.updateProbe);
 assert.deepEqual(probe.calls,Array(2).fill('https://api.github.com/repos/lalalagby/IchLese/releases'+(beta?'?per_page=100':'/latest')));
 assert.deepEqual(probe.opens,['https://github.com/lalalagby/IchLese/releases']);
 report.probe=probe;
 report.checks.push('real manual query and separately simulated release success, keyboard focus and fixed external-open target');
 const snapshot=await page.locator('.settings-view').ariaSnapshot();
 assert.ok(snapshot.includes('检查更新')&&snapshot.includes('打开发布页'));
 report.accessibilityTree=snapshot;
 await page.screenshot({path:path.join(out,'settings.png')});
 assert.deepEqual(report.requests.filter(u=>!u.startsWith('ichlese://bundle/')&&!u.startsWith('blob:ichlese://bundle/')),[]);
 report.passed=true;
} catch (e) {report.error=String(e.stack);throw e;}
finally { await writeFile(path.join(out,'results.json'),JSON.stringify(report,null,2)); await app.close(); console.log(out); }
