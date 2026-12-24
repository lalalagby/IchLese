import type {LibraryDisplay} from './BookLibrary.js';
import {LibrarySettings} from './LibrarySettings.js';
import {GlobalSearch} from './GlobalSearch.js';
import type {SearchItem} from '../shared/search.js';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { State, Selection, Result } from '../shared/bridge.js';
import './style.css';
import '@fontsource/noto-serif-sc/400.css';
import '@fontsource/noto-serif-sc/700.css';
import { BookWorkspace,type AppearanceCommands } from './BookWorkspace.js';
import {BooksIcon as Books} from '@phosphor-icons/react/dist/csr/Books';
import {BookOpenIcon as BookOpen} from '@phosphor-icons/react/dist/csr/BookOpen';
import {NotePencilIcon as NotePencil} from '@phosphor-icons/react/dist/csr/NotePencil';
import {FileTextIcon as FileText} from '@phosphor-icons/react/dist/csr/FileText';
import {GearSixIcon as GearSix} from '@phosphor-icons/react/dist/csr/GearSix';
import {MagnifyingGlassIcon as MagnifyingGlass} from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import {FolderOpenIcon as FolderOpen} from '@phosphor-icons/react/dist/csr/FolderOpen';
import {CaretRightIcon as CaretRight} from '@phosphor-icons/react/dist/csr/CaretRight';
import {ArrowRightIcon as ArrowRight} from '@phosphor-icons/react/dist/csr/ArrowRight';
const messages: Record<string, string> = {
  'book-content-size-limit': '资料库含超过 64 MiB 的单本正文，无法打开。',
  'upgrade-required': '此资料库需要升级。点击重试原资料库，确认后再打开。',
  'pending-import': '请先完成或取消当前导入。',
  'non-local': '请选择本机固定磁盘上的目录，暂不支持网络盘或外接盘。',
  synced: '这个目录由云同步管理，请选择同步目录之外的位置。',
  'unsafe-path': '目录包含重解析点或不安全路径，请直接选择本机目录。',
  'unrelated-content': '这个目录已有其他内容，请选择空目录或有效的 IchLese 资料库。',
  missing: '原资料库路径不存在，请检查磁盘连接或重新选择已有资料库。',
  corrupt: '资料库未通过完整性检查。原文件已保留，请选择其他有效资料库。',
  'corrupt-pointer': '上次使用的资料库记录无法读取，请重新选择已有资料库。',
  'unsupported-version': '这个资料库的版本暂不受支持，请使用与它匹配的应用版本。',
  'unsupported-settings': '资料库的存储设置与当前版本不匹配。',
  'identity-mismatch': '这个位置的资料库身份已改变，请重新选择并确认。',
  busy: '资料库正在被占用，请稍后重试。',
  'io-failed': '无法完成读写，请检查目录权限和可用磁盘空间后重试。',
  'worker-failed': '资料库进程已停止，请重新启动应用。',
  'directory-changed': '目录内容已改变，请重新选择并确认。',
  'unsaved-workspace': '工作区尚未保存，请先重试保存。',
};
function App() {
  const [settings,setSettings]=useState(false),[transferLocked,setTransferLocked]=useState(false);
  const [display,setDisplay]=useState<{session:string;value:LibraryDisplay}>();
  const appearance=useRef<AppearanceCommands|null>(null);
  const closeTransfer=useRef<()=>Promise<boolean>>(async()=>true);
  const [searchOpen,setSearchOpen]=useState(false);
  const searchRef=useRef<(item:SearchItem)=>Promise<boolean>>(async()=>false);
  const [state, setState] = useState<State>();
  const [selected, setSelected] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [section,setSection]=useState<'library'|'reader'|'notes'|'pages'>('library');
  const [closing,setClosing]=useState(false);
  const activeClose=useRef<string|undefined>(undefined);
  const closeRef=useRef<()=>Promise<boolean>>(async()=>true);
  const navigationRef=useRef<(destination:'library'|'reader'|'location'|'notes'|'pages')=>void>(()=>{});
  useEffect(()=>window.ichlese.onCloseRequested(id=>{activeClose.current=id;setClosing(true);void(async()=>{try{const saved=await closeTransfer.current()&&await closeRef.current();if(activeClose.current!==id)return;await window.ichlese.completeClose(id,saved?'saved':'cancel');}catch{await window.ichlese.completeClose(id,'cancel');setError('关闭前保存未完成，请重试。');}finally{if(activeClose.current===id){activeClose.current=undefined;setClosing(false);}}})();}),[]);
  useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.ctrlKey&&event.key.toLowerCase()==='k'&&!event.isComposing&&state?.kind==='ready'&&!choosing&&!closing&&!transferLocked){event.preventDefault();setSearchOpen(true);}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[state?.kind,choosing,closing,transferLocked]);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let failed = false;
    const unsubscribe = window.ichlese.onLibraryFailure(() => {
      failed = true;
      setState(previous=>previous?.kind==='ready'&&['book','page'].includes(previous.snapshot.activeTab.kind)?previous:{ kind: 'repair-required', code: 'worker-failed' });
      setError('资料库进程已停止，未保存的输入仍保留在当前窗口。请记录后重新启动应用。');
    });
    void window.ichlese.getState().then(result => {
      if (failed) return;
      if (result.ok) setState(result.value);
      else setState({ kind: 'repair-required', code: result.code });
    });
    return unsubscribe;
  }, []);
  useEffect(() => { title.current?.focus(); }, [state?.kind, choosing]);
  async function run<T>(operation: () => Promise<Result<T>>, done: (value: T) => void) {
    setBusy(true); setError('');
    try {
      const result = await operation();
      if (result.ok) done(result.value);
      else setError((messages[result.code] ?? '操作未完成，请重试。') + (result.libraryCreated ? '新资料库已创建，可直接打开。' : ''));
    } catch { setError('无法连接资料库进程，请重新启动应用。'); }
    finally { setBusy(false); }
  }
  if (!state) return <main className="loading" role="status">正在打开资料库…</main>;
  const activeSection = settings ? 'settings' : section;
  const repair = state.kind === 'repair-required';
  const ready = state.kind === 'ready' && !choosing;
  return <div className={ready ? 'shell' : 'welcome'}>
    {ready && <aside className="rail" aria-label="主导航" inert={closing||transferLocked}>
      <button className="brand-button" aria-label="IchLese 首页" onClick={()=>{setSettings(false);navigationRef.current('library');}}><img src="./mark.png" alt=""/><span>IchLese</span></button>
      <nav>
        <button aria-label="前往书库" aria-current={activeSection==='library'?'page':undefined} onClick={()=>{setSettings(false);navigationRef.current('library');}}><Books size={21}/><span>书库</span></button>
        <button aria-label="继续阅读" disabled={!state.snapshot.tabs.some(t=>t.kind==='book')} aria-current={activeSection==='reader'?'page':undefined} onClick={()=>{setSettings(false);navigationRef.current('reader');}}><BookOpen size={21}/><span>阅读</span></button>
        <button aria-current={activeSection==='notes'?'page':undefined} onClick={()=>{setSettings(false);navigationRef.current('notes');}}><NotePencil size={21}/><span>笔记</span></button>
        <button aria-current={activeSection==='pages'?'page':undefined} onClick={()=>{setSettings(false);navigationRef.current('pages');}}><FileText size={21}/><span>页面</span></button>
        <button aria-label="设置资料库位置" aria-current={activeSection==='settings'?'page':undefined} onClick={()=>navigationRef.current('location')}><GearSix size={21}/><span>设置</span></button>
      </nav>
      <div className="rail-bottom"><button aria-label="全局搜索" onClick={()=>setSearchOpen(true)}><MagnifyingGlass size={21}/><span>搜索</span></button></div>
    </aside>}
    <main className={ready ? 'library' : 'welcome-card'} inert={closing}>
      {ready ? <>
        {error&&<p role="alert" className="error">{error}</p>}
        {!state.startupLocationSaved&&<p role="status" className="startup-warning">未能记住本次选择的资料库位置。下次启动请手动选择此资料库，也可能仍打开以前的资料库。</p>}
        <div className="workspace-container" hidden={settings} inert={transferLocked}><BookWorkspace display={display?.session===state.session?display.value:{view:'grid',sort:'imported'}} setDisplay={value=>setDisplay({session:state.session,value})} appearance={appearance} onView={setSection} key={state.session} initial={state} closeRef={closeRef} navigationRef={navigationRef} searchRef={searchRef} onWorkspace={setState} onLocation={() => { setSettings(true); setError(''); }} /></div>
        {settings&&<LibrarySettings appearance={appearance} state={state} onBack={()=>setSettings(false)} onChoose={()=>{setChoosing(true);setSelected(null);setError('');}} onReady={setState} onRepair={()=>{setTransferLocked(false);setState({kind:'repair-required',code:'outcome-unknown'});setError('操作结果尚未确认，请重新启动以核对实际目录。');}} prepare={()=>closeRef.current()} onLocked={setTransferLocked} closeTransfer={closeTransfer}/>}
        {!settings&&section==='library'&&state.snapshot.activeTab.kind==='library'&&<footer className="library-location"><span className="status-dot" />资料库已打开<span className="path">{state.directory}</span></footer>}
      </> : <>
        <img className="brand" src="./mark.png" alt="IchLese" />
        <h1 ref={title} tabIndex={-1}>{repair ? '暂时无法打开资料库' : choosing ? '管理你的资料库位置' : '打开或创建资料库'}</h1>
        {repair && <p className="intro" role="status">{messages[state.code] ?? '资料库读取失败，请检查目录后重试。'}</p>}
        <button className="directory-picker" disabled={busy} onClick={() => { void run(() => window.ichlese.chooseDirectory(), value => { if (value) setSelected(value); }); }}><FolderOpen className="folder" size={26} aria-hidden="true"/><span><strong>{selected ? selected.directory : '选择本地数据目录'}</strong></span><CaretRight size={20} aria-hidden="true"/></button>
        {error && <p role="alert" className="error">{error}</p>}
        <LibrarySettings recoveryOnly state={state} onBack={()=>{}} onChoose={()=>{}} onReady={value=>{setState(value);setChoosing(false);setSelected(null);}} onRepair={()=>{setTransferLocked(false);setState({kind:'repair-required',code:'outcome-unknown'});setError('操作结果尚未确认，请重新启动以核对实际目录。');}} prepare={()=>closeRef.current()} onLocked={setTransferLocked} closeTransfer={closeTransfer}/>
        <div className="actions">{choosing && <button disabled={busy} onClick={() => { setChoosing(false); setError(''); }}>返回书库</button>}{repair && <button disabled={busy} onClick={() => { void run(() => window.ichlese.retry(), value => { setState(value); setChoosing(false); }); }}>重试原资料库</button>}<button className="primary" disabled={!selected || busy} onClick={() => { if (selected) void run(() => window.ichlese.activate(selected.selectionId, selected.kind === 'new-empty' ? 'create' : 'open'), value => { setState(value); setChoosing(false); setSelected(null); }); }}>{busy ? '正在检查资料库…' : selected?.kind === 'existing' ? '打开资料库' : '创建资料库'}<ArrowRight size={18} aria-hidden="true"/></button></div>
      </>}
    </main>
    {searchOpen&&ready&&<GlobalSearch state={state} onClose={()=>setSearchOpen(false)} onOpen={async item=>{const opened=await searchRef.current(item);if(opened)setSettings(false);return opened;}}/>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App />);
