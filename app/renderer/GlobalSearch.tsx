import {titleLabel} from './Pages.js';
import React,{useEffect,useRef,useState} from 'react';
import type {Ready} from '../shared/bridge.js';
import type {SearchCursor,SearchItem} from '../shared/search.js';
import {MagnifyingGlassIcon as MagnifyingGlass} from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import {BooksIcon as Books} from '@phosphor-icons/react/dist/csr/Books';
import {QuotesIcon as Quotes} from '@phosphor-icons/react/dist/csr/Quotes';
import {FileTextIcon as FileText} from '@phosphor-icons/react/dist/csr/FileText';
import {ArrowRightIcon as ArrowRight} from '@phosphor-icons/react/dist/csr/ArrowRight';
import {XIcon as X} from '@phosphor-icons/react/dist/csr/X';
export function GlobalSearch({state,onClose,onOpen}:{state:Ready;onClose:()=>void;onOpen:(item:SearchItem)=>Promise<boolean>}){
 const [query,setQuery]=useState(''),[composing,setComposing]=useState(false),[items,setItems]=useState<SearchItem[]>([]),[next,setNext]=useState<SearchCursor|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[selected,setSelected]=useState(0);
 const dialog=useRef<HTMLDialogElement>(null),generation=useRef(0),composition=useRef(false),reload=useRef(false),opening=useRef(false);
 const stop=()=>{generation.current++;void window.ichlese.searchLibrary(state.session,'',null).catch(()=>{});};
 useEffect(()=>{const previous=document.activeElement as HTMLElement|null;dialog.current?.showModal();return()=>{stop();previous?.focus();};},[]);
 async function run(cursor:SearchCursor|null=null,first=false){
  const current=first?++generation.current:generation.current;if(first){reload.current=false;setItems([]);setNext(null);setSelected(0);}setBusy(true);setError('');
  try{
   let result=await window.ichlese.searchLibrary(state.session,query,cursor);
   if(current!==generation.current)return;
   if(!result.ok&&result.code==='stale-page'&&!reload.current){reload.current=true;result=await window.ichlese.searchLibrary(state.session,query,null);cursor=null;}
   if(current!==generation.current)return;
   if(!result.ok){setError(result.code==='superseded'?'搜索已停止，请刷新。':result.code==='busy'?'请等待当前保存或操作完成后刷新。':result.code==='query-too-large'?'查询超过 256KiB，请缩短后重试。':'搜索已变化或读取失败，请刷新。');return;}
   if(result.value.session!==state.session||result.value.libraryId!==state.libraryId)return;
   setItems(old=>cursor?[...old,...result.value.items]:result.value.items);setNext(result.value.next);
  }catch{if(current===generation.current)setError('搜索未完成，请重试。');}finally{if(current===generation.current)setBusy(false);}
 }
 useEffect(()=>{if(composing){stop();setItems([]);setNext(null);setBusy(false);return;}void run(null,true);},[query,composing]);
 async function open(item:SearchItem){if(composition.current||opening.current)return;opening.current=true;setBusy(true);try{if(await onOpen(item))onClose();else setError('暂时无法打开，草稿已保留；请核对保存或刷新结果。');}finally{opening.current=false;setBusy(false);}}
 const kinds={book:{label:'书籍',Icon:Books},note:{label:'笔记',Icon:Quotes},page:{label:'页面',Icon:FileText}};
 return <dialog ref={dialog} className="search-dialog" aria-label="全局搜索" onCancel={e=>{e.preventDefault();if(!composition.current&&!opening.current)onClose();}} onKeyDown={e=>{
  if(composition.current||e.nativeEvent.isComposing||e.keyCode===229)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const i=Math.min(items.length-1,Math.max(0,selected+(e.key==='ArrowDown'?1:-1)));setSelected(i);dialog.current?.querySelector(`[data-result-index="${i}"]`)?.scrollIntoView({block:'nearest'});}
  if(e.key==='Enter'&&e.target instanceof HTMLInputElement&&items[selected]){e.preventDefault();void open(items[selected]);}
 }}><label><MagnifyingGlass size={22}/><input autoFocus disabled={opening.current} value={query} onChange={e=>{generation.current++;setBusy(true);setQuery(e.target.value);setItems([]);setNext(null);}} onCompositionStart={()=>{composition.current=true;setComposing(true);}} onCompositionEnd={e=>{composition.current=false;setQuery(e.currentTarget.value);setComposing(false);}} placeholder="搜索书籍、笔记和页面" aria-label="搜索全部内容"/><button aria-label="关闭搜索" disabled={opening.current} onClick={onClose}><X/></button></label>
 <div className="search-results" aria-busy={busy}>{items.map((item,i)=>{const {label,Icon}=kinds[item.kind];return <button data-result-index={i} className={i===selected?'selected':''} key={item.kind+('noteId' in item?item.noteId:'pageId' in item?item.pageId:item.bookId)} onFocus={()=>setSelected(i)} onClick={()=>void open(item)}><Icon aria-label={label} size={16}/><span><strong>{item.kind==='page'?titleLabel(item.title):item.title}</strong><small>{item.excerpt}</small></span><ArrowRight aria-hidden="true"/></button>;})}{!items.length&&(composing||busy||query.trim())&&<div className="empty-mini" role="status"><MagnifyingGlass size={28}/><p>{composing?'正在输入…':busy?'正在搜索…':error?'搜索未完成':'没有匹配结果'}</p></div>}{next&&<button disabled={busy} onClick={()=>void run(next)}>加载更多</button>}</div>
 {error&&<p className="error" role="alert">{error}<button disabled={busy} onClick={()=>void run(null,true)}>刷新</button></p>}</dialog>;
}
