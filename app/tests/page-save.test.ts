import {attemptNote} from '../renderer/note-save.js';
import type {NotesBridge} from '../shared/notes.js';
import {test,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {notesFixture} from './notes-fixture.js';
import {PageSession,orderedPageWrite} from '../renderer/page-save.js';
import type {Ready} from '../shared/bridge.js';
import type {PageState,PagesBridge} from '../shared/pages.js';
function fixture(){const f=notesFixture(),pageId=randomUUID();let ready:Ready={...f.store.read(),kind:'ready' as const,session:randomUUID(),directory:f.root,startupLocationSaved:true};
 const wrap=(s:ReturnType<typeof f.store.getPage>):PageState=>({...s,workspace:{...ready,...s.workspace}});const initial=wrap(f.store.createPage(0,pageId,{kind:'free'}).state);ready=initial.workspace;
 const bridge:Pick<PagesBridge,'getPage'|'savePage'>={getPage:async(_s,id)=>({ok:true,value:wrap(f.store.getPage(id))}),savePage:async(_s,r,id,e,saveId,target)=>{try{const result=f.store.savePage(r,id,e,saveId,target);return {ok:true,value:{...result,state:wrap(result.state)}};}catch(error){return {ok:false,code:(error as Error).message};}}};
 const session=new PageSession(initial,bridge,()=>ready,s=>{if(s.workspace.revision>=ready.revision)ready=s.workspace;});return {...f,session,bridge,ready:()=>ready};}
function edit(s:PageSession,text:string){s.editor.change(text,s.editor.document);s.edited();}
test('real save keeps edits made after frozen send, without clearing actual undo',async()=>{
 const f=fixture(),original=f.bridge.savePage;let release!:()=>void;const paused=new Promise<void>(r=>{release=r;});let entered!:()=>void;const started=new Promise<void>(r=>{entered=r;});let calls=0;
 f.bridge.savePage=async(...args)=>{if(++calls===1){entered();await paused;}return original(...args);};edit(f.session,'one');const saving=f.session.flush();await started;edit(f.session,'two');release();expect(await saving).toBe(true);expect(f.session.editor.title).toBe('two');expect(f.store.getPage(f.session.state.page.pageId).page.title).toBe('two');expect(f.session.editor.undo()).toBe(true);expect(f.session.editor.title).toBe('one');f.session.end();f.store.close();
});
test('postcommit response loss reconciles actual complete snapshot, no duplicate revision',async()=>{
 const f=fixture(),original=f.bridge.savePage;f.bridge.savePage=async(...args)=>{const result=await original(...args);return result.ok?{ok:false,code:'io-failed'}:result;};edit(f.session,'lost response');expect(await f.session.flush()).toBe(true);expect(f.session.state.documentRevision).toBe(1);expect(f.session.dirty).toBe(false);f.session.end();f.store.close();
});
test('known rejected payload cannot be washed into success by same target read',async()=>{
 const f=fixture();f.bridge.savePage=async()=>({ok:false,code:'invalid-page-document'});edit(f.session,'rejected');expect(await f.session.flush()).toBe(false);expect(f.session.dirty).toBe(true);expect(f.session.error).toBe('invalid-page-document');f.session.closing=true;f.store.close();
});
test('stale global revision refreshes a known not-applied request, while stale page document conflicts',async()=>{
 const f=fixture(),other=randomUUID();f.store.createPage(f.store.read().revision,other,{kind:'free'});edit(f.session,'rebase global');expect(await f.session.flush()).toBe(true);expect(f.session.state.documentRevision).toBe(1);f.session.end();f.store.close();
});

test('known not-applied retry retains exact frozen payload while subsequent input remains a separate draft',async()=>{
 const f=fixture(),original=f.bridge.savePage,payloads:unknown[][]=[];let fail=true;f.bridge.savePage=async(...args)=>{payloads.push(structuredClone(args));return fail?{ok:false,code:'io-failed'}:original(...args);};edit(f.session,'frozen');expect(await f.session.flush()).toBe(false);edit(f.session,'new draft');fail=false;expect(await f.session.flush()).toBe(true);expect(payloads[1]).toEqual(payloads[0]);expect(payloads[2][4]).not.toBe(payloads[1][4]);expect(f.session.editor.title).toBe('new draft');expect(f.store.getPage(f.session.state.page.pageId).page.title).toBe('new draft');f.session.end();f.store.close();
});
test('composition gate prevents closing flush from sending a partial title',async()=>{
 const f=fixture();f.session.composition(true);edit(f.session,'pending');expect(await f.session.flush()).toBe(false);expect(f.store.getPage(f.session.state.page.pageId).documentRevision).toBe(0);f.session.composition(false);expect(await f.session.flush()).toBe(true);f.session.end();f.store.close();
});

test('known document conflict preserves the draft and releases unrelated persistent writes',async()=>{
 const f=fixture();edit(f.session,'local draft');f.store.savePage(f.store.read().revision,f.session.state.page.pageId,0,randomUUID(),{title:'external',document:{format:1,blocks:[]},imageTokens:[]});expect(await f.session.flush()).toBe(false);expect(f.session.hasUnknown).toBe(false);expect(f.session.editor.title).toBe('local draft');const other=await orderedPageWrite(async()=>f.store.createPage(f.store.read().revision,randomUUID(),{kind:'free'}));expect(other.kind).toBe('created');f.store.close();
});
test('a stage wait does not own the SQL queue, while final flush includes its legitimate result',async()=>{
 const f=fixture();let finish!:()=>void;f.session.stage=new Promise<void>(resolve=>{finish=()=>{edit(f.session,'stage completed');f.session.stage=undefined;resolve();};});const final=f.session.flush();const navigation=await orderedPageWrite(async()=>f.store.createPage(f.store.read().revision,randomUUID(),{kind:'free'}));expect(navigation.kind).toBe('created');finish();expect(await final).toBe(true);expect(f.session.state.page.title).toBe('stage completed');f.session.end();f.store.close();
});

test('an old body confirmation never rolls back a newer real source count',async()=>{
 const f=fixture(),original=f.bridge.savePage;let release!:()=>void,entered!:()=>void;const paused=new Promise<void>(r=>{release=r;}),started=new Promise<void>(r=>{entered=r;});f.bridge.savePage=async(...args)=>{const result=await original(...args);entered();await paused;return result;};edit(f.session,'body confirmed later');const saving=f.session.flush();await started;
 for(let i=0;i<5;i++){const noteId=randomUUID();f.store.createNote(f.store.read().revision,f.bookId,noteId,randomUUID(),{start:f.p(i),end:f.p(i+1)},{kind:'marker',marker:{style:'underline',color:'red'}});f.store.setPageLink(f.store.read().revision,noteId,f.session.state.page.pageId,true);}
 const fresh=f.store.getPage(f.session.state.page.pageId);f.session.relations(fresh.sourceCount,{...f.ready(),...fresh.workspace});expect(f.session.state.sourceCount).toBe(5);release();expect(await saving).toBe(true);expect(f.session.state.sourceCount).toBe(5);expect(f.session.editor.title).toBe('body confirmed later');f.session.end();f.store.close();
});


test('a reader note write cannot pass a different page whose actual commit is still unknown',async()=>{
 const f=fixture(),read=f.bridge.getPage,save=f.bridge.savePage;let writes=0;
 f.bridge.savePage=async(...args)=>{await save(...args);return {ok:false,code:'io-failed'};};f.bridge.getPage=async()=>({ok:false,code:'io-failed'});
 const wrap=(v:ReturnType<typeof f.store.inspectNoteIdentity>)=>({...v,workspace:{...f.ready(),...v.workspace}});
 const notes={inspectNoteIdentity:async()=>({ok:true,value:wrap(f.store.inspectNoteIdentity(null))}),setLastMarkerColor:async(_s:string,r:number,color:'blue')=>{writes++;const v=f.store.setLastMarkerColor(r,color);return {ok:true,value:{...v,workspace:{...f.ready(),...v.workspace}}};}} as unknown as NotesBridge;
 try{edit(f.session,'background actual commit');expect(await f.session.flush()).toBe(false);expect(f.session.hasUnknown).toBe(true);
  const action={kind:'color' as const,color:'blue' as const,session:f.ready().session,libraryId:f.ready().libraryId,bookId:f.bookId,revision:f.store.read().revision};
  expect((await attemptNote(notes,action)).ok).toBe(false);expect(writes).toBe(0);
  f.bridge.getPage=read;expect(await f.session.flush()).toBe(true);expect((await attemptNote(notes,{...action,revision:f.store.read().revision})).ok).toBe(true);expect(writes).toBe(1);
 }finally{f.bridge.getPage=read;await f.session.flush();f.session.end();f.store.close();}
});


test('an old successful save cannot mark a new invalid composition draft saved or allow closing',async()=>{
 const f=fixture(),original=f.bridge.savePage;let release!:()=>void,entered!:()=>void;const paused=new Promise<void>(r=>{release=r;}),started=new Promise<void>(r=>{entered=r;});f.bridge.savePage=async(...args)=>{entered();await paused;return original(...args);};edit(f.session,'valid in flight');const saving=f.session.flush();await started;const draft='中'.repeat(400);f.session.fieldDraft('page-title',draft);const closing=f.session.flush();release();
 expect(await saving).toBe(false);expect(await closing).toBe(false);expect(f.session.status).toBe('error');expect(f.session.invalidDrafts.get('page-title')).toBe(draft);expect(f.store.getPage(f.session.state.page.pageId).page.title).toBe('valid in flight');f.session.fieldDraft('page-title');edit(f.session,'corrected');expect(await f.session.flush()).toBe(true);f.session.end();f.store.close();
});
