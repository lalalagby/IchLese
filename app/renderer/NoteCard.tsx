import {NotePageLinks,usePageActions} from './PageLinks.js';
import {usePaged} from './use-paged.js';
import {PageEnd} from './PageEnd.js';
import type {Ready} from '../shared/bridge.js';
import {XIcon as X} from '@phosphor-icons/react/dist/csr/X';
import React,{useState,useRef,useEffect} from 'react';
import {NotePencilIcon as NotePencil} from '@phosphor-icons/react/dist/csr/NotePencil';
import type {NoteSummary,Thought,ReplyPage} from '../shared/notes.js';
import {ArrowSquareOutIcon as ArrowSquareOut} from '@phosphor-icons/react/dist/csr/ArrowSquareOut';
import {TrashIcon as Trash} from '@phosphor-icons/react/dist/csr/Trash';
import {PlusIcon as Plus} from '@phosphor-icons/react/dist/csr/Plus';
import {LinkSimpleIcon as LinkSimple} from '@phosphor-icons/react/dist/csr/LinkSimple';
import {PaperPlaneTiltIcon as PaperPlaneTilt} from '@phosphor-icons/react/dist/csr/PaperPlaneTilt';
export function NoteCard({note,visit,remove,reply,changeReply,sendReply,editThought,deleteThought,locked,session,epoch,onReady}:{note:NoteSummary;visit:()=>void;remove:()=>void;reply:string;changeReply:(text:string)=>void;sendReply:()=>void;editThought:(thought:Thought)=>void;deleteThought:(thought:Thought)=>void;locked:boolean;session:string;epoch:number;onReady:(ready:Ready)=>boolean|void}) {
 const actions=usePageActions();
 const composing=useRef(false),element=useRef<HTMLElement>(null);const [visible,setVisible]=useState(false);
 useEffect(()=>{const node=element.current;if(!node)return;const root=node.closest('.knowledge-content');const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}},{root});observer.observe(node);return()=>observer.disconnect();},[]);
 const replies=usePaged<Thought,ReplyPage>(JSON.stringify([session,note.noteId]),cursor=>window.ichlese.listNoteReplies(session,note.bookId,note.noteId,cursor),onReady,visible&&!locked&&note.replyCount>0,epoch);
 const thoughts=[...(note.mainThought?[note.mainThought]:[]),...(note.replyCount?replies.page?.items??[]:[])];
 const [confirm,setConfirm]=useState(false);const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(confirm)dialog.current?.showModal();else dialog.current?.close();},[confirm]);
 return <article ref={element} className={'knowledge-note-card note-color-'+(note.marker?.color??'red')} data-note-id={note.noteId}>
  <header className="knowledge-note-head"><span className="knowledge-note-dot" aria-hidden="true"/>
   <button className="knowledge-note-location" onClick={visit}>{note.source.chapterTitle??'原文位置'}<ArrowSquareOut size={15}/></button>
   <time dateTime={note.updatedAt}>{new Date(note.updatedAt).toLocaleDateString()}</time>
   <div className="knowledge-note-actions"><button className="icon-button" aria-label="查看原文" onClick={visit}><ArrowSquareOut size={15}/></button><button className="icon-button danger" aria-label="删除读书笔记" onClick={()=>setConfirm(true)}><Trash size={15}/></button></div>
  </header>
  <button className="knowledge-note-quote" onClick={visit}><span>“{note.source.quote}”</span></button>
  {thoughts.length>0&&<div className="knowledge-note-thoughts" aria-label="想法回复">{thoughts.map(thought=><div className="knowledge-note-thought" key={thought.thoughtId}><p>{thought.text}</p><button className="icon-button knowledge-thought-edit" aria-label={'编辑这条想法：'+thought.text} disabled={locked} onClick={()=>editThought(thought)}><NotePencil size={13}/></button><button className="icon-button knowledge-thought-delete" aria-label={'删除这条想法：'+thought.text} disabled={locked} onClick={()=>deleteThought(thought)}><X size={13}/></button></div>)}</div>}
  {visible&&note.replyCount>0&&<PageEnd more={replies.more} hasMore={!!replies.page?.next} loading={replies.loading} error={replies.error} retry={replies.retry}/>}
  <form className="knowledge-note-reply" onSubmit={e=>{e.preventDefault();if(!composing.current&&!locked&&reply.trim())sendReply();}}><input value={reply} readOnly={locked} onChange={e=>changeReply(e.target.value)} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}} onKeyDown={e=>{if(e.key==='Enter'&&(e.nativeEvent.isComposing||composing.current))e.preventDefault();}} placeholder="回复笔记" aria-label="回复笔记"/><button disabled={locked||!reply.trim()} aria-label="发送想法回复"><PaperPlaneTilt size={18}/></button></form>
  <footer className="knowledge-note-links"><NotePageLinks noteId={note.noteId} total={note.pageCount} visible={visible} locked={locked}/><button disabled={locked||!actions||actions.locked} className="knowledge-link-action" onClick={()=>actions?.create(note.noteId)}><Plus size={15}/>扩展为页面</button><button disabled={locked||!actions||actions.locked} className="knowledge-link-action" onClick={()=>actions?.pick(note.noteId)}><LinkSimple size={15}/>关联已有</button></footer>
  <dialog ref={dialog} onCancel={()=>setConfirm(false)} aria-label="删除读书笔记" className="note-confirm" onKeyDown={e=>{if(e.key==='Escape')setConfirm(false);}}><header><h2>确认删除读书笔记</h2><button className="icon-button" aria-label="取消删除读书笔记" onClick={()=>setConfirm(false)}><X/></button></header><p>将删除这条原文标记与想法，并解除页面关系；关联页面本身仍会保留。</p><blockquote>“{note.source.quote}”</blockquote><footer><button onClick={()=>setConfirm(false)}>取消</button><button autoFocus className="danger" onClick={()=>{setConfirm(false);remove();}}><Trash size={16}/>确认删除</button></footer></dialog>
 </article>;
}
