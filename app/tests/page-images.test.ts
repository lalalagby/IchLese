import {test,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,statSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {notesFixture} from './notes-fixture.js';
import {PageImageService} from '../main/library/page-images.js';
import {LibraryStore} from '../main/library/store.js';
// These integration cases start several real Python decoder processes on Windows.
vi.setConfig({testTimeout:30000});
const python=process.platform==='win32'?path.resolve('../il_env/Scripts/python.exe'):'/workspace/il_env/bin/python';
function image(root:string,name='source.png',mode='RGBA'){const file=path.join(root,name);execFileSync(python,['-c',`from PIL import Image; Image.new('${mode}',(12,9)).save(${JSON.stringify(file)})`]);return file;}
function fixture(){const f=notesFixture(),pageId=randomUUID();f.store.createPage(0,pageId,{kind:'free'});return {...f,pageId,images:new PageImageService(f.root,f.store)};}
function request(staged:any){return {title:'图片',document:{format:1 as const,blocks:staged.map((s:any)=>({id:randomUUID(),type:'image' as const,resourceId:s.resourceId,alt:''}))},imageTokens:staged.map((s:any)=>s.token)};}
test('real decoder stages original bytes, publishes atomically, confirms old token and reopens',async()=>{
 const f=fixture(),source=image(f.root),original=readFileSync(source),s=await f.images.stage(f.pageId,source),target=request([s]),id=randomUUID(),revision=f.store.read().revision;
 expect(s.width).toBe(12);expect(s.preview).toMatch(/^data:image\/png;base64,/);expect(f.store.getPage(f.pageId).documentRevision).toBe(0);
 const saved=f.images.save(revision,f.pageId,0,id,target,'session');expect(saved.kind).toBe('saved');expect(await f.images.read(f.pageId,s.resourceId)).toMatch(/^data:image\/png;base64,/);
 expect(f.images.save(revision,f.pageId,0,id,target,'session').kind).toBe('confirmed');
 expect(()=>f.images.save(saved.state.workspace.revision,f.pageId,1,randomUUID(),target,'session')).toThrow('invalid-page-image');
 const without={...target,imageTokens:[]};expect(f.images.save(saved.state.workspace.revision,f.pageId,1,randomUUID(),without,'session').kind).toBe('unchanged');
 expect(readFileSync(path.join(f.root,'resources/page-images',f.pageId,s.resourceId+'.png'))).toEqual(original);
 f.store.close();const reopened=LibraryStore.open(f.root);expect(reopened.getPage(f.pageId).document.blocks).toEqual(target.document.blocks);reopened.close();
});
test('corrupt/APNG/foreign/excess tokens reject without partial rows; second resource SQL failure rolls back',async()=>{
 const f=fixture(),a=await f.images.stage(f.pageId,image(f.root)),b=await f.images.stage(f.pageId,image(f.root,'second.png','RGB')),target=request([a,b]),before=f.store.getPage(f.pageId);
 const probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;let calls=0;
 const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){if(this.source.startsWith('INSERT INTO page_images')&&++calls===2)throw Error('second-resource');return run.apply(this,args);});
 try{expect(()=>f.images.save(before.workspace.revision,f.pageId,0,randomUUID(),target,'s')).toThrow('second-resource');}finally{spy.mockRestore();probe.close();}
 expect(f.store.getPage(f.pageId)).toEqual(before);const db=new Database(path.join(f.root,'library.sqlite'));expect(db.prepare('SELECT count(*) AS n FROM page_images').get()).toEqual({n:0});db.close();
 expect(f.images.save(before.workspace.revision,f.pageId,0,randomUUID(),target,'s').kind).toBe('saved');
 writeFileSync(path.join(f.root,'bad.png'),'not an image');await expect(f.images.stage(f.pageId,path.join(f.root,'bad.png'))).rejects.toThrow();
 const apng=path.join(f.root,'animated.png');execFileSync(python,['-c',`from PIL import Image; a=Image.new('RGBA',(2,2)); a.save(${JSON.stringify(apng)},save_all=True,append_images=[Image.new('RGBA',(2,2),'red')],duration=10)`]);await expect(f.images.stage(f.pageId,apng)).rejects.toThrow();
 const other=randomUUID();f.store.createPage(f.store.read().revision,other,{kind:'free'});expect(()=>f.images.save(f.store.read().revision,other,0,randomUUID(),target,'s')).toThrow();f.store.close();
});

