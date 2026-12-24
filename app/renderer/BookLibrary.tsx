import {orderedPageWrite} from './page-save.js';
import {usePageActions} from './PageLinks.js';
import {ContentPreview,usePreviewImages} from './ImportContentPreview.js';
import React, { useEffect, useRef, useState } from 'react';
import type { Book, BookListItem, ImportFile, Prepared } from '../shared/content.js';
import type { Ready, Result } from '../shared/bridge.js';
import {FileTextIcon as FileText} from '@phosphor-icons/react/dist/csr/FileText';
import {UploadSimpleIcon as UploadSimple} from '@phosphor-icons/react/dist/csr/UploadSimple';
import {MagnifyingGlassIcon as MagnifyingGlass} from '@phosphor-icons/react/dist/csr/MagnifyingGlass';

const errorText = (code: string) => ({'book-content-size-limit':'单本正文超过 64 MiB，无法加入书库。','conversion-timeout':'单本书转换超过 5 分钟，已停止。','insufficient-space':'磁盘空间不足，复制原件后需保留至少 64 MiB。','conversion-cancelled':'转换已取消，尚未加入书库。','stale-revision':'资料库已变化，请重新打开书库后重试。',busy:'资料库被占用，请稍后重试。', 'pending-import':'请先完成或取消当前导入。', 'stale-session':'资料库已切换，请重新选择文件。', 'conversion-failed':'转换进程未正常完成，请重试。', 'invalid-content':'转换结果不完整，未加入书库。', corrupt:'书籍或受管资源已损坏。', 'io-failed':'无法读写，请检查权限和磁盘空间。', missing:'文件或受管资源不存在。'}[code] ?? '操作未完成，请重试。');
function Modal({title,children,onClose,busy=false}:{title:string;children:React.ReactNode;onClose:()=>void;busy?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current?.showModal();},[]);
  return <dialog ref={ref} className="import-modal" aria-label={title} onCancel={event=>{event.preventDefault();if(!busy) onClose();}}>
    <header><h2>{title}</h2><button disabled={busy} onClick={onClose} aria-label="关闭预览">退出导入</button></header><div className="import-result">{children}</div>
  </dialog>;
}
export type LibraryDisplay={view:'grid'|'list';sort:'imported'|'title'|'recent'};
const titleOrder=new Intl.Collator('zh-CN',{numeric:true});
export function compareLibraryBooks(a:BookListItem,b:BookListItem,sort:LibraryDisplay['sort']) {
  if(sort==='recent'&&a.lastOpenedRevision!==b.lastOpenedRevision)
    return (b.lastOpenedRevision??-1)-(a.lastOpenedRevision??-1);
  if(sort==='title'){const order=titleOrder.compare(a.title,b.title);if(order)return order;}
  return Date.parse(b.imported_at)-Date.parse(a.imported_at)||(a.book_id<b.book_id?-1:a.book_id>b.book_id?1:0);
}

function Cover({book,session}:{book:BookListItem;session:string}) {
  const frame=useRef<HTMLDivElement>(null),[url,setUrl]=useState(''),[failed,setFailed]=useState(false);
  useEffect(()=>{
    if(!book.coverDigest||!frame.current)return;
    const digest=book.coverDigest;
    let active=true;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      void window.ichlese.getBookCover(session,book.book_id,digest).then(result=>{
        if(!active)return;
        if(result.ok)setUrl(result.value);else setFailed(true);
      },()=>{if(active)setFailed(true);});
    });
    observer.observe(frame.current);
    return()=>{active=false;observer.disconnect();};
  },[session,book.book_id,book.coverDigest]);
  return <div ref={frame} className="cover-wrap">{url?<img className="book-cover-image" src={url} alt=""/>
    :<div className="format-cover"><FileText size={34}/><span>{failed?'封面未能读取':book.format.toUpperCase()}</span></div>}
  </div>;
}

