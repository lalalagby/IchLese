import React,{useEffect,useRef,useState} from 'react';
import type {SearchItem} from '../shared/search.js';
import type {Ready} from '../shared/bridge.js';
import type {Tab} from '../shared/workspace.js';
import {tabKey} from '../shared/workspace.js';
import type {NoteSummary} from '../shared/notes.js';
import type {PageSource,PageState} from '../shared/pages.js';
import {NotesOverview} from './NotesOverview.js';
import {BookLibrary,type LibraryDisplay} from './BookLibrary.js';
import {Reader,type ReaderHandle} from './Reader.js';
import {Pages,titleLabel} from './Pages.js';
import {PageActionsContext,PageSources,PageLinkPicker,type PageActions} from './PageLinks.js';
import {PageSession,orderedPageWrite,hasUnknownPageWrite,subscribePageWrites} from './page-save.js';
import './page-style.css';
const pageIdOf=(tab:Tab|undefined)=>tab?.kind==='page'?tab.objectId:undefined;
export type AppearanceCommands={
 libraryChanged:(value:Ready)=>void;
 preview:(bookId:string)=>Promise<boolean>;
 adopt:(value:{settings:import('../shared/reader.js').ReaderSettings;workspace:Ready})=>void;
};
type Destination='library'|'reader'|'location'|'notes'|'pages';
export function BookWorkspace({initial,onLocation,closeRef,navigationRef,searchRef,onWorkspace,onView,appearance,display,setDisplay}:{display:LibraryDisplay;setDisplay:(display:LibraryDisplay)=>void;appearance:React.RefObject<AppearanceCommands|null>;initial:Ready;onLocation:()=>void;closeRef:React.RefObject<()=>Promise<boolean>>;navigationRef:React.RefObject<(destination:Destination)=>void>;searchRef:React.RefObject<(item:SearchItem)=>Promise<boolean>>;onWorkspace:(state:Ready)=>void;onView:(view:'library'|'reader'|'notes'|'pages')=>void}){
 const [view,setView]=useState<'workspace'|'notes'|'pages'>(initial.snapshot.activeTab.kind==='page'?'pages':'workspace'),[openingId,setOpeningId]=useState<string>(),[initialNoteId,setInitialNoteId]=useState<string>();
 const [removedSource,setRemovedSource]=useState<{bookId:string;noteId:string;title:string}>();
 const restoreDialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(removedSource)restoreDialog.current?.showModal();},[removedSource]);
 const [librarySequence,setLibrarySequence]=useState(0);
 const [readerOpenSequence,setReaderOpenSequence]=useState(0);
 const [state,setState]=useState(initial),[error,setError]=useState(''),[busy,setBusy]=useState(false),[titles,setTitles]=useState<Record<string,string>>({}),[pageRevision,setPageRevision]=useState(initial.revision),[linkRevision,setLinkRevision]=useState(initial.revision),[sourceRevision,setSourceRevision]=useState(initial.revision),[picker,setPicker]=useState<string>();
 const latest=useRef(state),reader=useRef<ReaderHandle>(null),navigating=useRef(false),pages=useRef(new Map<string,PageSession>()),creation=useRef<{pageId:string;source:PageSource;uncertain:boolean}|undefined>(undefined);latest.current=state;
 const [pageBlocked,setPageBlocked]=useState(hasUnknownPageWrite);useEffect(()=>subscribePageWrites(()=>setPageBlocked(hasUnknownPageWrite())),[]);
 const linkPending=useRef<{revision:number;noteId:string;pageId:string;linked:boolean}|undefined>(undefined);
 const lastBook=useRef<Tab|undefined>(initial.snapshot.activeTab.kind==='book'?initial.snapshot.activeTab:initial.snapshot.tabs.filter(t=>t.kind==='book').at(-1));
 const lastPage=useRef<string|undefined>(initial.snapshot.activeTab.kind==='page'?initial.snapshot.activeTab.objectId:pageIdOf(initial.snapshot.tabs.filter(t=>t.kind==='page').at(-1)));
 function accept(value:Ready){if(value.session!==latest.current.session||value.libraryId!==latest.current.libraryId||value.revision<latest.current.revision)return;latest.current=value;if(value.snapshot.activeTab.kind==='book')lastBook.current=value.snapshot.activeTab;else if(lastBook.current&&!value.snapshot.tabs.some(t=>tabKey(t)===tabKey(lastBook.current!)))lastBook.current=value.snapshot.tabs.filter(t=>t.kind==='book').at(-1);setState(value);onWorkspace(value);}
 function acceptedPage(value:PageState,titleChanged=false,pageChanged=true){accept(value.workspace);setTitles(old=>({...old,[value.page.pageId]:value.page.title}));if(pageChanged)setPageRevision(old=>Math.max(old,value.workspace.revision));if(titleChanged&&value.sourceCount>0)setLinkRevision(old=>Math.max(old,value.workspace.revision));}
 async function loadPage(pageId:string){let session=pages.current.get(pageId);if(!session){const result=await window.ichlese.getPage(latest.current.session,pageId);if(!result.ok)throw Error(result.code);if(result.value.workspace.session!==latest.current.session||result.value.workspace.libraryId!==latest.current.libraryId)throw Error('stale-session');session=new PageSession(result.value,window.ichlese,()=>latest.current,acceptedPage,()=>[...pages.current.values()].map(s=>s.editor));pages.current.set(pageId,session);acceptedPage(result.value,false,false);}else{const result=await window.ichlese.getPage(latest.current.session,pageId);if(!result.ok)throw Error(result.code);if(result.value.documentRevision!==session.state.documentRevision){session.status='error';session.error='stale-page-document';session.notify();}session.relations(result.value.sourceCount,result.value.workspace);accept(result.value.workspace);}lastPage.current=pageId;return session;}
 async function flushPages(closing=false,waitStage=true){if(linkPending.current||creation.current?.uncertain){setError('请先核对未决的页面创建或关联操作。');return false;}const sessions=[...pages.current.values()];if(closing)for(const s of sessions){s.closing=true;s.notify();}try{for(const s of sessions)if(s.hasUnknown&&!await s.flush(false))return false;if(reader.current&&!await reader.current.flush())return false;for(const s of sessions)if(!await s.flush(waitStage)&&(waitStage||s.hasUnknown))return false;return true;}finally{if(closing)for(const s of sessions){s.closing=false;s.notify();}}}
 useEffect(()=>{closeRef.current=()=>flushPages(true);return()=>{closeRef.current=async()=>true;};},[]);
 async function navigate(tab:Tab|'location'|'notes'|'pages',remove?:Tab,target?:NoteSummary){
  if(navigating.current)return;navigating.current=true;setBusy(true);setOpeningId(target?.noteId);setError('');const closingId=remove?.kind==='page'?remove.objectId:undefined,closingPage=closingId?pages.current.get(closingId):undefined;
  if(closingPage){closingPage.closing=true;closingPage.notify();}
  try{
   if(!await flushPages(false,tab==='location'||remove?.kind==='page'))return;
   if(tab==='location'){onLocation();return;}if(tab==='notes'){setView('notes');onView('notes');return;}
   if(tab==='pages'){if(lastPage.current&&latest.current.snapshot.tabs.some(t=>t.kind==='page'&&t.objectId===lastPage.current))tab={kind:'page',objectId:lastPage.current};else{setView('pages');onView('pages');return;}}
   const destination=tab;if(destination.kind==='page')await loadPage(destination.objectId);
   const result=await orderedPageWrite(async()=>{const current=latest.current;let tabs=current.snapshot.tabs.filter(t=>!remove||tabKey(t)!==tabKey(remove));if(!tabs.some(t=>tabKey(t)===tabKey(destination)))tabs=[...tabs,destination];const next={...current.snapshot,tabs,activeTab:destination};
   const openedBookId=!remove&&destination.kind==='book'?destination.objectId:undefined;
   return target?await window.ichlese.saveReader(current.session,target.bookId,current.revision,{position:target.range.start,workspace:next},openedBookId):await window.ichlese.saveWorkspace(current.session,current.revision,next,openedBookId);
   });
   if(!result.ok)throw Error(result.code);const ready='workspace' in result.value?result.value.workspace:result.value;
   const previous=latest.current.snapshot.activeTab;
   accept(ready);
   if(!target&&destination.kind==='book'&&previous.kind==='book'&&previous.objectId===destination.objectId)
     reader.current?.adoptWorkspace({workspace:ready});
   if(closingPage&&closingId){closingPage.end();pages.current.delete(closingId);if(lastPage.current===closingId)lastPage.current=pageIdOf(ready.snapshot.tabs.filter(t=>t.kind==='page').at(-1));}
   // A committed note jump can revisit the active book, including the same note a second time.
   if(target)setReaderOpenSequence(sequence=>sequence+1);
   setInitialNoteId(target?.noteId);setView(tab.kind==='page'?'pages':'workspace');onView(tab.kind==='library'?'library':tab.kind==='page'?'pages':'reader');return true;
  }catch{setError('操作尚未完成，当前草稿已保留，请重试。');}finally{if(closingPage&&!closingPage.ended){closingPage.closing=false;closingPage.notify();}navigating.current=false;setBusy(false);setOpeningId(undefined);}
 }
 async function createPage(source:PageSource={kind:'free'}){
  if(navigating.current)return;const previous=creation.current;
  if(previous&&JSON.stringify(previous.source)!==JSON.stringify(source)){if(previous.uncertain){setError('请先核对之前的页面创建结果。');return;}creation.current=undefined;}
  navigating.current=true;setBusy(true);setError('');let createdId:string|undefined;
  const inspect=async()=>{const intent=creation.current!,current=latest.current,proof=await window.ichlese.inspectPageWrite(current.session,{kind:'creation',pageId:intent.pageId,source:intent.source});
   if(!proof.ok||proof.value.kind!=='creation'||proof.value.workspace.session!==current.session||proof.value.workspace.libraryId!==current.libraryId||proof.value.workspace.revision<current.revision)throw Error('unresolved-creation');
   accept(proof.value.workspace);intent.uncertain=false;if(proof.value.matches===false)throw Error('identity-conflict');return proof.value.matches===true;
  };
  try{
   if(creation.current?.uncertain)await inspect();if(!await flushPages())return;
   creation.current??={pageId:crypto.randomUUID(),source,uncertain:false};const intent=creation.current,current=latest.current;intent.uncertain=true;
   let result=await orderedPageWrite(()=>window.ichlese.createPage(current.session,current.revision,intent.pageId,intent.source));
   if(result.ok)intent.uncertain=false;
   else if(['invalid-page','note-not-found','identity-conflict','revision-exhausted','stale-revision','stale-session'].includes(result.code)){intent.uncertain=false;throw Error(result.code);}
   else if(await inspect()){const read=await window.ichlese.getPage(current.session,intent.pageId);if(read.ok)result={ok:true,value:{kind:'existing',state:read.value}};}
   if(!result.ok)throw Error(result.code);acceptedPage(result.value.state,false,result.value.kind==='created');if(intent.source.kind==='from-note'){setLinkRevision(old=>Math.max(old,result.value.state.workspace.revision));setSourceRevision(old=>Math.max(old,result.value.state.workspace.revision));}createdId=intent.pageId;
  }catch{setError('页面创建或打开尚未完成，请重试；不会重复创建。');}finally{navigating.current=false;setBusy(false);}
  if(createdId){await navigate({kind:'page',objectId:createdId});if(latest.current.snapshot.activeTab.kind==='page'&&latest.current.snapshot.activeTab.objectId===createdId)creation.current=undefined;}
 }

 async function changeLink(noteId:string,pageId:string,linked:boolean):Promise<boolean>{
  if(navigating.current)return false;navigating.current=true;setBusy(true);setError('');
  const acceptFacts=async(ready:Ready,count?:number)=>{accept(ready);setLinkRevision(old=>Math.max(old,ready.revision));setSourceRevision(old=>Math.max(old,ready.revision));const page=pages.current.get(pageId);if(page){if(count!==undefined)page.relations(count,ready);else{const read=await window.ichlese.getPage(ready.session,pageId);if(read.ok){page.relations(read.value.sourceCount,read.value.workspace);accept(read.value.workspace);}}}};
  try{
   if(linkPending.current){if(linkPending.current.noteId!==noteId||linkPending.current.pageId!==pageId||linkPending.current.linked!==linked)throw Error('pending-link');const frozen=linkPending.current,proof=await window.ichlese.inspectPageWrite(latest.current.session,{kind:'link',noteId,pageId});if(!proof.ok)throw Error(proof.code);if(proof.value.kind!=='link'||proof.value.workspace.session!==latest.current.session||proof.value.workspace.libraryId!==latest.current.libraryId||proof.value.workspace.revision<frozen.revision)throw Error('identity-conflict');accept(proof.value.workspace);
    if(proof.value.linked===linked){linkPending.current=undefined;await acceptFacts(proof.value.workspace);return true;}if(proof.value.workspace.revision!==frozen.revision){linkPending.current=undefined;throw Error('stale-revision');}
   }else{if(!await flushPages())return false;linkPending.current={revision:latest.current.revision,noteId,pageId,linked};}
   const frozen=linkPending.current,result=await orderedPageWrite(()=>window.ichlese.setPageLink(latest.current.session,frozen.revision,noteId,pageId,linked));
   if(result.ok){linkPending.current=undefined;await acceptFacts(result.value.workspace,result.value.pageSourceCount);return true;}
   if(['invalid-page','page-not-found','note-not-found','identity-conflict','revision-exhausted'].includes(result.code)){linkPending.current=undefined;throw Error(result.code);}
   const proof=await window.ichlese.inspectPageWrite(latest.current.session,{kind:'link',noteId,pageId});if(!proof.ok||proof.value.kind!=='link')throw Error('unresolved-link');if(proof.value.workspace.session!==latest.current.session||proof.value.workspace.libraryId!==latest.current.libraryId||proof.value.workspace.revision<frozen.revision)throw Error('identity-conflict');accept(proof.value.workspace);
   if(proof.value.linked===linked){linkPending.current=undefined;await acceptFacts(proof.value.workspace);return true;}if(proof.value.workspace.revision!==frozen.revision)linkPending.current=undefined;throw Error(result.code);
  }catch{setError('关联操作尚未确认，原页面和笔记内容已保留，请重试。');return false;}finally{navigating.current=false;setBusy(false);}
 }
 async function openSource(bookId:string,noteId:string,restore=false){if(navigating.current)return;navigating.current=true;setBusy(true);setError('');let note:NoteSummary|undefined;try{if(!await flushPages())return;const removed=await window.ichlese.removedBooks(latest.current.session);
    if(!removed.ok)throw Error(removed.code);
    const book=removed.value.books.find(item=>item.book_id===bookId);
    if(book){
      if(!restore){setRemovedSource({bookId,noteId,title:book.title});return;}
      const restored=await orderedPageWrite(()=>window.ichlese.changeRemoval(latest.current.session,bookId,latest.current.revision,'restore'));
      if(!restored.ok)throw Error(restored.code);
      accept(restored.value.workspace);
    }
    const result=await window.ichlese.getNote(latest.current.session,bookId,noteId);if(!result.ok)throw Error(result.code);note=result.value.note;accept(result.value.workspace);}catch{setError('来源笔记已不存在或读取失败，请刷新来源。');}finally{navigating.current=false;setBusy(false);}if(note)await navigate({kind:'book',objectId:bookId},undefined,note);}
 const actions:PageActions={state,locked:busy||pageBlocked||!!linkPending.current||!!creation.current?.uncertain,pagesVisible:view==='pages',revision:linkRevision,sourceRevision,pagesRevision:pageRevision,accept,changed:ready=>{accept(ready);setLinkRevision(old=>Math.max(old,ready.revision));setSourceRevision(old=>Math.max(old,ready.revision));},create:noteId=>void createPage({kind:'from-note',noteId}),pick:noteId=>setPicker(noteId),open:pageId=>void navigate({kind:'page',objectId:pageId}),unlink:(noteId,pageId)=>void changeLink(noteId,pageId,false),source:(bookId,noteId)=>void openSource(bookId,noteId)};
 // Restore inactive page labels without opening editor sessions or replacing newer titles.
 useEffect(()=>{let active=true;void(async()=>{for(const tab of initial.snapshot.tabs){
  if(!active)return;if(tab.kind!=='page'||initial.snapshot.activeTab.kind==='page'&&initial.snapshot.activeTab.objectId===tab.objectId)continue;
  try{const result=await window.ichlese.getPage(initial.session,tab.objectId);if(!active)return;
   if(result.ok)setTitles(old=>Object.hasOwn(old,tab.objectId)?old:{...old,[tab.objectId]:result.value.page.title});
   else setError(old=>old||'页面标签读取未完成，请重新打开页面核对。');
  }catch{if(active)setError(old=>old||'页面标签读取未完成，请重新打开页面核对。');}
 }})();return()=>{active=false;};},[]);
 useEffect(()=>{onView(initial.snapshot.activeTab.kind==='book'?'reader':initial.snapshot.activeTab.kind==='page'?'pages':'library');if(initial.snapshot.activeTab.kind==='page')void loadPage(initial.snapshot.activeTab.objectId).catch(()=>setError('页面读取失败，请重试打开。'));},[]);
 useEffect(()=>{
   appearance.current={
     libraryChanged:value=>{accept(value);setLibrarySequence(n=>n+1);},
     preview:async bookId=>!!await navigate({kind:'book',objectId:bookId}),
     adopt:value=>{
       if(value.workspace.session!==latest.current.session||value.workspace.revision<latest.current.revision)return;
       accept(value.workspace);reader.current?.adoptWorkspace(value);
     }
   };
   return()=>{appearance.current=null;};
 },[]);
 useEffect(()=>{navigationRef.current=destination=>{const tab=destination==='reader'?lastBook.current:destination==='library'?{kind:'library'} as const:destination;if(tab)void navigate(tab);};},[]);
 useEffect(()=>{searchRef.current=async item=>{
  if(!await flushPages())return false;
  if(item.kind==='note'){const result=await window.ichlese.getNote(latest.current.session,item.bookId,item.noteId);if(!result.ok)return false;return !!await navigate({kind:'book',objectId:item.bookId},undefined,result.value.note);}
  if(item.kind==='book'){const result=await window.ichlese.getBook(latest.current.session,item.bookId);if(!result.ok)return false;return !!await navigate({kind:'book',objectId:item.bookId});}
  return !!await navigate({kind:'page',objectId:item.pageId});
 };},[]);
 const active=state.snapshot.activeTab,selected=active.kind==='page'?pages.current.get(active.objectId):lastPage.current?pages.current.get(lastPage.current):undefined;
 return <PageActionsContext.Provider value={actions}><nav className="workspace-tabs" aria-label="打开的书籍和页面">{state.snapshot.tabs.map(tab=><div key={tabKey(tab)}><button disabled={busy} aria-current={tabKey(active)===tabKey(tab)?'page':undefined} onClick={()=>void navigate(tab)}>{tab.kind==='library'?'书库':tab.kind==='page'?titleLabel(titles[tab.objectId]??'未命名页面'):titles[tab.objectId]??'正在打开…'}</button>{tab.kind!=='library'&&<button disabled={busy} aria-label={tab.kind==='page'?'关闭页面标签':'关闭书籍标签'} onClick={()=>void navigate(tabKey(active)===tabKey(tab)?{kind:'library'}:active,tab)}>×</button>}</div>)}</nav>
 {pageBlocked&&<p role="alert" className="error">页面保存尚未确认，请先核对。<button type="button" onClick={()=>void flushPages(false,false)}>核对页面保存</button></p>}
 {error&&<p role="alert" className="error">{error}{creation.current?.uncertain&&<button type="button" disabled={busy} onClick={()=>void createPage(creation.current!.source)}>核对页面创建</button>}{linkPending.current&&<button type="button" disabled={busy} onClick={()=>{const f=linkPending.current!;void changeLink(f.noteId,f.pageId,f.linked);}}>重试关联操作</button>}</p>}
 <div className="pages-workspace" hidden={view!=='pages'} inert={busy||!!linkPending.current||!!creation.current?.uncertain}><Pages state={state} session={selected} sessions={[...pages.current.values()]} onCreate={()=>void createPage()} onOpen={id=>void navigate({kind:'page',objectId:id})} onReady={accept} revision={pageRevision} sourceView={s=><PageSources session={s}/>}/></div>
 {view==='notes'?<NotesOverview state={state} onState={accept} busy={busy} openingId={openingId} canReturn={!!lastBook.current} onReturn={()=>{if(lastBook.current)void navigate(lastBook.current);}} onOpen={note=>void navigate({kind:'book',objectId:note.bookId},undefined,note)}/>:view==='workspace'&&active.kind==='book'?<Reader initialNoteId={initialNoteId} onAllNotes={()=>void navigate('notes')} ref={reader} disabled={busy} key={active.objectId+':'+readerOpenSequence} state={state} bookId={active.objectId} onSaved={accept} onOpened={book=>{setTitles(old=>({...old,[book.book_id]:book.title}));}}/>:view==='workspace'&&<BookLibrary key={librarySequence} display={display} setDisplay={setDisplay} state={state} onLocation={()=>void navigate('location')} onBooks={books=>setTitles(old=>({...old,...Object.fromEntries(books.map(b=>[b.book_id,b.title]))}))} onOpen={book=>{setTitles(old=>({...old,[book.book_id]:book.title}));void navigate({kind:'book',objectId:book.book_id});}}/>}
 {removedSource&&<dialog ref={restoreDialog} className="page-link-dialog" aria-labelledby="restore-source-title" onCancel={()=>setRemovedSource(undefined)}>
   <h2 id="restore-source-title">来源图书已移除</h2><p>恢复《{removedSource.title}》后可返回原文位置。</p>
   <footer><button onClick={()=>setRemovedSource(undefined)}>取消</button><button className="primary" onClick={()=>{setRemovedSource(undefined);void openSource(removedSource.bookId,removedSource.noteId,true);}}>恢复并返回原文</button></footer></dialog>}
 {picker&&<PageLinkPicker noteId={picker} actions={actions} onClose={()=>setPicker(undefined)} onLink={id=>changeLink(picker,id,true)}/>}
 </PageActionsContext.Provider>;
}
