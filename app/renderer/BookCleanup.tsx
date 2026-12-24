import React,{useEffect,useRef,useState} from 'react';
import {TrashIcon} from '@phosphor-icons/react/dist/csr/Trash';
import type {Ready,RemovedBooks,RemovalImpact,Result} from '../shared/bridge.js';
import {orderedPageWrite} from './page-save.js';

function value<T>(result:Result<T>):T {
  if(result.ok)return result.value;
  if(result.code==='stale-revision'||result.code==='linked-pages')throw Error('资料已变化，请重新查看清理范围。');
  throw Error('未能完成操作，请重新读取清单。');
}

/** 清理预览与最终提交绑定同一资料库修订，避免按过期数量删除。 */
export function BookCleanup({state,disabled,prepare,changed}:{state:Ready;disabled:boolean;prepare:()=>Promise<boolean>;changed:(ready:Ready)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [list,setList]=useState<RemovedBooks>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [selection,setSelection]=useState<{id:string;title:string;impact:RemovalImpact}>();
  useEffect(()=>{dialog.current?.close();setList(undefined);setSelection(undefined);setError('');},[state.session]);
  async function run(work:()=>Promise<void>){
    setBusy(true);setError('');
    try{await work();}catch(e){setSelection(undefined);setError((e as Error).message);}
    finally{setBusy(false);}
  }
  async function refresh(){setList(value(await window.ichlese.removedBooks(state.session)));}
  function open(){setList(undefined);setSelection(undefined);dialog.current?.showModal();void run(refresh);}
  async function change(id:string,revision:number,action:'restore'|'purge'){
    if(!await prepare())throw Error('请先保存当前编辑。');
    const result=value(await orderedPageWrite(()=>window.ichlese.changeRemoval(state.session,id,revision,action)));
    changed(result.workspace);setSelection(undefined);await refresh();
  }
  return <section><div className="settings-icon"><TrashIcon size={24} aria-hidden="true"/></div><div><h2>已移除的图书</h2></div><div className="stack-actions"><button disabled={disabled} onClick={open}>管理与清理</button></div>
    <dialog ref={dialog} className="import-modal transfer-dialog" aria-label="管理与清理" onCancel={e=>{if(busy)e.preventDefault();}}>
      <header><h2>管理与清理</h2><button disabled={busy} onClick={()=>dialog.current?.close()}>关闭</button></header>
      {error&&<p role="alert">{error} <button disabled={busy} onClick={()=>void run(refresh)}>刷新</button></p>}
      {selection?<section><h3>永久清理《{selection.title}》</h3><p>将删除 {selection.impact.bookmarks} 个书签、{selection.impact.notes} 条笔记及其想法、阅读进度和独占的受管文件。此操作无法撤销。</p>
        {selection.impact.pages.length>0&&<><p>请先解除以下页面的笔记关联：</p><ul>{selection.impact.pages.map(p=><li key={p.page_id}>{p.title||'未命名页面'}</li>)}</ul></>}
        <div className="actions"><button disabled={busy} onClick={()=>setSelection(undefined)}>取消</button>
        <button disabled={busy||!!selection.impact.pages.length} onClick={()=>void run(()=>change(selection.id,selection.impact.revision,'purge'))}>确认永久清理</button></div></section>
        :list&&<>{list.books.length===0&&<p>没有已移除的图书</p>}{list.books.map(book=><section key={book.book_id}><h3>{book.title}</h3><div className="actions">
          <button disabled={busy} onClick={()=>void run(()=>change(book.book_id,state.revision,'restore'))}>恢复图书</button>
          <button disabled={busy} onClick={()=>void run(async()=>setSelection({id:book.book_id,title:book.title,impact:value(await window.ichlese.removalImpact(state.session,book.book_id))}))}>永久清理</button>
        </div></section>)}</>}
      {!!list?.pending&&<p role="status">{list.pending} 个文件尚待删除。<button disabled={busy} onClick={()=>void run(async()=>{value(await window.ichlese.retryCleanup(state.session));await refresh();})}>重试文件清理</button></p>}
    </dialog></section>;
}
