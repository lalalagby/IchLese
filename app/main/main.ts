import { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } from 'electron';
import { checkRelease, releasesPage } from './updates.js';
import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Prepared, ImportFile } from '../shared/content.js';
import type { Result, State, Ready } from '../shared/bridge.js';
protocol.registerSchemesAsPrivileged([{ scheme: 'ichlese', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.commandLine.appendSwitch('disable-background-networking');
const profile = app.commandLine.getSwitchValue('user-data-dir');
if (profile) app.setPath('userData', path.resolve(profile));
const here = path.dirname(fileURLToPath(import.meta.url));
let window: BrowserWindow;
let worker: Worker;
let nextId = 0;
let alive = true;
const pending = new Map<number, (value: Result<unknown>) => void>();
function call<T>(command: string, ...args: unknown[]): Promise<Result<T>> {
  if (!alive) return Promise.resolve({ ok: false, code: 'worker-failed' });
  return new Promise(resolve => {
    const id = ++nextId;
    pending.set(id, resolve as (value: Result<unknown>) => void);
    worker.postMessage({ id, command, args });
  });
}
let state: State = { kind: 'needs-directory' };
let selection: { id: string; directory: string } | undefined;
let busy = false;
let pageImageSelecting=false;
let latestSearchIntent=0,searchDocument=randomUUID();
let transferOperation:string|undefined;
let unsaved: { session: string; revision: number; snapshot: unknown; openedBookId?:string } | undefined;
let allowClose = false;
let closeRequest: string | undefined;
let closeWaiting = false;
let rendererResponsive=true;
let closeNotice=false;
async function reportUnresponsiveClose() {
  if(closeNotice)return;const cancelledId=closeRequest;closeNotice=true;closeRequest=undefined;closeWaiting=false;
  try{await dialog.showMessageBox(window,{type:'warning',title:'尚未确认保存',message:'阅读界面未响应，尚未确认保存。请返回等待界面恢复；强制结束进程可能丢失未保存内容。',buttons:['返回'],defaultId:0,cancelId:0});}
  finally{closeNotice=false;closeWaiting=false;closeRequest=undefined;if(cancelledId&&!window.isDestroyed())window.webContents.send('reader:close-cancelled',cancelledId);}
}
function requestClose() {
  if(closeNotice)return;
  closeWaiting=true;
  worker?.postMessage({id:0,command:'search-stop',args:[]});
  if(!rendererResponsive){void reportUnresponsiveClose();return;}
  if(window.webContents.mainFrame.url!=='ichlese://bundle/index.html'||window.webContents.isLoadingMainFrame())return;
  if(busy || closeRequest) return;
  closeRequest=randomUUID();
  window.webContents.send('reader:close-request',closeRequest);
}
const importFiles = new Map<string, { path: string; token?: string }>();
function acceptReady(value:Ready){if(state.kind!=='ready'||state.session===value.session&&state.libraryId===value.libraryId&&value.revision>=state.revision)state=value;}
function ready(result: Result<Ready>) { if (result.ok) state = result.value; return result; }
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.whenReady().then(async () => {
    worker = new Worker(new URL('./library/worker.js', import.meta.url), { workerData: { profile: app.getPath('userData'), version: app.getVersion() } });
    worker.on('message', ({ id, result }) => { pending.get(id)?.(result); pending.delete(id); });
    const failed = () => {
      alive = false;
      for (const resolve of pending.values()) resolve({ ok: false, code: 'worker-failed' });
      pending.clear();
      state = { kind: 'repair-required', code: 'worker-failed' };
      if (window && !window.isDestroyed()) window.webContents.send('library:failed');
    };
    worker.on('error', failed);
    worker.on('exit', failed);
    protocol.handle('ichlese', async request => {
      const url = new URL(request.url);
      if (url.host !== 'bundle') return new Response('', { status: 403 });
      const relative = decodeURIComponent(url.pathname).replace(/^\//, '');
      const root = path.resolve(here, '../../dist');
      const target = path.resolve(root, relative);
      if (!relative || path.relative(root, target).startsWith('..') || path.isAbsolute(path.relative(root, target))) return new Response('', { status: 403 });
      const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs':'text/javascript', '.wasm':'application/wasm', '.woff2':'font/woff2', '.css': 'text/css', '.png': 'image/png' };
      try { return new Response(await readFile(target), { headers: { 'Content-Type': mime[path.extname(target)] ?? 'application/octet-stream' } }); }
      catch { return new Response('', { status: 404 }); }
    });
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('ichlese://bundle/') && !details.url.startsWith('blob:ichlese://bundle/') && !details.url.startsWith('devtools://') }));
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    window = new BrowserWindow({ width: 1280, height: 820, minWidth: 560, minHeight: 460, title: 'IchLese', backgroundColor: '#f6f8fb', autoHideMenuBar: true,
      webPreferences: { preload: path.join(here, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.on('unresponsive',()=>{rendererResponsive=false;if(closeWaiting)void reportUnresponsiveClose();});
    window.on('responsive',()=>{rendererResponsive=true;});
    window.webContents.on('render-process-gone',()=>{rendererResponsive=false;if(closeWaiting)void reportUnresponsiveClose();});
    window.webContents.on('did-navigate',()=>{searchDocument=randomUUID();latestSearchIntent=0;worker.postMessage({id:0,command:'search-stop',args:[]});});
    window.webContents.on('did-finish-load',()=>{rendererResponsive=true;if(closeWaiting)requestClose();});
    window.on('close', event => {
      if (allowClose) return;
      event.preventDefault();
      requestClose();
    });
    function handle(name: string, action: (...args: unknown[]) => Promise<unknown>, interrupt = false) {
      ipcMain.handle(name, async (event, ...args) => {
        if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame
          || event.senderFrame.url !== 'ichlese://bundle/index.html') return { ok: false, code: 'invalid-sender' };
        if (interrupt) return action(...args);
        if(closeWaiting && !['reader:get','reader:save','library:get','library:save','notes:identity','notes:create','notes:marker','notes:delete','notes:color','notes:add-thought','notes:update-thought','pages:get','pages:save','pages:inspect'].includes(name)) return {ok:false,code:'busy'};
        if (transferOperation) return {ok:false,code:'busy'};
        if (busy) return { ok: false, code: 'busy' };
        busy = true;
        try { return await action(...args); }
        catch { return { ok: false, code: 'io-failed' }; }
        finally { busy = false;if(closeWaiting && !closeRequest) requestClose(); }
      });
    }
    function acceptTransfer(result:Result<import('../shared/transfers.js').TransferState>){
      if(result.ok&&result.value.phase!=='running'&&result.value.operationId===transferOperation){
        const value=result.value;
        if(value.phase==='succeeded'&&value.result.kind==='migrate'){state=value.result.workspace;selection=undefined;}
        if(value.phase==='succeeded'&&value.result.kind==='restore'){const restored=value.result.selection;selection={id:restored.selectionId,directory:restored.directory};}
        if(value.phase==='failed'&&value.code==='outcome-unknown')state={kind:'repair-required',code:'outcome-unknown'};
        transferOperation=undefined;
      }
      return result;
    }
    handle('transfer:choose',async kind=>{
      if(!['backup','restore','migrate'].includes(kind as string))return {ok:false,code:'invalid-command'};
      if(kind!=='restore'&&state.kind!=='ready')return {ok:false,code:'no-library'};
      let file:string|undefined,directory:string|undefined;
      if(kind==='backup'){
        const picked=await dialog.showSaveDialog(window,{title:'保存完整备份包',defaultPath:'IchLese-'+new Date().toISOString().slice(0,10)+'.zip',filters:[{name:'IchLese ZIP',extensions:['zip']}],properties:['dontAddToRecent']});
        if(picked.canceled||!picked.filePath)return {ok:true,value:null};file=picked.filePath;
      }else{
        if(kind==='restore'){const picked=await dialog.showOpenDialog(window,{title:'选择 IchLese 备份包',properties:['openFile','dontAddToRecent'],filters:[{name:'IchLese ZIP',extensions:['zip']}]});if(picked.canceled||!picked.filePaths.length)return {ok:true,value:null};file=picked.filePaths[0];}
        const picked=await dialog.showOpenDialog(window,{title:'选择新的空资料库目录',properties:['openDirectory','dontAddToRecent']});if(picked.canceled||!picked.filePaths.length)return {ok:true,value:null};directory=picked.filePaths[0];
      }
      return call('transfer-choose',kind,{file,directory});
    });    handle('transfer:start',async(operationId,selectionId,source)=>{
      if(busy&&operationId!==transferOperation)return {ok:false,code:'busy'};
      if(unsaved||importFiles.size||pageImageSelecting)return {ok:false,code:importFiles.size?'pending-import':'busy'};
      const result=await call<import('../shared/transfers.js').TransferState>('transfer-start',operationId,selectionId,source);
      if(result.ok&&result.value.phase==='running')transferOperation=result.value.operationId;
      return acceptTransfer(result);
    },true);
    handle('transfer:get',async operationId=>acceptTransfer(await call<import('../shared/transfers.js').TransferState>('transfer-get',operationId)),true);
    handle('transfer:cancel',async operationId=>call('transfer-cancel',operationId),true);
    handle('library:search-context',async()=>({ok:true,value:searchDocument}),true);
    ipcMain.on('library:search-intent',(event,id,intent,document)=>{
      if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||event.senderFrame.url!=='ichlese://bundle/index.html'||document!==searchDocument||!validSession(id)||!Number.isSafeInteger(intent)||intent<=latestSearchIntent)return;
      latestSearchIntent=intent;worker.postMessage({id:0,command:'search-intent',args:[intent]});
    });
    handle('library:search',async(id,query,cursor,intent,document)=>{
      if(document!==searchDocument)return {ok:false,code:'superseded'};
      if(!validSession(id))return {ok:false,code:'stale-session'};
      if((busy||closeWaiting||unsaved||transferOperation)&&!(query===''&&cursor===null))return {ok:false,code:'busy'};
      if(intent!==latestSearchIntent)return {ok:false,code:'superseded'};
      const result=await call('search-library',id,query,cursor,intent);
      return document===searchDocument?result:{ok:false,code:'superseded'};
    },true);
    handle('reader:close-complete',async (id,outcome)=>{
      if(!closeRequest || id!==closeRequest || !['saved','cancel'].includes(outcome as string)) return {ok:false,code:'invalid-command'};
      if(outcome==='cancel') {closeRequest=undefined;closeWaiting=false;return {ok:true,value:undefined};}
      if(busy||transferOperation) return {ok:false,code:'busy'};
      await closeWindow();return {ok:true,value:undefined};
    },true);
    for(const command of ['list','get','replies','anchors','bookmarks','identity','create','marker','delete','color','add-thought','update-thought'])handle('notes:'+command,async(id,...args)=>{
      if(!validSession(id))return {ok:false,code:'stale-session'};
      const result=await call<{workspace:Ready}|import('../shared/notes.js').CreateNoteResult|import('../shared/notes.js').NoteWrite|import('../shared/notes.js').MarkerColorState>('notes-'+command,id,...args);
      if(result.ok)acceptReady(('kind' in result.value&&result.value.kind==='created'?result.value.saved:result.value).workspace);
      return result;
    });
    handle('pages:stage-image',async(id,pageId)=>{
      if(!validSession(id))return {ok:false,code:'stale-session'};
      if(pageImageSelecting||closeWaiting||transferOperation)return {ok:false,code:'busy'};pageImageSelecting=true;
      try{const checked=await call('pages-get',id,pageId);if(!checked.ok)return checked;
        const picked=await dialog.showOpenDialog(window,{title:'选择图片',properties:['openFile'],filters:[{name:'PNG / JPEG',extensions:['png','jpg','jpeg']}]});
        if(picked.canceled||!picked.filePaths.length)return {ok:true,value:null};if(!validSession(id))return {ok:false,code:'stale-session'};
        const result=await call('pages-stage-image',id,pageId,picked.filePaths[0]);return validSession(id)?result:{ok:false,code:'stale-session'};
      }finally{pageImageSelecting=false;}
    },true);
    handle('pages:read-image',async(id,...args)=>validSession(id)?call('pages-read-image',id,...args):{ok:false,code:'stale-session'});
    for(const command of ['get','list','create','save','inspect','link','links'])handle('pages:'+command,async(id,...args)=>{
      if(!validSession(id))return {ok:false,code:'stale-session'};
      const result=await call<{workspace:Ready}|{state:{workspace:Ready}}>('pages-'+command,id,...args);
      if(result.ok)acceptReady('state' in result.value?result.value.state.workspace:result.value.workspace);
      return result;
    });
    handle('reader:settings',async id=>validSession(id)?call('reader-settings',id):{ok:false,code:'stale-session'});
    handle('reader:theme',async(id,revision,theme)=>{
      if(!validSession(id))return {ok:false,code:'stale-session'};
      const result=await call<{workspace:Ready}>('save-theme',id,revision,theme);
      if(result.ok)acceptReady(result.value.workspace);
      return result;
    });
    handle('library:change-cover',async(id,bookId,revision,action)=>{
      if(!validSession(id))return {ok:false,code:'stale-session'};
      if(typeof bookId!=='string'||!Number.isSafeInteger(revision)||(action!=='choose'&&action!=='reset'))return {ok:false,code:'invalid-command'};
      let source:string|null=null;
      if(action==='choose'){
        const picked=await dialog.showOpenDialog(window,{title:'选择书籍封面',properties:['openFile'],filters:[{name:'PNG / JPEG',extensions:['png','jpg','jpeg']}]});
        if(picked.canceled||!picked.filePaths.length)return {ok:true,value:null};
        if(closeWaiting||!validSession(id))return {ok:false,code:'busy'};
        source=picked.filePaths[0];
      }
      const result=await call<{workspace:Ready}>('change-book-cover',id,bookId,revision,source);
      if(result.ok)acceptReady(result.value.workspace);
      return result;
    });
    handle('library:cover',async(id,bookId,digest)=>{
      if(!validSession(id))return {ok:false,code:'stale-session'};
      if(closeWaiting||transferOperation)return {ok:false,code:'busy'};
      if(typeof bookId!=='string'||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest))return {ok:false,code:'invalid-command'};
      return call('book-cover',id,bookId,digest);
    },true);
    handle('reader:get',async (id,bookId)=>validSession(id) ? call('reader',id,bookId) : {ok:false,code:'stale-session'});
    handle('reader:original-pdf',async(id,bookId)=>validSession(id)?call('original-pdf',id,bookId):{ok:false,code:'stale-session'});
    for(const command of ['add-bookmark','rename-bookmark','remove-bookmark']) handle('reader:'+command,async(id,...args)=>{
      if(!validSession(id))return {ok:false,code:'stale-session'};
      const result=await call<import('../shared/reader.js').BookmarkWrite>(command,id,...args);
      if(result.ok)acceptReady(result.value.state.workspace);
      return result;
    });
    handle('reader:save',async (id,bookId,revision,changes,openedBookId)=>{
      if(!validSession(id)) return {ok:false,code:'stale-session'};
      const result=await call<import('../shared/reader.js').ReaderState>('save-reader',id,bookId,revision,changes,openedBookId);
      if(result.ok) acceptReady(result.value.workspace);
      return result;
    });
    // Network I/O must not hold the library/save queue while the user closes the window.
    let checking: ReturnType<typeof checkRelease> | undefined;
    handle('updates:check', () => checking ??= checkRelease(app.getVersion()).finally(() => { checking = undefined; }), true);
    handle('updates:open', async () => {
      try {
        await shell.openExternal(releasesPage);
        return { ok: true, value: null };
      } catch {
        return { ok: false, code: 'open-failed' };
      }
    }, true);
    handle('library:state' , async () => ({ ok: true, value: state }));
    handle('library:choose', async () => {
      if (unsaved) return { ok: false, code: 'unsaved-workspace' };
      if (importFiles.size) return { ok: false, code: 'pending-import' };
      const picked = await dialog.showOpenDialog(window, { title: '选择资料库目录', properties: ['openDirectory'] });
      if (picked.canceled || !picked.filePaths.length) return { ok: true, value: null };
      const inspected = await call<{ directory: string; kind: 'new-empty' | 'existing' }>('inspect', picked.filePaths[0]);
      if (!inspected.ok) return inspected;
      selection = { id: randomUUID(), directory: inspected.value.directory };
      return { ok: true, value: { selectionId: selection.id, ...inspected.value } };
    });
    handle('library:activate', async (id: unknown, mode: unknown) => {
      if (unsaved) return { ok: false, code: 'unsaved-workspace' };
      if (importFiles.size) return { ok: false, code: 'pending-import' };
      if (!selection || id !== selection.id || (mode !== 'create' && mode !== 'open')) return { ok: false, code: 'invalid-selection' };
      const result = await call<Ready>('activate', selection.directory, mode);
      if (!result.ok && result.code === 'upgrade-required') return ready(await confirmUpgrade(selection.directory) ?? result);
      return ready(result);
    });
    handle('library:retry', async () => {
      if (unsaved) return { ok: false, code: 'unsaved-workspace' };
      const result = await call<Ready>('retry');
      if (!result.ok && result.code === 'upgrade-required') return ready(await confirmUpgrade() ?? result);
      return ready(result);
    });
    function validSession(id: unknown) { return state.kind === 'ready' && id === state.session; }
    function registerImports(paths: string[]): Result<ImportFile[]> {
      const files = paths.map(file => { const id = randomUUID(); importFiles.set(id,{path:file}); return {id,name:path.basename(file)}; });
      return {ok:true,value:files};
    }
    handle('import:cancel-conversion', async id => validSession(id) ? call('cancel-conversion',id) : {ok:false,code:'stale-session'}, true);
    handle('import:choose', async id => {
      if (!validSession(id)) return {ok:false,code:'stale-session'};
      if (importFiles.size) return {ok:false,code:'pending-import'};
      const picked = await dialog.showOpenDialog(window, {title:'导入书籍',properties:['openFile','multiSelections'],filters:[{name:'DOCX / PDF / EPUB',extensions:['docx','pdf','epub']}]});
      return registerImports(picked.canceled ? [] : picked.filePaths);
    });
    handle('import:dropped', async files => {
      if (state.kind !== 'ready') return {ok:false,code:'no-library'};
      if (importFiles.size) return {ok:false,code:'pending-import'};
      if (!Array.isArray(files) || !files.length || files.some(file => typeof file !== 'string' || !path.isAbsolute(file))) return {ok:false,code:'invalid-selection'};
      return registerImports(files);
    });
    handle('import:prepare', async (sessionId,id) => {
      if (!validSession(sessionId)) return {ok:false,code:'stale-session'};
      const file = importFiles.get(id as string);
      if (!file) return {ok:false,code:'stale-preview'};
      const result = await call<Prepared>('prepare-import',sessionId,file.path);
      if (result.ok) {
        if (result.value.kind === 'preview') file.token = result.value.token;
        else importFiles.delete(id as string);
      }
      return result;
    });
    handle('import:confirm', async (sessionId,token) => {
      if (!validSession(sessionId)) return {ok:false,code:'stale-session'};
      const result = await call('confirm-import',sessionId,token);
      if (result.ok) for (const [id,file] of importFiles) if (file.token === token) importFiles.delete(id);
      return result;
    });
    handle('import:cancel', async (sessionId,id) => {
      if (!validSession(sessionId)) return {ok:false,code:'stale-session'};
      const file = importFiles.get(id as string);
      const result = await call('cancel-import',sessionId,file?.token ?? '');
      if (result.ok) importFiles.delete(id as string);
      return result;
    });
    for(const command of ['removed-books','retry-cleanup'])handle('library:'+command,async id=>
      validSession(id)?call(command,id):{ok:false,code:'stale-session'});
    handle('library:removal-impact',async(id,bookId)=>validSession(id)&&typeof bookId==='string'?
      call('removal-impact',id,bookId):{ok:false,code:'invalid-command'});
    handle('library:change-removal',async(id,bookId,revision,action)=>{
      if(!validSession(id))return {ok:false,code:'stale-session'};
      if(typeof bookId!=='string'||!Number.isSafeInteger(revision)||!['remove','restore','purge'].includes(String(action)))return {ok:false,code:'invalid-command'};
      const result=await call<{workspace:Ready;pending:number}>('change-removal',id,bookId,revision,action);
      if(result.ok)acceptReady(result.value.workspace);
      return result;
    });
    handle('library:books', async id => validSession(id) ? call('books',id) : {ok:false,code:'stale-session'});
    handle('library:book', async (id,bookId) => validSession(id) ? call('book',id,bookId) : {ok:false,code:'stale-session'});
    handle('library:image', async (id,objectId,ref,preview) => validSession(id) && typeof preview === 'boolean' ? call('image',id,objectId,ref,preview) : {ok:false,code:'stale-session'});
    handle('library:get', async (sessionId: unknown) => typeof sessionId === 'string' ? call<Ready>('get', sessionId) : { ok: false, code: 'invalid-session' });
    handle('library:save', async (sessionId: unknown, revision: unknown, snapshot: unknown, openedBookId:unknown) => {
      if (state.kind !== 'ready' || sessionId !== state.session || !Number.isSafeInteger(revision)) return { ok: false, code: 'stale-session' };
      if(openedBookId!==undefined&&typeof openedBookId!=='string')return {ok:false,code:'invalid-workspace'};
      const result = ready(await call<Ready>('save', sessionId, revision, snapshot,openedBookId));
      // Only well-formed local edits need closing protection.
      if (!result.ok && ['busy', 'io-failed', 'worker-failed'].includes(result.code)) unsaved = { session: sessionId as string, revision: revision as number, snapshot,openedBookId };
      if (result.ok) unsaved = undefined;
      return result;
    });
    const started = await call<State>('start');
    state = started.ok ? started.value : { kind: 'repair-required', code: started.code };
    await window.loadURL('ichlese://bundle/index.html');
  });
  app.on('window-all-closed', () => app.quit());
}
async function confirmUpgrade(directory?:string) {
  const info=await call<{directory:string;libraryId:string;sourceVersion:number;targetVersion:number}>('upgrade-info',directory);
  if(!info.ok)return info;
  const result = await dialog.showMessageBox(window,{type:'warning',title:'升级资料库',message:`此资料库将从格式 ${info.value.sourceVersion} 升级到格式 ${info.value.targetVersion}。升级前会保留数据库备份；旧版应用将不能打开升级后的资料库。`,detail:`目录：${info.value.directory}\n资料库身份：${info.value.libraryId}\n备份位置：${path.join(info.value.directory,'.pending')} 下本次升级目录内的 before-upgrade.sqlite`,buttons:['升级并打开','取消'],defaultId:1,cancelId:1});
  return result.response === 0 ? call<Ready>('activate',info.value.directory,'upgrade',info.value.libraryId) : null;
}
async function closeWindow() {
  const cancelledId=closeRequest;
  busy = true;
  try {
    if (importFiles.size) {
      const result = await dialog.showMessageBox(window,{type:'warning',title:'尚未导入',message:'仍有尚未确认的导入。关闭后这些项目不会加入书库。',buttons:['放弃并关闭','返回'],defaultId:1,cancelId:1});
      if (result.response !== 0) return;
    }
    if (unsaved) {
      const choice = await dialog.showMessageBox(window, { type: 'warning', title: '工作区尚未保存', message: '上次保存失败。重试成功后才能关闭。', buttons: ['重试保存并关闭', '继续使用'], defaultId: 1, cancelId: 1 });
      if (choice.response !== 0) return;
      const result = await call<Ready>('save', unsaved.session, unsaved.revision, unsaved.snapshot,unsaved.openedBookId);
      if (!result.ok) { await dialog.showMessageBox(window, { type: 'error', message: '保存仍未成功，请继续使用后重试。' }); return; }
      unsaved = undefined;
    }
    const closed=await call('close');
    if(!closed.ok) {await dialog.showMessageBox(window,{type:'error',message:'资料库未能关闭，请重试。'});return;}
    allowClose = true;
    window.close();
  } finally { busy = false;closeWaiting=false;closeRequest=undefined;if(!allowClose&&cancelledId&&!window.isDestroyed())window.webContents.send('reader:close-cancelled',cancelledId); }
}
