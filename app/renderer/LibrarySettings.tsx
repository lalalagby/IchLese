import {ApplicationAppearance} from './ApplicationAppearance.js';
import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {TextAaIcon} from '@phosphor-icons/react/dist/csr/TextAa';
import type {ReaderSettings} from '../shared/reader.js';
import type {BookListItem} from '../shared/content.js';
import type {AppearanceCommands} from './BookWorkspace.js';
import {BookCleanup} from './BookCleanup.js';
import {compareLibraryBooks} from './BookLibrary.js';
import {orderedPageWrite} from './page-save.js';
import type {State,Ready} from '../shared/bridge.js';
import type {TransferKind,TransferChoice,TransferState,TransferSource} from '../shared/transfers.js';
import {FolderOpenIcon as FolderOpen} from '@phosphor-icons/react/dist/csr/FolderOpen';
import {CloudArrowDownIcon as CloudArrowDown} from '@phosphor-icons/react/dist/csr/CloudArrowDown';
import {ArrowClockwiseIcon} from '@phosphor-icons/react/dist/csr/ArrowClockwise';

function UpdateSettings() {
 const [message,setMessage]=useState(''),[checking,setChecking]=useState(false);
 async function check() {
  setChecking(true);
  setMessage('正在检查更新…');
  try {
   const result=await window.ichlese.checkUpdate();
   setMessage(result.ok ? `当前版本 ${result.value.current}，最新公开版本 ${result.value.latest}。` : '无法获取公开版本信息，请稍后重试。');
  } catch {setMessage('无法获取公开版本信息，请稍后重试。');}
  finally {setChecking(false);}
 }
 async function open() {
  try {if((await window.ichlese.openReleases()).ok)return;} catch {}
  setMessage('无法打开项目发布页。');
 }
 return <section><div className="settings-icon"><ArrowClockwiseIcon size={24}/></div>
  <div><h2>应用更新</h2>{message&&<p role="status">{message}</p>}</div>
  <div className="stack-actions"><button aria-disabled={checking} onClick={()=>{if(!checking)void check();}}>检查更新</button>
   {message&&!checking&&<button onClick={()=>void open()}>打开发布页</button>}</div></section>;
}