test('second file failure leaves no committed image rows and ordered retry uses identical resources',async()=>{
 const f=fixture(),a=await f.images.stage(f.pageId,image(f.root)),b=await f.images.stage(f.pageId,image(f.root,'second.png')),target=request([a,b]),before=f.store.getPage(f.pageId);
 const second=path.join(f.root,'.pending',b.token,'original'),bytes=readFileSync(second);writeFileSync(second,'damaged');
 expect(()=>f.images.save(before.workspace.revision,f.pageId,0,randomUUID(),target,'s')).toThrow();expect(f.store.getPage(f.pageId)).toEqual(before);
 writeFileSync(second,bytes);expect(f.images.save(before.workspace.revision,f.pageId,0,randomUUID(),target,'s').kind).toBe('saved');f.store.close();
});
test('real decoder cancellation completes before another stage, and cached preview never hides original corruption',async()=>{
 const f=fixture(),source=image(f.root),pending=f.images.stage(f.pageId,source);f.images.cancelActive();await expect(pending).rejects.toThrow('invalid-page-image');
 const a=await f.images.stage(f.pageId,source),target=request([a]);f.images.save(f.store.read().revision,f.pageId,0,randomUUID(),target,'s');
 writeFileSync(path.join(f.root,'resources/page-images',f.pageId,a.resourceId+'.png'),'damaged');await expect(f.images.read(f.pageId,a.resourceId)).rejects.toThrow('corrupt');f.images.close();f.store.close();
});
test('actual COMMIT response loss is confirmed from complete published snapshot without consuming tokens',async()=>{
 const f=fixture(),a=await f.images.stage(f.pageId,image(f.root)),target=request([a]),before=f.store.getPage(f.pageId),saveId=randomUUID();
 const probe=new Database(':memory:'),prototype=Object.getPrototypeOf(probe.prepare('SELECT 1')),run=prototype.run;let lost=false;
 const spy=vi.spyOn(prototype,'run').mockImplementation(function(this:{source:string},...args:unknown[]){const result=run.apply(this,args);if(this.source==='COMMIT'&&!lost){const check=new Database(path.join(f.root,'library.sqlite'),{readonly:true});try{if((check.prepare('SELECT document_revision AS r FROM note_pages WHERE page_id=?').get(f.pageId) as any).r===1){lost=true;throw Error('committed-response-lost');}}finally{check.close();}}return result;});
 try{expect(()=>f.images.save(before.workspace.revision,f.pageId,0,saveId,target,'s')).toThrow('committed-response-lost');}finally{spy.mockRestore();probe.close();}
 expect(lost).toBe(true);expect(f.store.getPage(f.pageId)).toMatchObject({documentRevision:1,lastSaveId:saveId});expect(f.images.save(before.workspace.revision,f.pageId,0,saveId,target,'s').kind).toBe('confirmed');f.store.close();
});

test('formal decoder keeps JPEG and high-bit PNG originals; lost capabilities cannot republish or prevent committed confirmation',async()=>{
 const f=fixture(),jpeg=await f.images.stage(f.pageId,image(f.root,'rgb.jpg','RGB'));expect(jpeg.mediaType).toBe('image/jpeg');const gray=await f.images.stage(f.pageId,image(f.root,'gray.png','I;16')),target=request([jpeg,gray]),saveId=randomUUID(),revision=f.store.read().revision;expect(gray.mediaType).toBe('image/png');f.images.save(revision,f.pageId,0,saveId,target,'s');f.images.close();const fresh=new PageImageService(f.root,f.store);expect(fresh.save(revision,f.pageId,0,saveId,target,'s').kind).toBe('confirmed');
 const other=await fresh.stage(f.pageId,image(f.root,'uncommitted.png'));fresh.close();const lost=new PageImageService(f.root,f.store);expect(()=>lost.save(f.store.read().revision,f.pageId,1,randomUUID(),request([other]),'s')).toThrow('invalid-page-image');f.store.close();
});
test('an existing conflicting destination is never overwritten and a matching placement can be retried',async()=>{
 const f=fixture(),a=await f.images.stage(f.pageId,image(f.root)),target=request([a]),before=f.store.getPage(f.pageId),directory=path.join(f.root,'resources/page-images',f.pageId);mkdirSync(directory,{recursive:true});const destination=path.join(directory,a.resourceId+'.png');writeFileSync(destination,'different');expect(()=>f.images.save(before.workspace.revision,f.pageId,0,randomUUID(),target,'s')).toThrow('corrupt');expect(readFileSync(destination,'utf8')).toBe('different');expect(f.store.getPage(f.pageId)).toEqual(before);writeFileSync(destination,readFileSync(path.join(f.root,'.pending',a.token,'original')));expect(f.images.save(before.workspace.revision,f.pageId,0,randomUUID(),target,'s').kind).toBe('saved');f.store.close();
});
