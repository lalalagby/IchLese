import {usePageActions} from './PageLinks.js';
import {usePaged} from './use-paged.js';
import {PageEnd} from './PageEnd.js';
import React,{useEffect,useRef,useState} from 'react';
import type {Ready} from '../shared/bridge.js';
import type {NoteListPage,NoteSummary} from '../shared/notes.js';
import {BookOpenIcon as BookOpen} from '@phosphor-icons/react/dist/csr/BookOpen';
import {ArrowRightIcon as ArrowRight} from '@phosphor-icons/react/dist/csr/ArrowRight';
import {ChatCircleDotsIcon as ChatCircleDots} from '@phosphor-icons/react/dist/csr/ChatCircleDots';
import {TextAaIcon as TextAa} from '@phosphor-icons/react/dist/csr/TextAa';
export function NotesOverview({state,onState,onOpen,onReturn,canReturn,busy,openingId}:{state:Ready;onState:(ready:Ready)=>void;onOpen:(note:NoteSummary)=>void;onReturn:()=>void;canReturn:boolean;busy:boolean;openingId?:string}){
 const actions=usePageActions();
 const [filter,setFilter]=useState<'all'|'highlights'>('all');
 const latest=useRef(state);latest.current=state;
 const list=usePaged<NoteSummary,NoteListPage>(JSON.stringify([state.session,filter]),cursor=>window.ichlese.listNotes(state.session,{bookId:null,filter:filter==='all'?'all':'marked',query:''},cursor),ready=>{if(ready.session!==latest.current.session||ready.libraryId!==latest.current.libraryId)return false;if(ready.revision>=latest.current.revision)onState(ready);return true;});
 const saved=list.page,visible=saved?.items??[];
 return <section className="content-view notes-view" aria-label="笔记总览" aria-busy={busy}>
  <header className="view-header"><h1>笔记总览</h1><button disabled={busy||!canReturn} onClick={onReturn}><BookOpen size={18}/>回到阅读</button></header>
  <div className="notes-layout"><div className="notes-filters" role="group" aria-label="笔记筛选"><button className={filter==='all'?'active':''} aria-pressed={filter==='all'} onClick={()=>setFilter('all')}>全部笔记 <span>{saved?.counts.all??0}</span></button><button className={filter==='highlights'?'active':''} aria-pressed={filter==='highlights'} onClick={()=>setFilter('highlights')}>只看标注 <span>{saved?.counts.marked??0}</span></button></div>
   <section className="notes-list" aria-label="笔记列表">{visible.map(note=>{
    const thought=note.mainThought?.text;
    return <article key={note.noteId} data-note-id={note.noteId}><header><span className={'note-color '+(note.marker?.color??'red')}/><strong>{note.source.bookTitle} · 内容进度 {Math.round(note.source.progress*100)}%</strong><div className="note-overview-actions"><button disabled={busy||!actions||actions.locked} onClick={()=>actions?.create(note.noteId)}>扩展为页面</button><button disabled={busy} onClick={()=>onOpen(note)}>{openingId===note.noteId?'正在打开…':'查看原文'}<ArrowRight size={14}/></button></div></header>
     <div className={'note-card '+(thought?'has-thought':'quote-only')}>{thought&&<div className="note-card-thought"><span className="note-card-icon"><ChatCircleDots size={18}/></span><strong>{thought}</strong></div>}<div className="note-card-quote">{!thought&&<span className="note-card-icon"><TextAa size={18}/></span>}<blockquote>{note.source.quote}</blockquote></div></div>
    </article>;
   })}{saved&&!visible.length&&<div className="empty-mini"><p>{filter==='highlights'?'还没有原文标注。':'还没有读书笔记。'}</p></div>}<PageEnd more={list.more} hasMore={!!saved?.next} loading={list.loading} error={list.error} retry={list.retry}/></section>
  </div>
 </section>;
}
