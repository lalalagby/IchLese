import React,{useEffect,useRef} from 'react';
import {XIcon as X} from '@phosphor-icons/react/dist/csr/X';
import {FloppyDiskIcon as FloppyDisk} from '@phosphor-icons/react/dist/csr/FloppyDisk';
export function ThoughtDialog({quote,text,editing,busy,pending,error,change,save,cancel,retry,cancelPending}:{quote:string;text:string;editing:boolean;busy:boolean;pending:boolean;error:string;change:(text:string)=>void;save:()=>void;cancel:()=>void;retry:()=>void;cancelPending:()=>void}) {
 const dialog=useRef<HTMLDialogElement>(null),composing=useRef(false);
 useEffect(()=>{dialog.current?.showModal();},[]);
 return <dialog ref={dialog} className="thought-dialog" aria-labelledby="thought-title" onCancel={e=>{e.preventDefault();if(!busy&&!pending)cancel();}} onKeyDown={e=>e.stopPropagation()}>
  <header><h2 id="thought-title">{editing?'编辑这条想法':'写下此刻的想法'}</h2><button className="icon-button" aria-label="关闭且不保存" disabled={busy||pending} onClick={cancel}><X/></button></header>
  <blockquote>“{quote}”</blockquote><label htmlFor="thought-input">想法内容</label>
  <textarea id="thought-input" autoFocus value={text} readOnly={busy||pending} onChange={e=>change(e.target.value)} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing&&!composing.current){e.preventDefault();if(!busy&&!pending&&(editing||text.trim()))save();}}}/>
  {error&&<div role="alert" className="error">{error}{pending&&<><button disabled={busy} onClick={retry}>核对并重试笔记保存</button><button disabled={busy} onClick={cancelPending}>取消待处理操作</button></>}</div>}
  <footer><button disabled={busy||pending} onClick={cancel}>取消</button><button className="primary" disabled={busy||pending||!editing&&!text.trim()} onClick={save}><FloppyDisk/>{editing?'保存修改':'保存想法'}</button></footer>
 </dialog>;
}