const themeNames={light:'浅色',eye:'护眼',dark:'深色'} as const;
const labels={backup:'创建备份',restore:'恢复备份',migrate:'迁移资料库'};
export function LibrarySettings({state,onBack,onChoose,onReady,onRepair,prepare,onLocked,closeTransfer,recoveryOnly=false,appearance}:{appearance?:React.RefObject<AppearanceCommands|null>;state:State;onBack:()=>void;onChoose:()=>void;onReady:(ready:Ready)=>void;onRepair:()=>void;prepare:()=>Promise<boolean>;onLocked:(locked:boolean)=>void;closeTransfer:React.RefObject<()=>Promise<boolean>>;recoveryOnly?:boolean}){
 const [choice,setChoice]=useState<TransferChoice>(),[status,setStatus]=useState<TransferState>(),[error,setError]=useState(''),[selecting,setSelecting]=useState(false);
 const live=useRef(true);useEffect(()=>()=>{live.current=false;},[]);
 const [layout,setLayout]=useState<ReaderSettings>(),[books,setBooks]=useState<BookListItem[]>(),[appearanceError,setAppearanceError]=useState(''),[appearanceBusy,setAppearanceBusy]=useState(false);
 const [loadAttempt,setLoadAttempt]=useState(0);
 const session=state.kind==='ready'?state.session:undefined;
 useLayoutEffect(()=>{
   setLayout(undefined);setBooks(undefined);setAppearanceError('');
   if(!session||recoveryOnly)return;
   let active=true;
   void Promise.all([window.ichlese.getReaderSettings(session),window.ichlese.listBooks(session)]).then(([read,list])=>{
     if(!active)return;
     if(!read.ok||!list.ok){setAppearanceError('阅读设置未能读取。');return;}
     setLayout(read.value.settings);setBooks(list.value);
   },()=>{if(active)setAppearanceError('阅读设置未能读取。');});
   return()=>{active=false;};
 },[session,recoveryOnly,loadAttempt]);
 const dialog=useRef<HTMLDialogElement>(null),intent=useRef<{id:string;selectionId:string;source:TransferSource}|undefined>(undefined),inFlight=useRef(false);
 const accept=(value:TransferState)=>{if(!live.current||intent.current?.id!==value.operationId)return;setStatus(value);if(value.phase==='failed'&&value.code==='outcome-unknown'){onRepair();return;}if(value.phase==='succeeded'&&value.result.kind==='migrate')onReady(value.result.workspace);};
 const inspect=async()=>{const action=intent.current;if(!action)return;const result=await window.ichlese.getTransfer(action.id);if(result.ok)accept(result.value);else setError('尚未确认操作结果，请继续核对；不要重新开始同一动作。');};
 useEffect(()=>{if(choice)dialog.current?.showModal();},[choice]);
 useEffect(()=>{if(!intent.current||status?.phase!=='running')return;let active=true;const timer=setInterval(()=>{if(active)void inspect();},150);return()=>{active=false;clearInterval(timer);};},[status?.phase]);
 useEffect(()=>{if(status&&status.phase!=='running'&&!(status.phase==='failed'&&status.code==='outcome-unknown'))onLocked(false);},[status?.phase]);
 useEffect(()=>{closeTransfer.current=async()=>{
  if(selecting||inFlight.current)return false;const action=intent.current;if(!action)return true;
  let result=await window.ichlese.getTransfer(action.id);if(!result.ok)return false;if(result.value.phase==='running'&&result.value.canCancel)await window.ichlese.cancelTransfer(action.id);
  while(result.ok&&result.value.phase==='running'){await new Promise(resolve=>setTimeout(resolve,150));result=await window.ichlese.getTransfer(action.id);}if(!result.ok)return false;accept(result.value);return result.value.phase!=='failed'||result.value.code!=='outcome-unknown';
 };return()=>{closeTransfer.current=async()=>true;};},[selecting]);
 async function choose(kind:TransferKind){setSelecting(true);setError('');try{const result=await window.ichlese.chooseTransfer(kind);if(!result.ok){setError(result.code==='already-exists'?'请选择尚不存在的新备份文件。':'无法使用这个位置。资料库目标须为与原库分离的新空目录，包文件须位于本机磁盘或外接盘。');return;}if(result.value){intent.current=undefined;setStatus(undefined);setChoice(result.value);}}finally{setSelecting(false);}}
 async function begin(){if(!choice||inFlight.current)return;inFlight.current=true;onLocked(true);setError('');try{
  if(!intent.current){if(!await prepare()){setError('保存尚未完成，草稿已保留。');onLocked(false);return;}let source:TransferSource=null;if(state.kind==='ready'){const result=await window.ichlese.getWorkspace(state.session);if(!result.ok){setError('无法确认保存状态，请重试。');onLocked(false);return;}source={session:result.value.session,revision:result.value.revision};}intent.current={id:crypto.randomUUID(),selectionId:choice.selectionId,source};}
  const action=intent.current,result=await window.ichlese.startTransfer(action.id,action.selectionId,action.source);
  if(result.ok){accept(result.value);if(result.value.phase!=='running')onLocked(false);}else{if(result.code!=='worker-failed'){intent.current=undefined;onLocked(false);}setError(result.code==='cleanup-pending'?'请先在管理与清理中完成待删文件的清理。':result.code==='pending-import'?'请先完成或取消当前导入。':'操作未取得接纳确认，请核对原操作后重试。');}
 }catch{setError('开始请求未取得确认，请核对同一操作。');}finally{inFlight.current=false;}}
 async function openRestored(){if(status?.phase!=='succeeded'||status.result.kind!=='restore')return;onLocked(true);try{if(!await prepare())return;const result=await window.ichlese.activate(status.result.selection.selectionId,'open');if(result.ok){setChoice(undefined);onReady(result.value);}else setError('恢复库未能打开，原资料库保持当前状态。');}finally{onLocked(false);}}
 async function setTheme(theme:ReaderSettings['theme']){
   if(!session||!layout||inFlight.current||theme===layout.theme)return;
   inFlight.current=true;setAppearanceBusy(true);onLocked(true);setAppearanceError('');
   try{
     if(!await prepare())throw Error('请先完成当前编辑，再保存主题。');
     const fresh=await window.ichlese.getReaderSettings(session);
     if(!fresh.ok)throw Error('无法读取当前排版设置。');
     if(fresh.value.settings.theme!==layout.theme){
       setLayout(fresh.value.settings);appearance?.current?.adopt(fresh.value);
       throw Error('主题已变化，请核对后重试。');
     }
     const saved=await orderedPageWrite(()=>window.ichlese.saveReaderTheme(session,fresh.value.workspace.revision,theme));
     if(!saved.ok)throw Error('主题未能保存，请重试。');
     if(live.current){setLayout(saved.value.settings);appearance?.current?.adopt(saved.value);}
   }catch(e){if(live.current)setAppearanceError((e as Error).message);}
   finally{inFlight.current=false;if(live.current)setAppearanceBusy(false);onLocked(false);}
 }
 async function previewReading(){
   if(state.kind!=='ready'||!books?.length||!appearance?.current||inFlight.current)return;
   const active=state.snapshot.activeTab;
   const bookId=active.kind==='book'?active.objectId:[...books].sort((a,b)=>compareLibraryBooks(a,b,'recent'))[0].book_id;
   inFlight.current=true;setAppearanceBusy(true);onLocked(true);setAppearanceError('');
   try{if(await appearance.current.preview(bookId))onBack();else setAppearanceError('阅读预览未能打开，请检查待保存的编辑。');}
   finally{inFlight.current=false;if(live.current)setAppearanceBusy(false);onLocked(false);}
 }
 const running=status?.phase==='running',terminal=!!status&&!running,unknown=!!intent.current&&!status,kind=choice?.kind??'restore';
 const steps={preparing:'准备与检查',copying:'复制数据',verifying:'校验完整性',publishing:'发布完整结果',switching:'切换启动位置'};
 const summary=status?.phase==='running'?steps[status.step]:status?.phase==='succeeded'?status.result.kind==='restore'?'恢复完成，当前资料库未切换。':status.result.kind==='backup'?'完整备份已保存。':'迁移完成，旧目录已保留。':status?.phase==='cancelled'?'操作已取消，未发布完整结果。':status?.phase==='failed'?status.code==='outcome-unknown'?'发布或切换结果尚未确认，请重新启动核对实际目标。':status.code==='book-content-size-limit'?'资料库含超过 64 MiB 的单本正文，操作未完成。':status.code==='backup-metadata-budget'?'备份清单超过32MiB或100,000个文件，请使用符合范围的资料库或备份包。':status.code==='insufficient-space'?'可用磁盘空间不足，操作未完成。':'操作失败，未替换原资料库。':'';
 const clear=()=>{if(inFlight.current||running||unknown)return;setChoice(undefined);onLocked(false);};
 return <>{recoveryOnly?<button disabled={selecting||running} onClick={()=>void choose('restore')}>从备份恢复</button>:<section className="content-view settings-view"><header className="view-header"><h1>设置</h1><button disabled={appearanceBusy} onClick={onBack}>返回工作区</button></header><div className="settings-grid">{state.kind==='ready'&&<section><div className="settings-icon"><FolderOpen size={24}/></div><div><h2>本地数据目录</h2><p>{state.directory}</p></div><div className="stack-actions"><button disabled={selecting||running||appearanceBusy} onClick={onChoose}>重新选择</button><button disabled={selecting||running||appearanceBusy} onClick={()=>void choose('migrate')}>迁移资料库</button></div></section>}<ApplicationAppearance/>{state.kind==='ready'&&<section><div className="settings-icon"><TextAaIcon size={24}/></div>
   <div><h2>阅读排版</h2>{appearanceError&&<p role="alert">{appearanceError}</p>}</div>
   <div className="appearance-actions" role="group" aria-label="设置阅读主题">{(Object.keys(themeNames) as ReaderSettings['theme'][]).map(theme=><button key={theme} disabled={!layout||appearanceBusy||selecting||running} aria-pressed={layout?.theme===theme} onClick={()=>void setTheme(theme)}>{themeNames[theme]}</button>)}
    <button disabled={!books?.length||appearanceBusy||selecting||running} onClick={()=>void previewReading()}>阅读预览</button>
    {appearanceError&&!layout&&<button onClick={()=>setLoadAttempt(n=>n+1)}>重试读取</button>}
   </div></section>}<section><div className="settings-icon"><CloudArrowDown size={24}/></div><div><h2>备份与恢复</h2></div><div className="stack-actions"><button disabled={selecting||running||appearanceBusy||state.kind!=='ready'} onClick={()=>void choose('backup')}>创建备份</button><button disabled={selecting||running||appearanceBusy} onClick={()=>void choose('restore')}>恢复备份</button></div></section>{state.kind==='ready'&&<BookCleanup state={state} disabled={selecting||running||appearanceBusy} prepare={prepare} changed={ready=>{appearance?.current?.libraryChanged(ready);setLoadAttempt(n=>n+1);}}/>}<UpdateSettings/></div></section>}
 {error&&!choice&&<p className="error" role="alert">{error}</p>}
 {choice&&<dialog ref={dialog} className="import-modal transfer-dialog" aria-label={labels[kind]} onCancel={event=>{event.preventDefault();if(!running&&!unknown&&!inFlight.current)clear();}}><header><h2>{labels[kind]}</h2><button disabled={running||unknown||inFlight.current} onClick={clear}>关闭</button></header><p>{kind==='migrate'?'复制并校验完成后切换到新目录，旧资料库保留。':kind==='restore'?'恢复到新空目录。当前资料库与启动位置保持；完成后可选择打开。':'保存当前已确认内容，校验完成后发布完整备份包。'}</p><p className="transfer-path">{choice.summary}</p>{status&&<p role="status">{summary}</p>}{error&&<p className="error" role="alert">{error}</p>}<div className="actions">{!intent.current&&<button className="primary" onClick={()=>void begin()}>确认{labels[kind]}</button>}{running&&status.canCancel&&<button onClick={()=>void window.ichlese.cancelTransfer(intent.current!.id)}>取消操作</button>}{intent.current&&!terminal&&<button onClick={()=>void inspect()}>核对操作</button>}{status?.phase==='succeeded'&&status.result.kind==='restore'&&<button className="primary" onClick={()=>void openRestored()}>打开恢复的资料库</button>}{terminal&&<button onClick={clear}>完成</button>}</div></dialog>}
 </>;
}
