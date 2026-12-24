import {oversizedBookImageMessage} from '../shared/content.js';
import {orderedPageWrite} from './page-save.js';
import type {NoteListPage,NoteSummary,NoteRange,Marker,MarkerColor,Thought,BookmarkPage} from '../shared/notes.js';
import {attemptNote,identityQuery,type NoteAction,type NoteIntent} from './note-save.js';
import {useNoteHighlights} from './NoteHighlights.js';
import {usePageActions} from './PageLinks.js';
import {usePaged} from './use-paged.js';
import {PageEnd} from './PageEnd.js';
import {useVisibleAnchors,viewportUnits} from './visible-anchors.js';
import {ThoughtDialog} from './ThoughtDialog.js';
import {NoteCard} from './NoteCard.js';
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Book, Content, SourceMap } from '../shared/content.js';
import type { Ready } from '../shared/bridge.js';
import { directoryUnitHit,contentProgress,unitIndexFor, firstPosition, type Bookmark, type Position, type ReaderChanges, type ReaderState, type ReaderSettings } from '../shared/reader.js';
import type { Workspace } from '../shared/workspace.js';
import {SelectionTools} from './SelectionTools.js';
import {Splitter,ConfigProvider} from 'antd';
import {ListDashesIcon as ListDashes} from '@phosphor-icons/react/dist/csr/ListDashes';
import {SidebarSimpleIcon as SidebarSimple} from '@phosphor-icons/react/dist/csr/SidebarSimple';
import {DotsThreeIcon as DotsThree} from '@phosphor-icons/react/dist/csr/DotsThree';
import {XIcon as X} from '@phosphor-icons/react/dist/csr/X';
import {ReadingContent,type ReadingContentHandle} from './ReadingContent.js';
import {FileTextIcon as FileText} from '@phosphor-icons/react/dist/csr/FileText';
import {RowsIcon as Rows} from '@phosphor-icons/react/dist/csr/Rows';
import {TextAaIcon as TextAa} from '@phosphor-icons/react/dist/csr/TextAa';
import {MagnifyingGlassIcon as MagnifyingGlass} from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import {BookmarkSimpleIcon as BookmarkSimple} from '@phosphor-icons/react/dist/csr/BookmarkSimple';
import {QuotesIcon as Quotes} from '@phosphor-icons/react/dist/csr/Quotes';
import {SlidersHorizontalIcon as SlidersHorizontal} from '@phosphor-icons/react/dist/csr/SlidersHorizontal';
import {CheckCircleIcon as CheckCircle} from '@phosphor-icons/react/dist/csr/CheckCircle';
import {PlusIcon as Plus} from '@phosphor-icons/react/dist/csr/Plus';
import {CaretLeftIcon as CaretLeft} from '@phosphor-icons/react/dist/csr/CaretLeft';
import {CaretRightIcon as CaretRight} from '@phosphor-icons/react/dist/csr/CaretRight';
const IllustratedPdfReader=React.lazy(()=>import('./IllustratedPdfReader.js'));
const OriginalPdf=React.lazy(()=>import('./OriginalPdf.js'));
type ConfirmedReaderUpdate={settings?:ReaderSettings;workspace:Ready};
export type ReaderHandle = {flush:()=>Promise<boolean>;adoptWorkspace:(value:ConfirmedReaderUpdate)=>void};
const message=(code:string)=>({'book-image-size-limit':oversizedBookImageMessage,'main-thought-exists':'这条原文已有主想法，请核对后编辑已有内容。','thought-not-found':'目标想法已不存在，请核对后取消本次操作。','identity-conflict':'保存身份或内容冲突，请核对已有记录。','invalid-note':'想法内容或笔记参数无效，未保存。','sequence-exhausted':'回复序号已达上限，未保存。','stale-revision':'保存状态已变化，请核对后重试。','invalid-position':'阅读位置无效，未覆盖上次保存。',corrupt:'书籍或阅读数据已损坏。',missing:'受管资源不存在。',busy:'资料库正忙，请重试保存。','worker-failed':'资料库进程已停止，请重新启动。'}[code]??'无法保存或读取，请检查磁盘后重试。');
export const Reader=forwardRef<ReaderHandle,{state:Ready;bookId:string;onSaved:(value:Ready)=>void;onOpened:(book:Book)=>void;disabled:boolean;onAllNotes:()=>void;initialNoteId?:string}>(function Reader({state,bookId,onSaved,onOpened,disabled,onAllNotes,initialNoteId},ref){
  const acceptedRevision=useRef(state.revision);acceptedRevision.current=Math.max(acceptedRevision.current,state.revision);
  const pageActions=usePageActions();
  const [data,setData]=useState<{book:Book;content:Content;reader:ReaderState}>();
  const [error,setError]=useState(''),[status,setStatus]=useState('正在读取…');
  const [settingsOpen,setSettingsOpen]=useState(false);
  const toolbar=useRef<HTMLElement>(null),directoryMenu=useRef<HTMLDetailsElement>(null);
  const closeDirectory=()=>{if(directoryMenu.current){directoryMenu.current.open=false;directoryMenu.current.querySelector('summary')?.focus();}};
  useEffect(()=>{const outside=(event:PointerEvent)=>{toolbar.current?.querySelectorAll('details[open]').forEach(menu=>{if(!menu.contains(event.target as Node))(menu as HTMLDetailsElement).open=false;});};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);},[]);
  const [originalSource,setOriginalSource]=useState<SourceMap>();
  const sourceButton=useRef<HTMLButtonElement|null>(null);
  const openTableSource=useCallback((map:SourceMap,button:HTMLButtonElement)=>{
    sourceButton.current=button;setOriginalSource(map);
  },[]);
  const [narrow,setNarrow]=useState(()=>matchMedia('(max-width:980px)').matches),[drawer,setDrawer]=useState<'outline'|'knowledge'|null>(null);
  const drawerPanel=useRef<HTMLElement|null>(null),drawerFocus=useRef<HTMLElement|null>(null);
  useEffect(()=>{const media=matchMedia('(max-width:980px)'),change=()=>{setNarrow(media.matches);setDrawer(null);};media.addEventListener('change',change);return()=>media.removeEventListener('change',change);},[]);
  useEffect(()=>{
    if(!drawer)return;drawerFocus.current=document.activeElement as HTMLElement;
    const panel=drawerPanel.current;panel?.querySelector<HTMLElement>('input,button')?.focus();
    const trap=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();setDrawer(null);}if(e.key==='Tab'&&panel){const items=Array.from(panel.querySelectorAll<HTMLElement>('button:enabled,input:enabled,[tabindex="0"]')).filter(el=>!el.closest('[hidden]')),first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};
    document.addEventListener('keydown',trap);return()=>{document.removeEventListener('keydown',trap);drawerFocus.current?.focus();};
  },[drawer]);
  const [query,setQuery]=useState(''),[bookmarkEdit,setBookmarkEdit]=useState<{id?:string;title:string;position:Position}|null>(null),[bookmarkBusy,setBookmarkBusy]=useState(false);
  const bookmarkWriting=useRef(false);
  const [pageNumber,setPageNumber]=useState(1),[pageCount,setPageCount]=useState(1),[size,setSize]=useState({width:0,height:0});
  const viewport=useRef<HTMLDivElement>(null),current=useRef<ReaderState|undefined>(undefined);
  const confirmedUpdate=useRef<ConfirmedReaderUpdate|null>(null);
  const contentView=useRef<ReadingContentHandle>(null);
  const navigation=useRef(0),activeVisit=useRef<Promise<void>|null>(null);
  const [pageBounds,setPageBounds]=useState({hasStart:true,hasEnd:true});
  const pending=useRef<ReaderChanges>({}),saving=useRef<Promise<boolean>|undefined>(undefined),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const restoredScroll=useRef<{left:number;top:number}|null>(null);
  const position=useRef<Position|null>(null),restoring=useRef(true),blocked=useRef(false),[progress,setProgress]=useState<number|null>(null);
  function accept(value:ReaderState,preservePending=true) {
    if(value.workspace.session!==state.session||value.workspace.libraryId!==state.libraryId||value.workspace.revision<(current.current?.workspace.revision??0))return;
    const edits=preservePending?pending.current:{};
    current.current={...value,...(edits.settings?{settings:edits.settings}:{}),...(edits.workspace?{workspace:{...value.workspace,snapshot:edits.workspace}}:{})};
    onSaved(value.workspace);setData(old=>old?{...old,reader:current.current!}:old);
  }
  async function flushReader():Promise<boolean> {
    clearTimeout(timer.current);
    if(notePending.current)return false;
    if(saving.current) {if(!await saving.current) return false;return flushReader();}
    if(!current.current) return Object.keys(pending.current).length===0;
    if(!Object.keys(pending.current).length) return true;
    const run=async()=>{
      while(Object.keys(pending.current).length) {
        const changes=pending.current;pending.current={};setStatus('正在保存…');
        try {
          const result=await orderedPageWrite(()=>window.ichlese.saveReader(state.session,bookId,current.current!.workspace.revision,changes));
          if(!result.ok) {
            if(result.code==='stale-revision') {const fresh=await window.ichlese.getReader(state.session,bookId);if(fresh.ok) accept(fresh.value);}
            throw Error(result.code);
          }
          accept(result.value);
        } catch(e) {
          pending.current={...changes,...pending.current};accept(current.current!);blocked.current=true;setError(message((e as Error).message));setStatus('尚未保存');return false;
        }
      }
      blocked.current=false;setError('');setStatus('已保存');return true;
    };
    const promise=run();saving.current=promise;
    try{return await promise;}finally{saving.current=undefined;}
  }

  const [noteQuery,setNoteQuery]=useState('');
  const [lastColor,setLastColor]=useState<MarkerColor>('yellow'),[activeNoteId,setActiveNoteId]=useState<string>(),[knowledgeTab,setKnowledgeTab]=useState<'overview'|'current'|'bookmarks'>('overview');
  const [noteBusy,setNoteBusy]=useState(false),[noteError,setNoteError]=useState(''),[hasNotePending,setHasNotePending]=useState(false);
  type ThoughtDraft={noteId?:string;thoughtId?:string;range:NoteRange;quote:string;text:string};
  const [thoughtDialog,setThoughtDialog]=useState<ThoughtDraft|null>(null),[replies,setReplies]=useState<Record<string,string>>({});
  const thoughtRef=useRef<ThoughtDraft|null>(null),repliesRef=useRef<Record<string,string>>({});
  function setThought(value:ThoughtDraft|null){thoughtRef.current=value;setThoughtDialog(value);}
  function replyText(id:string,text:string){repliesRef.current={...repliesRef.current,[id]:text};setReplies(repliesRef.current);}
  function cancelPending(){notePending.current=null;setHasNotePending(false);setNoteError('');setNoteEpoch(n=>n+1);setStatus('已取消待处理操作');timer.current=setTimeout(()=>void flush(),450);}
  function openThought(range:NoteRange,quote:string,noteId?:string,thoughtId?:string,selectedThought?:Thought){
    if(notePending.current||noteStarting.current)return;
    const note=knownNotes.find(n=>n.noteId===noteId),thought=selectedThought??note?.mainThought;
    setNoteError('');setThought({noteId,thoughtId:thought?.thoughtId,range,quote,text:thought?.text??''});
  }
  function saveThought(){
    const draft=thoughtRef.current;if(!draft||notePending.current||noteStarting.current)return;
    if(draft.noteId){
      const before=knownNotes.find(n=>n.noteId===draft.noteId);if(!before)return;
      if(draft.thoughtId)void runNote({kind:'update-thought',noteId:before.noteId,thoughtId:draft.thoughtId,text:draft.text,before});
      else if(draft.text.trim())void runNote({kind:'add-thought',noteId:before.noteId,thoughtId:crypto.randomUUID(),role:'main',text:draft.text,before});
    }else if(draft.text.trim())void runNote({kind:'create',noteId:crypto.randomUUID(),anchorId:crypto.randomUUID(),range:draft.range,initial:{kind:'thought',thoughtId:crypto.randomUUID(),text:draft.text}});
  }
  const notePending=useRef<NoteAction|null>(null),noteRunning=useRef<Promise<boolean>|null>(null),noteStarting=useRef(false),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const [detailRetry,setDetailRetry]=useState(0),[detailError,setDetailError]=useState('');
  const [noteEpoch,setNoteEpoch]=useState(0),[bookmarkEpoch,setBookmarkEpoch]=useState(0),[activeNote,setActiveNote]=useState<NoteSummary>();
  useEffect(()=>{if(pageActions?.sourceRevision&&data&&current.current?.workspace.revision!==pageActions.state.revision){void refreshReaderAt(pageActions.state).then(ok=>{if(ok&&alive.current)setNoteEpoch(n=>n+1);});}},[pageActions?.sourceRevision]);
  const suspended=noteBusy||hasNotePending||!!pageActions?.locked;
  function acceptReady(value:Ready){
    if(value.session!==state.session||value.libraryId!==state.libraryId)return false;
    if(value.revision>=acceptedRevision.current){acceptedRevision.current=value.revision;onSaved(value);}
    // A page has no reader settings/position. It cannot advance the revision of a cached ReaderState used for writes.
    return true;
  }
  const reflow=!!data&&data.content.layout!=='original-pdf';
  const noteList=usePaged<NoteSummary,NoteListPage>(JSON.stringify([state.session,bookId,noteQuery.trim()]),cursor=>window.ichlese.listNotes(state.session,{bookId,filter:'all',query:noteQuery},cursor),acceptReady,reflow&&!suspended,noteEpoch);
  const bookmarkList=usePaged<Bookmark,BookmarkPage>(JSON.stringify([state.session,bookId]),cursor=>window.ichlese.listBookmarks(state.session,bookId,cursor),acceptReady,reflow&&knowledgeTab==='bookmarks'&&!suspended&&!bookmarkBusy,bookmarkEpoch);
  const knownNotes=[...(noteList.page?.items??[]),...(activeNote?[activeNote]:[])];
  const anchors=useVisibleAnchors(viewport,data?.content,state.session,bookId,JSON.stringify(data?.reader.settings)+':'+narrow,noteEpoch,suspended,acceptReady);
  useNoteHighlights(viewport,data?.content,anchors.anchors,JSON.stringify(data?.reader.settings)+':'+narrow);
  useEffect(()=>{
    let valid=true;setDetailError('');if(!activeNoteId){setActiveNote(undefined);return;}if(suspended)return;
    void window.ichlese.getNote(state.session,bookId,activeNoteId).then(result=>{
      if(!valid)return;if(!result.ok){if(result.code==='note-not-found'){setActiveNoteId(undefined);setKnowledgeTab('overview');}else setDetailError('当前笔记读取未完成。');return;}
      if(!acceptReady(result.value.workspace)){setDetailError('当前笔记读取未完成。');return;}setActiveNote(result.value.note);
      if(result.value.workspace.revision>=acceptedRevision.current)setLastColor(result.value.lastMarkerColor);
    },()=>{if(valid)setDetailError('当前笔记读取未完成。');});
    return()=>{valid=false;};
  },[activeNoteId,bookId,state.session,noteEpoch,suspended,detailRetry]);
  function acceptNotes(value:{workspace:Ready;lastMarkerColor?:MarkerColor;note?:NoteSummary|null}) {
    if(!alive.current||value.workspace.session!==state.session||value.workspace.libraryId!==state.libraryId||value.workspace.revision<(current.current?.workspace.revision??0))return;
    acceptedRevision.current=Math.max(acceptedRevision.current,value.workspace.revision);if(current.current)accept({...current.current,workspace:value.workspace});if(value.lastMarkerColor)setLastColor(value.lastMarkerColor);
    if(value.note)setActiveNote(value.note);
  }
  async function refreshReaderAt(proof:Ready):Promise<boolean> {
    const result=await window.ichlese.getReader(state.session,bookId);
    if(!result.ok||result.value.workspace.session!==proof.session||result.value.workspace.libraryId!==proof.libraryId||result.value.workspace.revision!==proof.revision)return false;
    accept(result.value);return true;
  }
  async function runNote(action?:NoteIntent):Promise<boolean> {
    if(action&&notePending.current)return false;
    if(action&&'before' in action&&(repliesRef.current[action.noteId]??'').length&&((action.kind==='marker'&&!action.marker&&!action.before.mainThought&&!action.before.replyCount)||(action.kind==='update-thought'&&!action.text.trim()&&!action.before.marker&&action.before.replyCount+(action.before.mainThought?1:0)===1))){setNoteError('请先保存或清空这条笔记的回复草稿。');return false;}
    if(noteRunning.current)return noteRunning.current;
    if(noteStarting.current)return false;
    noteStarting.current=true;noteList.invalidate();bookmarkList.invalidate();anchors.invalidate();setNoteBusy(true);
    const run=async()=>{
      if(!notePending.current) {
        if(!action||!await flushReader())return false;
        const inspected=await window.ichlese.inspectNoteIdentity(state.session,identityQuery(action,bookId));
        if(!inspected.ok){setNoteError(message(inspected.code));return false;}
        const proof=inspected.value;
        if(proof.workspace.session!==state.session||proof.workspace.libraryId!==state.libraryId||proof.workspace.revision<Math.max(current.current!.workspace.revision,acceptedRevision.current)){setNoteError(message('stale-revision'));return false;}
        if(proof.workspace.revision!==current.current!.workspace.revision&&!await refreshReaderAt(proof.workspace)){setNoteError(message('stale-revision'));return false;}
        if('before' in action){
          if(!proof.note||proof.note.bookId!==bookId||proof.note.anchorId!==action.before.anchorId||JSON.stringify(proof.note.range)!==JSON.stringify(action.before.range)){setNoteError(message('identity-conflict'));return false;}
          action={...action,before:proof.note};
          if(action.kind==='update-thought'){
            if(!proof.thought||proof.thought.noteId!==action.noteId||proof.thought.bookId!==bookId){setNoteError(message('thought-not-found'));return false;}
            action={...action,beforeThought:proof.thought.value};
          }
        }
        acceptNotes(proof);
        notePending.current=structuredClone({...action,session:state.session,libraryId:state.libraryId,bookId,revision:proof.workspace.revision}) as NoteAction;
      }
      const frozen=notePending.current;
      const result=await attemptNote(window.ichlese,frozen,!action);
      if(result.state&&(result.state.workspace.session!==state.session||result.state.workspace.libraryId!==state.libraryId||result.state.workspace.revision<Math.max(current.current?.workspace.revision??0,acceptedRevision.current))){setHasNotePending(true);setNoteError(message('stale-revision'));setStatus('尚未确认');return false;}
      if(result.ok&&(!action||result.state.workspace.revision>frozen.revision+1)&&result.state.workspace.revision!==current.current!.workspace.revision&&!await refreshReaderAt(result.state.workspace)){setHasNotePending(true);setNoteError(message('stale-revision'));return false;}
      if(result.state){if(result.ok)acceptNotes(result.state);else{acceptReady(result.state.workspace);if(result.state.lastMarkerColor)setLastColor(result.state.lastMarkerColor);}}
      if(!result.ok){setHasNotePending(true);setNoteError(message(result.code));setStatus('尚未确认');return false;}
      if(frozen.kind==='delete'&&frozen.before.pageCount>0)pageActions?.changed(result.state.workspace);
      notePending.current=null;setHasNotePending(false);setNoteEpoch(n=>n+1);setNoteError('');setStatus('已保存');
      if(!result.overlap?.length){
        if(frozen.kind==='add-thought'&&frozen.role==='reply'||frozen.kind==='delete')replyText(frozen.noteId,'');
        if(frozen.kind==='create'&&frozen.initial.kind==='thought'||frozen.kind==='add-thought'&&frozen.role==='main'||frozen.kind==='update-thought'&&thoughtRef.current?.thoughtId===frozen.thoughtId)setThought(null);
      }
      if(result.overlap?.length){setActiveNoteId(result.overlap[0]);setKnowledgeTab('overview');setNoteError('选区与已有笔记重叠，请从总览打开已有笔记。');}
      else if(result.noteId&&result.state.note?.noteId===result.noteId){setActiveNoteId(result.noteId);setKnowledgeTab('current');}
      else if(result.noteId)setKnowledgeTab('overview');
      if(frozen.kind!=='color')window.getSelection()?.removeAllRanges();
      return true;
    };
    const promise=run();noteRunning.current=promise;
    try{return await promise;}catch(error){if(notePending.current)setHasNotePending(true);setNoteError(message((error as Error).message));return false;}finally{noteRunning.current=null;noteStarting.current=false;setNoteBusy(false);if(!notePending.current&&Object.keys(pending.current).length)timer.current=setTimeout(()=>void flush(),450);}
  }
  async function flush():Promise<boolean> {
    if(activeVisit.current)await activeVisit.current;
    if(noteRunning.current&&!await noteRunning.current)return false;
    if(notePending.current&&!await runNote())return false;
    if(thoughtRef.current||Object.values(repliesRef.current).some(text=>text.length)){setNoteError('请先保存或取消想法与回复草稿。');return false;}
    return flushReader();
  }
  function marker(range:NoteRange,marker:Marker|null,noteId?:string) {
    if(notePending.current||noteStarting.current||bookmarkWriting.current)return;
    if(noteId){const before=knownNotes.find(n=>n.noteId===noteId);if(before)void runNote({kind:'marker',noteId,marker,before});}
    else if(marker)void runNote({kind:'create',noteId:crypto.randomUUID(),anchorId:crypto.randomUUID(),range,initial:{kind:'marker',marker}});
  }

  const visibleNotes=knowledgeTab==='overview'?(noteList.page?.items??[]):activeNote&&activeNote.noteId===activeNoteId?[activeNote]:[];
  const cards=visibleNotes.map(n=><NoteCard key={n.noteId} note={n} session={state.session} epoch={noteEpoch} onReady={acceptReady} reply={replies[n.noteId]??''} changeReply={text=>replyText(n.noteId,text)} locked={hasNotePending||noteBusy} sendReply={()=>void runNote({kind:'add-thought',noteId:n.noteId,thoughtId:crypto.randomUUID(),role:'reply',text:(repliesRef.current[n.noteId]??'').trim(),before:n})} editThought={thought=>openThought(n.range,n.source.quote,n.noteId,thought.thoughtId,thought)} deleteThought={thought=>void runNote({kind:'update-thought',noteId:n.noteId,thoughtId:thought.thoughtId,text:'',before:n,beforeThought:thought})} visit={()=>{setActiveNoteId(n.noteId);setKnowledgeTab('current');visit(n.range.start);drawerFocus.current=viewport.current;setDrawer(null);viewport.current?.focus({preventScroll:true});}} remove={()=>void runNote({kind:'delete',noteId:n.noteId,before:n})}/>);
  useImperativeHandle(ref,()=>({adoptWorkspace:value=>{
    const previous=confirmedUpdate.current;
    if(value.workspace.session!==state.session||value.workspace.libraryId!==state.libraryId||previous&&previous.workspace.revision>value.workspace.revision)return;
    confirmedUpdate.current={...previous,...value};
    if(current.current)accept({...current.current,...value});
  },flush:async()=>{if(bookmarkEdit||bookmarkWriting.current){setError('请先保存或取消书签编辑。');return false;}return flush();}}));
  function schedule(changes:ReaderChanges) {
    pending.current={...pending.current,...changes};setStatus('尚未保存');clearTimeout(timer.current);
    if(!blocked.current&&!noteStarting.current&&!notePending.current) timer.current=setTimeout(()=>void flush(),450);
  }
  useEffect(()=>{
    let active=true;
    void (async()=>{
      try {
        const result=await window.ichlese.getBook(state.session,bookId);if(!result.ok) throw Error(result.code);
        const read=await window.ichlese.getReader(state.session,bookId);if(!read.ok) throw Error(read.code);
        const savedNotes=await window.ichlese.inspectNoteIdentity(state.session,null);if(!savedNotes.ok)throw Error(savedNotes.code);
        const content=result.value.content;
        if(!active) return;
        if(savedNotes.value.workspace.session!==state.session||savedNotes.value.workspace.libraryId!==state.libraryId||savedNotes.value.workspace.revision<state.revision)throw Error('stale-revision');
        setLastColor(savedNotes.value.lastMarkerColor);acceptedRevision.current=Math.max(acceptedRevision.current,savedNotes.value.workspace.revision);onSaved(savedNotes.value.workspace);
        if(initialNoteId){setActiveNoteId(initialNoteId);setKnowledgeTab('current');}
        const external=confirmedUpdate.current;
        const reader=external&&external.workspace.revision>read.value.workspace.revision
          ?{...read.value,workspace:external.workspace,settings:external.settings??read.value.settings}:read.value;
        current.current=reader;position.current=reader.position??firstPosition(result.value.content);
        setData({...result.value,reader});setStatus('已保存');
        onOpened(result.value.book);
        if(content.layout!=='original-pdf'&&position.current)setProgress(contentProgress(content,position.current));
      }catch(e){if(active) {setError(message((e as Error).message));setStatus('读取失败');}}
    })();
    return ()=>{active=false;clearTimeout(timer.current);};
  },[bookId,state.session]);
  async function jump(target:Position) {
    if(!data||!viewport.current||target.contentId!==data.content.identity.content_id)return false;
    const intent=++navigation.current,view=viewport.current;
    const node=await contentView.current?.showUnit(target.unitId);
    if(intent!==navigation.current||view!==viewport.current||!node?.isConnected)return false;
    const elementTarget=data.content.version===2&&target.offset===0&&(node.tagName==='FIGURE'||node.classList.contains('reader-table'));
    if(!elementTarget&&node.firstChild?.nodeType!==Node.TEXT_NODE)return false;
    const range=document.createRange(),chars=Array.from(node.textContent??'');
    if(target.offset>chars.length)return false;
    const index=Math.min(target.offset,Math.max(0,chars.length-1)),start=chars.slice(0,index).join('').length;
    const rect=()=>Array.from(elementTarget?node.getClientRects():range.getClientRects()).find(r=>r.width>0&&r.height>0);
    const glyphAt=(i:number,offset:number)=>{
      range.setStart(node.firstChild!,offset);range.setEnd(node.firstChild!,offset+chars[i].length);return rect();
    };
    // Zero-width characters keep their exact saved offset. Locate the closest measurable text on that line.
    let glyph=elementTarget?rect():chars.length?glyphAt(index,start):undefined;
    let left=start,right=start+(chars[index]?.length??0);
    for(let distance=1;!elementTarget&&!glyph&&(index-distance>=0||index+distance<chars.length);distance++){
      if(index-distance>=0){left-=chars[index-distance].length;glyph=glyphAt(index-distance,left);}
      if(!glyph&&index+distance<chars.length){glyph=glyphAt(index+distance,right);right+=chars[index+distance].length;}
    }
    if(!glyph){restoring.current=false;return false;}
    restoring.current=true;
    if(current.current?.settings.mode==='paginated') {
      const page=Math.floor((glyph.left-view.getBoundingClientRect().left+view.scrollLeft)/view.clientWidth);
      contentView.current?.showOffset(page*view.clientWidth);view.scrollLeft=page*view.clientWidth;setPageNumber(page+1);setPageCount(Math.max(1,Math.ceil(view.scrollWidth/view.clientWidth)));
    }else view.scrollTop+=glyph.top-view.getBoundingClientRect().top-20;
    glyph=rect();const box=view.getBoundingClientRect();
    if(!glyph||glyph.bottom<=box.top||glyph.top>=box.bottom||glyph.right<=box.left||glyph.left>=box.right){
      restoring.current=false;return false;
    }
    // Scroll events may arrive after the restoration frame; keep the exact stable target until the viewport actually moves.
    restoredScroll.current={left:view.scrollLeft,top:view.scrollTop};
    position.current=target;setProgress(contentProgress(data.content,target));
    requestAnimationFrame(()=>{if(intent===navigation.current)restoring.current=false;});
    return true;
  }
  useLayoutEffect(()=>{
    if(!data || !viewport.current) return;
    const restore=()=>{const v=viewport.current;if(v){setSize(old=>old.width===v.clientWidth&&old.height===v.clientHeight?old:{width:v.clientWidth,height:v.clientHeight});setPageCount(Math.max(1,Math.ceil(v.scrollWidth/v.clientWidth)));}if(position.current&&!activeVisit.current)void jump(position.current);else restoring.current=false;};
    restore();void document.fonts.ready.then(restore);
    const observer=new ResizeObserver(restore);observer.observe(viewport.current);
    return ()=>observer.disconnect();
  },[!!data,JSON.stringify(data?.reader.settings),size.width,size.height]);
  function sample() {
    if(!data || !viewport.current || restoring.current) return;
    if(restoredScroll.current?.left===viewport.current.scrollLeft&&restoredScroll.current.top===viewport.current.scrollTop)return;
    restoredScroll.current=null;
    navigation.current++;
    contentView.current?.showOffset(viewport.current.scrollLeft);
    const box=viewport.current.getBoundingClientRect();
    const paginated=current.current?.settings.mode==='paginated';
    const nodes=viewportUnits(viewport.current,box);
    const visible=nodes.find(n=>Array.from(n.getClientRects()).some(r=>paginated?r.right>box.left+1&&r.left<box.right-1:r.bottom>box.top+20&&r.top<box.bottom));
    if(!visible) return;
    const visibleIndex=unitIndexFor(data.content,visible.dataset.unit);
    let unit=data.content.identity.units[visibleIndex];
    if(!unit) return;
    if(!unit.text&&!(data.content.version===2&&(unit.kind==='image'||unit.kind==='table'))) {
      const at=visibleIndex;
      unit=data.content.identity.units.map((u,i)=>({u,i})).filter(x=>x.u.text?.length).sort((a,b)=>Math.abs(a.i-at)-Math.abs(b.i-at)||a.i-b.i)[0]?.u;
      if(!unit) return;
    }
    let offset=0;
    if(visible.dataset.unit===unit.id && visible.firstChild?.nodeType===Node.TEXT_NODE) {
      const text=visible.firstChild,chars=Array.from(unit.text!),range=document.createRange();
      let low=0,high=chars.length;
      while(low<high) {const mid=Math.floor((low+high)/2),utf=chars.slice(0,mid).join('').length;range.setStart(text,utf);range.setEnd(text,utf+(chars[mid]?.length??0));const rect=range.getBoundingClientRect();if(paginated?rect.right<=box.left:rect.bottom<=box.top+20) low=mid+1;else high=mid;}
      offset=low;
    } else if(unitIndexFor(data.content,unit.id)<visibleIndex) offset=Array.from(unit.text!).length;
    recordPosition(data.content,unit.id,offset);
  }
  function recordPosition(content:Content,unitId:string,offset:number) {
    const next={contentId:content.identity.content_id,unitId,offset};
    if(position.current?.unitId===unitId&&position.current.offset===offset)return;
    position.current=next;setProgress(contentProgress(content,next));schedule({position:next});
  }
  function focusPdfTable(target:EventTarget) {
    if(data?.book.format!=='pdf'||data.content.version!==2||!(target instanceof Element))return;
    const table=target.closest<HTMLElement>('.reader-table[data-unit]');
    if(table?.dataset.unit)recordPosition(data.content,table.dataset.unit,0);
  }
  function pickNote(event:React.MouseEvent<HTMLDivElement>) {
    if(!data||!window.getSelection()?.isCollapsed)return;
    const caret=(document as Document&{caretRangeFromPoint:(x:number,y:number)=>Range|null}).caretRangeFromPoint(event.clientX,event.clientY);
    const node=caret?.startContainer,unit=node?.parentElement?.closest<HTMLElement>('[data-unit]');
    if(!caret||!node||node.nodeType!==Node.TEXT_NODE||!unit||!viewport.current?.contains(unit))return;
    const rank=unitIndexFor(data.content,unit.dataset.unit),offset=Array.from(node.textContent!.slice(0,caret.startOffset)).length;
    const note=anchors.anchors.find(n=>{
      const start=unitIndexFor(data.content,n.range.start.unitId),end=unitIndexFor(data.content,n.range.end.unitId);
      return (rank>start||rank===start&&offset>=n.range.start.offset)&&(rank<end||rank===end&&offset<n.range.end.offset);
    });
    setActiveNoteId(note?.noteId);if(note)setKnowledgeTab('current');
  }
  const imageError=useCallback((code:string)=>{setError(message(code));setStatus('读取失败');},[]);
  const onContentLayout=useCallback((hasStart:boolean,hasEnd:boolean,shifted:boolean)=>{
    setPageBounds(old=>old.hasStart===hasStart&&old.hasEnd===hasEnd?old:{hasStart,hasEnd});
    const view=viewport.current;if(!view)return;
    if(current.current?.settings.mode==='paginated'){
      setPageCount(Math.max(1,Math.ceil(view.scrollWidth/view.clientWidth)));
      setPageNumber(Math.round(view.scrollLeft/view.clientWidth)+1);
    }
    if(shifted)restoredScroll.current={left:view.scrollLeft,top:view.scrollTop};
  },[]);
  const needle=query.trim().toLocaleLowerCase();
  const units=data?.content.identity.units;
  const searchHits=useMemo(()=>{
    if(!needle||!units)return [];
    return units.flatMap(unit=>{
      const hit=directoryUnitHit(unit,needle);
      return hit?[{unitId:unit.id,...hit}]:[];
    });
  },[needle,units]);
  if(!data) return <section className="reader-loading" role="status">{error||'正在打开书籍…'}</section>;
  if(data.content.layout==='original-pdf')return <section className="reader-view pdf-book-view" aria-label="阅读工作台" inert={disabled||!!pageActions?.locked}>
    <React.Suspense fallback={<p role="status">正在打开原版…</p>}><IllustratedPdfReader session={state.session} bookId={bookId} content={data.content} initial={position.current}
      onPending={run=>{activeVisit.current=run;void run.then(()=>{if(activeVisit.current===run)activeVisit.current=null;});}}
      onPosition={target=>{position.current=target;schedule({position:target});}}/></React.Suspense>
    <footer className="reader-status"><span>{data.book.title}</span><span role="status">{status}</span></footer>
    {error&&<p role="alert" className="error">{error}<button onClick={()=>void flush()}>重试保存</button></p>}
  </section>;
  const panels=data.reader.workspace.snapshot.readerPanels;
  const knowledgeHidden=narrow?drawer!=='knowledge':panels.knowledgeCollapsed;
  const settings=data.reader.settings;
  const unitIndex=unitIndexFor(data.content,position.current?.unitId);
  const chapter=data.content.outline.filter(o=>{
    const index=unitIndexFor(data.content,o.unitId);
    return index<unitIndex||index===unitIndex&&(o.offset??0)<=(position.current?.offset??0);
  }).at(-1);
  function visit(target:Position) {
    const run=jump(target).then(shown=>{if(shown)schedule({position:target});});
    activeVisit.current=run;void run.finally(()=>{if(activeVisit.current===run)activeVisit.current=null;});
    closeDirectory();if(narrow)setDrawer(null);
  }
  async function saveBookmark(removeId?:string) {
    if(bookmarkWriting.current||notePending.current||noteStarting.current)return;bookmarkWriting.current=true;bookmarkList.invalidate();setBookmarkBusy(true);
    try {
      if(!await flush())return;
      const state=current.current!,edit=bookmarkEdit;
      const result=await orderedPageWrite(async()=>removeId?window.ichlese.removeBookmark(state.workspace.session,bookId,state.workspace.revision,removeId):edit?.id?
        window.ichlese.renameBookmark(state.workspace.session,bookId,state.workspace.revision,edit.id,edit.title):
        window.ichlese.addBookmark(state.workspace.session,bookId,state.workspace.revision,edit!.position,edit!.title));
      if(!result.ok){if(result.code==='stale-revision'){const fresh=await window.ichlese.getReader(state.workspace.session,bookId);if(fresh.ok)accept(fresh.value);}throw Error(result.code);}
      accept(result.value.state);setBookmarkEpoch(n=>n+1);setBookmarkEdit(null);setError('');
    }catch(e){setError(message((e as Error).message));}finally{bookmarkWriting.current=false;setBookmarkBusy(false);}
  }
  function turn(delta:number) {
    const view=viewport.current;if(!view)return;
    const desired=(Math.round(view.scrollLeft/view.clientWidth)+delta)*view.clientWidth;
    restoring.current=false;view.scrollLeft=contentView.current?.showOffset(desired)??desired;
    setPageNumber(Math.round(view.scrollLeft/view.clientWidth)+1);sample();
  }
  function configure(change:Partial<ReaderSettings>) {
    restoring.current=true;
    const settings={...current.current!.settings,...change};
    accept({...current.current!,settings},false);schedule({settings,...(position.current?{position:position.current}:{})});
  }
  function panel(change:Partial<Workspace['readerPanels']>) {
    const workspace={...current.current!.workspace.snapshot,readerPanels:{...panels,...change}};
    accept({...current.current!,workspace:{...current.current!.workspace,snapshot:workspace}},false);schedule({workspace});
  }
  const outline = (<aside className="reader-outline" aria-label="章节目录"><button className="directory-close icon-button" aria-label="关闭目录" onClick={closeDirectory}><X size={17}/></button><div className="book-nav-heading"><h2>目录</h2></div>
        <div className="book-summary"><strong>{data.book.title}</strong><div className="progress-track"><i style={{width:`${(progress??0)*100}%`}}/></div><small>{progress===null?'无文字定位':`全书进度 ${Math.round(progress*100)}%`}</small></div>
        <label className="book-search"><MagnifyingGlass size={14}/><input aria-label="搜索本书内容" placeholder="搜索本书内容…" type="search" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className="outline-label">目录</div><div className="chapter-list">
        {needle?<><p>{searchHits.length} 处命中</p>{searchHits.map(hit=><button className="outline-link" key={hit.unitId} onClick={()=>visit({contentId:data.content.identity.content_id,unitId:hit.unitId,offset:hit.offset})}>{hit.excerpt}</button>)}</>:
          data.content.outline.length?data.content.outline.map((o,i)=><button className="outline-link" style={{paddingLeft:8+12*(o.level-1)}} key={i} aria-current={chapter===o?'location':undefined} onClick={()=>visit({contentId:data.content.identity.content_id,unitId:o.unitId,offset:o.offset??0})}><span className="chapter-number">{String(i+1).padStart(2,'0')}</span><span className="chapter-copy"><strong>{o.title}</strong>{data.content.identity.units[unitIndexFor(data.content,o.unitId)]?.source_map?.page&&<small>{data.content.identity.units[unitIndexFor(data.content,o.unitId)]!.source_map!.page} 页</small>}</span></button>):<p>无可靠目录</p>}
        </div></aside>);
  const center = (<div className="reader-center">
    <header ref={toolbar} className="reader-heading" onKeyDown={e=>{if(e.key==='Escape'){const menu=(e.target as HTMLElement).closest('details[open]') as HTMLDetailsElement|null;if(menu){menu.open=false;menu.querySelector('summary')?.focus();e.stopPropagation();}}}}>
      <details ref={directoryMenu} className="reader-directory"><summary aria-label="目录" title="目录"><ListDashes size={18}/></summary>{outline}</details>
      <span className="reader-command-space"/>
      <button className="icon-button" aria-label="阅读设置" title="阅读设置" aria-expanded={settingsOpen} onClick={()=>setSettingsOpen(!settingsOpen)}><TextAa size={18}/></button>
      <button className="icon-button" aria-label="切换知识台" title="切换知识台" aria-expanded={!knowledgeHidden} onClick={()=>narrow?setDrawer(drawer==='knowledge'?null:'knowledge'):panel({knowledgeCollapsed:!panels.knowledgeCollapsed})}><SidebarSimple size={18}/></button>
      <details className="reader-more"><summary aria-label="更多阅读选项" title="更多阅读选项"><DotsThree size={19}/></summary><div className="reader-more-popover"><div className="segmented" aria-label="阅读模式"><button aria-label="分页阅读" aria-pressed={settings.mode==='paginated'} onClick={()=>configure({mode:'paginated'})}><FileText size={16}/>分页</button><button aria-label="滚动阅读" aria-pressed={settings.mode==='scrolling'} onClick={()=>configure({mode:'scrolling'})}><Rows size={16}/>滚动</button></div></div></details>
    </header>
    {settingsOpen&&<div className="reader-settings" aria-label="阅读排版" onKeyDown={e=>{if(e.key==='Escape')setSettingsOpen(false);}}>
      <label>字号 <span>{settings.fontSize}px</span><input aria-label="字号" type="range" min="12" max="22" value={settings.fontSize} onChange={e=>configure({fontSize:Number(e.target.value)})}/></label>
      <label>行高 <span>{settings.lineHeight}</span><input aria-label="行高" type="range" min="1" max="2.2" step="0.1" value={settings.lineHeight} onChange={e=>configure({lineHeight:Number(e.target.value)})}/></label>
      <label>页边距<select value={settings.margin} onChange={e=>configure({margin:e.target.value as ReaderSettings['margin']})}><option value="narrow">窄</option><option value="standard">标准</option><option value="wide">宽</option></select></label>
      <label>阅读字体<select value={settings.font} onChange={e=>configure({font:e.target.value as ReaderSettings['font']})}><option value="system">系统字体</option><option value="bundled">思源宋体</option></select></label>
      <label>阅读主题<select value={settings.theme} onChange={e=>configure({theme:e.target.value as ReaderSettings['theme']})}><option value="light">明亮</option><option value="eye">护眼</option><option value="dark">深色</option></select></label>
    </div>}
    {originalSource&&<React.Suspense fallback={<p role="status">正在打开原版…</p>}><OriginalPdf session={state.session} bookId={bookId} source={originalSource} onReturn={()=>{setOriginalSource(undefined);requestAnimationFrame(()=>sourceButton.current?.focus({preventScroll:true}));}}/></React.Suspense>}

      <div ref={viewport} className="reader-viewport" data-mode={settings.mode} data-theme={settings.theme} tabIndex={0} aria-label="阅读正文" onFocus={event=>focusPdfTable(event.target)} onClick={event=>{focusPdfTable(event.target);pickNote(event);}} onScroll={sample} onLoad={event=>{if(position.current&&!(event.target as HTMLImageElement).src?.startsWith('data:image/svg+xml,'))jump(position.current);}} onKeyDown={e=>{if(settings.mode==='paginated'&&!e.shiftKey&&['ArrowLeft','ArrowRight','PageUp','PageDown'].includes(e.key)){e.preventDefault();turn(e.key==='ArrowLeft'||e.key==='PageUp'?-1:1);}}}>
        <ReadingContent onTableSource={openTableSource} initialUnit={position.current?.unitId} ref={contentView} content={data.content} session={state.session} bookId={bookId} onImageError={imageError} settings={settings} width={size.width} height={size.height} onLayout={onContentLayout}/>
      </div>
    <SelectionTools onThought={openThought} activeNote={activeNote?.noteId===activeNoteId?activeNote:undefined} color={lastColor} onMarker={marker} onColor={color=>{if(!notePending.current)void runNote({kind:'color',color});}} onCancel={()=>setActiveNoteId(undefined)} container={viewport} content={data.content} paginated={settings.mode==='paginated'} turn={turn} selecting={active=>contentView.current?.setSelecting(active)}/>
    <footer className="reader-status"><span>{progress===null?'本书无文字定位':`内容进度 ${Math.round(progress*100)}%`}</span>{settings.mode==='paginated'&&<div><button disabled={pageBounds.hasStart&&pageNumber<=1} onClick={()=>turn(-1)} aria-label="上一页"><CaretLeft size={18}/></button><span aria-live="polite"> {pageBounds.hasStart?pageNumber:'…'} / {pageBounds.hasStart&&pageBounds.hasEnd?pageCount:'…'} 页 </span><button disabled={pageBounds.hasEnd&&pageNumber>=pageCount} onClick={()=>turn(1)} aria-label="下一页"><CaretRight size={18}/></button></div>}<span role="status">{status}</span></footer>
      </div>);
  const knowledge = (<aside ref={drawer==='knowledge'?drawerPanel:undefined} role={narrow?'dialog':undefined} aria-modal={narrow&&drawer==='knowledge'?true:undefined} className="reader-knowledge" hidden={narrow&&knowledgeHidden} aria-label="知识台"><header className="knowledge-heading"><h2>知识台</h2><span className="save-state" data-state={status==='已保存'?'saved':error?'failed':'pending'}>{status==='已保存'&&<CheckCircle size={15}/>}{status}</span></header>
        <div className="knowledge-tabs" role="tablist" aria-label="知识台视图">{([['overview','总览',SlidersHorizontal],['current','当前',Quotes],['bookmarks','书签',BookmarkSimple]] as const).map(([tab,label,Icon])=><button role="tab" key={tab} aria-selected={knowledgeTab===tab} onClick={()=>setKnowledgeTab(tab)}><Icon size={16}/>{label}</button>)}</div>
        {knowledgeTab!=='bookmarks'&&<div className="knowledge-content"><section className={knowledgeTab==='overview'?'overview-card':'current-note'} aria-label={knowledgeTab==='overview'?'全书笔记总览':'当前笔记'}>
          {knowledgeTab==='overview'&&<div className="panel-section-title"><button onClick={onAllNotes}>查看全部</button></div>}
          {knowledgeTab==='overview'&&<label className="knowledge-search"><MagnifyingGlass size={15}/><input value={noteQuery} onChange={e=>setNoteQuery(e.target.value)} placeholder="搜索本书笔记…" aria-label="搜索本书笔记"/></label>}
          <div className="mini-timeline">{cards.map(card=><div className="knowledge-note-entry" key={card.key}>{card}</div>)}</div>{knowledgeTab==='overview'&&<PageEnd more={noteList.more} hasMore={!!noteList.page?.next} loading={noteList.loading} error={noteList.error} retry={noteList.retry}/>}
          {!visibleNotes.length&&(knowledgeTab!=='overview'||!!noteList.page&&!noteList.loading)&&<div className="empty-mini"><Quotes size={28}/><p>{knowledgeTab==='overview'&&noteQuery.trim()?'没有匹配的笔记。':knowledgeTab==='current'?'本书当前位置还没有读书笔记。':'本书还没有读书笔记。'}</p></div>}
        </section></div>}
        {knowledgeTab==='bookmarks'&&        <div className="bookmark-content"><div className="panel-section-title"><button disabled={!position.current||bookmarkBusy||!!bookmarkEdit} onClick={()=>setBookmarkEdit({title:'',position:position.current!})}><Plus size={15}/>添加书签</button></div>
        {!position.current&&<p>本书无文字定位，无法添加书签。</p>}
        {bookmarkEdit&&<form onSubmit={e=>{e.preventDefault();void saveBookmark();}}><label>书签标题（可选）<input autoFocus value={bookmarkEdit.title} disabled={bookmarkBusy} onChange={e=>setBookmarkEdit({...bookmarkEdit,title:e.target.value})}/></label><button disabled={bookmarkBusy} type="submit">保存书签</button><button disabled={bookmarkBusy} type="button" onClick={()=>{setBookmarkEdit(null);setError('');}}>取消编辑</button></form>}
        {data.reader.bookmarkCount===0&&<p>本书还没有书签</p>}
        {(bookmarkList.page?.items??[]).map(b=><div className="bookmark" key={b.bookmarkId}><button className="outline-link" onClick={()=>visit(b.position)}>{b.title??`内容进度 ${Math.round(contentProgress(data.content,b.position)*100)}%`}</button><button disabled={bookmarkBusy||!!bookmarkEdit} onClick={()=>setBookmarkEdit({id:b.bookmarkId,title:b.title??'',position:b.position})}>改名</button><button disabled={bookmarkBusy||!!bookmarkEdit} onClick={()=>void saveBookmark(b.bookmarkId)}>移除</button></div>)}
        <PageEnd more={bookmarkList.more} hasMore={!!bookmarkList.page?.next} loading={bookmarkList.loading} error={bookmarkList.error} retry={bookmarkList.retry}/></div>}<button className="drawer-close" onClick={()=>setDrawer(null)}>收起知识台</button></aside>);
  return <section className="reader-view" aria-label="阅读工作台" inert={disabled||bookmarkBusy||noteBusy||!!pageActions?.locked}>
    {thoughtDialog&&<ThoughtDialog quote={thoughtDialog.quote} text={thoughtDialog.text} editing={!!thoughtDialog.thoughtId} busy={noteBusy} pending={hasNotePending} error={noteError} change={text=>setThought({...thoughtDialog,text})} save={saveThought} cancel={()=>{setThought(null);setNoteError('');}} retry={()=>void runNote()} cancelPending={cancelPending}/>}
    {narrow&&drawer&&<div className="drawer-backdrop" onClick={()=>setDrawer(null)}/>}
    {noteError&&<div role="alert" className="error">{noteError}{hasNotePending&&<><button onClick={()=>void runNote()}>核对并重试笔记保存</button><button onClick={cancelPending}>取消待处理操作</button></>}</div>}
    {detailError&&<div role="alert" className="error">{detailError}<button onClick={()=>setDetailRetry(n=>n+1)}>重试读取当前笔记</button></div>}
    {anchors.error&&<div role="alert" className="error">{anchors.error}<button onClick={anchors.retry}>重试读取原文标记</button></div>}
    {error&&<div role="alert" className="error">{error}<button onClick={()=>void flush()}>重试保存</button></div>}
    <div className="reader-columns">
      {narrow?<>{center}{knowledge}</>:<ConfigProvider theme={{zeroRuntime:true,hashed:false,cssVar:{key:"ichlese"}}}><Splitter className="reader-splitter" onResize={sizes=>panel({knowledgeCollapsed:sizes[1]===0,...(sizes[1]>0?{knowledgeWidth:Math.round(sizes[1])}:{})})}>
        <Splitter.Panel min={390}>{center}</Splitter.Panel>
        <Splitter.Panel size={panels.knowledgeCollapsed?0:panels.knowledgeWidth} min={280} max={560} collapsible={{start:true,end:false}}>{knowledge}</Splitter.Panel>
      </Splitter></ConfigProvider>}
    </div>
  </section>;
});