function BookEntry({book,session,busy,open,change,remove}:{book:BookListItem;session:string;busy:boolean;open:()=>void;remove:()=>void;change:(mode:'choose'|'reset')=>void}) {
  const [menu,setMenu]=useState(false),more=useRef<HTMLButtonElement>(null),actions=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!menu)return;
    const outside=(event:PointerEvent)=>{if(!actions.current?.contains(event.target as Node))setMenu(false);};
    document.addEventListener('pointerdown',outside);
    return()=>document.removeEventListener('pointerdown',outside);
  },[menu]);
  function select(mode:'choose'|'reset'){setMenu(false);more.current?.focus();change(mode);}
  return <article className="book-entry"><button className="book-card" aria-label={`${book.title}，开始阅读`} disabled={busy} onClick={open}>
    <Cover key={book.coverDigest??'default'} session={session} book={book}/>
    <div className="book-card-copy"><h2>{book.title}</h2></div></button>
    <div className="book-more" ref={actions} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setMenu(false);}} onKeyDown={event=>{if(event.key==='Escape'){setMenu(false);more.current?.focus();}}}>
      <button ref={more} className="book-more-trigger" aria-label={book.title+'，更多'} aria-expanded={menu} disabled={busy} onClick={()=>setMenu(!menu)}>⋯</button>
      {menu&&<div className="book-more-actions"><button onClick={()=>select('choose')}>{book.coverDigest?'更换封面':'选择封面'}</button>{book.coverDigest&&<button onClick={()=>select('reset')}>恢复默认封面</button>}<button onClick={()=>{setMenu(false);remove();}}>移除图书</button></div>}
    </div></article>;
}
export function BookLibrary({state,onLocation,onOpen,onBooks,display,setDisplay}:{state:Ready;display:LibraryDisplay;setDisplay:(display:LibraryDisplay)=>void;onLocation:()=>void;onOpen:(book:Book)=>void;onBooks:(books:Book[])=>void}) {
  const pageActions=usePageActions();
  const [books,setBooks]=useState<BookListItem[]>(), [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const [files,setFiles]=useState<ImportFile[]>([]), [index,setIndex]=useState(0), [prepared,setPrepared]=useState<Prepared>();
  const [importing,setImporting]=useState(false);
  const [choosing,setChoosing]=useState(false);
  const [converting,setConverting]=useState(false);
  const preview=prepared?.kind==='preview'?prepared:undefined;
  const [groups,setGroups]=useState<number[]>([0]);
  const previewImages=usePreviewImages(state.session,preview,groups,busy);
  const [query,setQuery]=useState('');
  async function result<T>(promise:Promise<Result<T>>):Promise<T> {
    const value=await promise;
    if(!value.ok) throw new Error(errorText(value.code));
    return value.value;
  }
  async function refresh() {const books=await result(window.ichlese.listBooks(state.session));setBooks(books);onBooks(books);}
  async function prepare(queue:ImportFile[],at:number) {
    setBusy(true);setConverting(true);setError('');setGroups([0]);setPrepared(undefined);setIndex(at);
    try {
      const value=await result(window.ichlese.prepareImport(state.session,queue[at].id));
      setConverting(false);setPrepared(value);
    } catch(e) {setError((e as Error).message);} finally {setConverting(false);setBusy(false);}
  }
  async function acceptFiles(value:Result<ImportFile[]>) {
    if(!value.ok) {setError(errorText(value.code));return;}
    if(!value.value.length) return;
    setFiles(value.value);setImporting(true);await prepare(value.value,0);
  }
  useEffect(()=>{
    void refresh().catch(e=>setError(e.message));
    return window.ichlese.onFilesDropped(value=>{void acceptFiles(value);});
  },[state.session]);
  async function changeRemoval(book:Book,action:'remove'|'restore'){
    setBusy(true);setError('');
    try{
      const changed=await result(orderedPageWrite(()=>window.ichlese.changeRemoval(state.session,book.book_id,state.revision,action)));
      pageActions?.changed(changed.workspace);
      await refresh();
      if(action==='restore')await next(false);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function choose() {
    setBusy(true);setError('');
    setChoosing(true);
    try {
      const selection=await window.ichlese.chooseImportFiles(state.session).finally(()=>setChoosing(false));
      await acceptFiles(selection);
    } catch(e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  async function closeImport() {
    setBusy(true);
    try {
      await previewImages.settled();
      for(const file of files.slice(index)) await result(window.ichlese.cancelImport(state.session,file.id));
      setImporting(false);setFiles([]);setPrepared(undefined);setError('');
    } catch(e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  async function next(confirm:boolean) {
    setBusy(true);setError('');
    try {
      await previewImages.settled();
      if(confirm && prepared?.kind==='preview') {await result(orderedPageWrite(()=>window.ichlese.confirmImport(state.session,prepared.token)));await refresh();}
      else await result(window.ichlese.cancelImport(state.session,files[index].id));
      if(index+1<files.length) await prepare(files,index+1);
      else {setIndex(files.length);setPrepared(undefined);}
    } catch(e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  async function changeCover(book:BookListItem,mode:'choose'|'reset') {
    setBusy(true);setError('');
    try {
      const changed=await result(orderedPageWrite(()=>window.ichlese.changeBookCover(state.session,book.book_id,state.revision,mode)));
      if(changed){
        pageActions?.accept(changed.workspace);
        setBooks(old=>old?.map(item=>item.book_id===changed.book.book_id?changed.book:item));
      }
    } catch(e){
      setError((e as Error).message);
      const current=await window.ichlese.getWorkspace(state.session);
      if(current.ok)pageActions?.accept(current.value);
      await refresh().catch(()=>{});
    } finally {setBusy(false);}
  }
  const visibleBooks=books?.filter(book=>book.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).sort((a,b)=>compareLibraryBooks(a,b,display.sort));
  return <div className="library-content" inert={pageActions?.locked}>
    <header className="library-header"><h1 tabIndex={-1}>我的书库</h1><div className="library-actions"><button className="location-button" disabled={busy || importing} onClick={onLocation}>资料库位置</button><button className="primary" disabled={busy || importing || !books} onClick={()=>void choose()}><UploadSimple size={18}/><span aria-live="polite">{choosing?'正在打开…':'导入书籍'}</span></button></div></header>
    <div className="library-tools"><label className="search-field"><MagnifyingGlass size={18}/><input aria-label="搜索书库" placeholder="搜索书名" value={query} onChange={e=>setQuery(e.target.value)}/></label><div className="library-display">
      {books&&<span role="status">{books.length} 本书</span>}
      <select aria-label="书库排序" value={display.sort} onChange={e=>setDisplay({...display,sort:e.target.value as LibraryDisplay['sort']})}><option value="imported">导入时间</option><option value="recent">最近打开</option><option value="title">书名</option></select>
      <div className="segmented" role="group" aria-label="书库视图">{(['grid','list'] as const).map(view=><button key={view} aria-pressed={display.view===view} onClick={()=>setDisplay({...display,view})}>{view==='grid'?'网格':'列表'}</button>)}</div>
    </div></div>
    {!importing && error && <p role="alert" className="error">{error}</p>}
    {visibleBooks?.length ? <div className={display.view==='grid'?'book-grid':'book-list'}>{visibleBooks.map(book=><BookEntry key={book.book_id} book={book} session={state.session} busy={busy} open={()=>onOpen(book)} remove={()=>void changeRemoval(book,'remove')} change={mode=>void changeCover(book,mode)}/>)}</div> : books ? <section className="empty"><h2>{query?'没有匹配的书':'书库为空'}</h2>{query&&<button onClick={()=>setQuery('')}>清除搜索</button>}</section> : <section className="empty" role="status">{error ? '无法读取书库' : '正在读取书库…'}</section>}
    {importing && <Modal title="导入书籍" busy={busy} onClose={()=>void closeImport()}>
      {index<files.length ? <>
        <div className="import-heading"><h3>{files[index].name}</h3>{files.length>1&&<span>{index+1} / {files.length}</span>}{busy?<p role="status">{converting?'正在生成预览…':'正在处理…'}</p>:prepared?.kind==='duplicate'?<p role="status">{prepared.removed?'此书已移除，可恢复原书。':'已在书库中'}</p>:prepared?.kind==='rejected'?<p role="alert">{prepared.reason}</p>:null}</div>
        {(error||previewImages.error) && <p className="error" role="alert">{error||previewImages.error}</p>}
        {prepared && prepared.kind!=='duplicate' && prepared.warnings.length>0 && <div className="import-warning">{prepared.warnings.map((w,i)=><p key={i}>{w}</p>)}</div>}
        {preview && <><div className="structure-stats"><span>{preview.content.document.children.length} 个内容节点</span><span>{preview.content.outline.length} 个目录项</span>{preview.content.layout!=='original-pdf'&&<span>{preview.content.resources.length} 张图片</span>}{preview.content.pageCount && <span>{preview.content.pageCount} 个来源页</span>}</div><ContentPreview key={preview.token} preview={preview} groups={groups} setGroups={setGroups} images={previewImages.images}/></>}
        <div className="actions">{prepared?.kind==='duplicate'&&prepared.removed&&<button disabled={busy} onClick={()=>void changeRemoval(prepared.book,'restore')}>恢复图书</button>}{converting && <button onClick={()=>{void window.ichlese.cancelConversion(state.session);}}>取消转换</button>}<button disabled={busy} onClick={()=>void next(false)}>{prepared && prepared.kind!=='preview' ? '下一项' : '取消此项'}</button>{preview && previewImages.error && <button disabled={busy} onClick={previewImages.retry}>重试读取图片</button>}{error && !prepared && <button disabled={busy} onClick={()=>void prepare(files,index)}>重试</button>}{preview && <button className="primary" disabled={busy || !previewImages.ready} onClick={()=>void next(true)}>确认导入</button>}</div>
      </> : <>
        <div className="import-heading"><h3>本次导入已处理完成</h3></div>
        <div className="actions"><button className="primary" onClick={()=>void closeImport()}>完成</button></div>
      </>}
    </Modal>}

  </div>;
}
