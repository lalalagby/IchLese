import {test,expect} from 'vitest';
import {attemptNote,type NoteAction} from '../renderer/note-save.js';
import type {NotesBridge,NoteIdentityState,NoteSummary,Thought} from '../shared/notes.js';
const request:NoteAction={kind:'create',session:'s',libraryId:'l',bookId:'b',revision:4,noteId:'n',anchorId:'a',range:{start:{contentId:'c',unitId:'u',offset:0},end:{contentId:'c',unitId:'u',offset:2}},initial:{kind:'marker',marker:{style:'highlight',color:'yellow'}}};
const saved:NoteSummary={noteId:'n',anchorId:'a',bookId:'b',range:request.range,marker:{style:'highlight',color:'yellow'},mainThought:null,replyCount:0,pageCount:0,createdAt:'2026-10-23T00:00:00.000Z',updatedAt:'2026-10-23T00:00:00.000Z',source:{bookTitle:'书',chapterTitle:null,sectionId:'s',quote:'原文',progress:0}};
const state=(revision:number,note:NoteSummary|null=null,thought:Thought|null=null):NoteIdentityState=>({workspace:{session:'s',libraryId:'l',revision} as NoteIdentityState['workspace'],lastMarkerColor:'yellow',note,anchorOwner:note?{bookId:note.bookId,noteId:note.noteId}:null,thought:thought?{bookId:'b',noteId:'n',value:thought}:null});
test('lost response uses direct identity lookup without any page or duplicate creation',async()=>{
 let committed=false,sends=0;
 const bridge={createNote:async()=>{sends++;committed=true;throw Error('io-failed');},inspectNoteIdentity:async()=>({ok:true,value:state(committed?5:4,committed?saved:null)})} as unknown as NotesBridge;
 expect((await attemptNote(bridge,request)).ok).toBe(true);expect(sends).toBe(1);
});
test('known successful acknowledgement does not depend on a subsequent display read',async()=>{
 const bridge={createNote:async()=>({ok:true,value:{kind:'created',saved:{workspace:state(5).workspace,lastMarkerColor:'yellow',note:saved,thought:null}}}),inspectNoteIdentity:async()=>{throw Error('must-not-read');}} as unknown as NotesBridge;
 expect((await attemptNote(bridge,request)).ok).toBe(true);
});
test('retry keeps IDs, payload and revision; later revision cannot resurrect deleted target',async()=>{
 let sends=0;
 const bridge={createNote:async(...args:unknown[])=>{sends++;expect(args.slice(1)).toEqual([4,'b','n','a',request.range,request.initial]);return {ok:false,code:'busy'};},inspectNoteIdentity:async()=>({ok:true,value:state(4)})} as unknown as NotesBridge;
 expect((await attemptNote(bridge,request,true)).ok).toBe(false);expect(sends).toBe(1);
 bridge.inspectNoteIdentity=async()=>({ok:true,value:state(6)});
 expect(await attemptNote(bridge,request,true)).toMatchObject({ok:false,code:'stale-revision'});expect(sends).toBe(1);
});
const thought:Thought={thoughtId:'t',role:'main',sequence:0,text:'原想法',createdAt:saved.createdAt,updatedAt:saved.updatedAt};
test('a reply beyond the first page is reconciled by identity and exact normalized text',async()=>{
 const reply={...thought,role:'reply' as const,sequence:999,text:'回复'},action:NoteAction={kind:'add-thought',session:'s',libraryId:'l',bookId:'b',revision:4,noteId:'n',thoughtId:'t',role:'reply',text:'回复',before:saved};let sends=0;
 const bridge={addThought:async()=>{sends++;throw Error('io-failed');},inspectNoteIdentity:async()=>({ok:true,value:state(5,{...saved,replyCount:999},reply)})} as unknown as NotesBridge;
 expect((await attemptNote(bridge,action)).ok).toBe(true);expect(sends).toBe(1);
 bridge.inspectNoteIdentity=async()=>({ok:true,value:state(5,{...saved,replyCount:999},{...reply,text:'其他内容'})});
 expect(await attemptNote(bridge,action,true)).toMatchObject({ok:false,code:'identity-conflict'});expect(sends).toBe(1);
});
test.each(['create-thought','edit-thought','clear-thought'] as const)('%s confirms committed state, retries unchanged state, and rejects newer state',async kind=>{
 const before={...saved,marker:null,mainThought:thought};
 const action:NoteAction=kind==='create-thought'?{...request,kind:'create',initial:{kind:'thought',thoughtId:'t',text:'新想法'}}:{...request,kind:'update-thought',thoughtId:'t',text:kind==='edit-thought'?' 新想法 ':'',before,beforeThought:thought};
 const afterThought=kind==='clear-thought'?null:{...thought,text:kind==='create-thought'?'新想法':' 新想法 '};
 let actual=state(5,afterThought?{...before,mainThought:afterThought}:null,afterThought),sends=0;
 const write=async(...args:unknown[])=>{sends++;expect(args[1]).toBe(4);throw Error('io-failed');};
 const bridge={createNote:write,updateThought:write,inspectNoteIdentity:async()=>({ok:true,value:actual})} as unknown as NotesBridge;
 expect((await attemptNote(bridge,action)).ok).toBe(true);expect(sends).toBe(1);
 actual=state(4,kind==='create-thought'?null:before,kind==='create-thought'?null:thought);
 expect(await attemptNote(bridge,action,true)).toMatchObject({ok:false,code:'io-failed'});expect(sends).toBe(2);
 actual={...actual,workspace:state(6).workspace};
 expect(await attemptNote(bridge,action,true)).toMatchObject({ok:false,code:'stale-revision'});expect(sends).toBe(2);
 bridge.inspectNoteIdentity=async()=>({ok:false,code:'busy'});expect((await attemptNote(bridge,action,true)).ok).toBe(false);expect(sends).toBe(2);
});
test.each(['anchor','thought'] as const)('global %s ownership conflict takes precedence over absent target',async owner=>{
 let sends=0;const actual=state(5);if(owner==='anchor')actual.anchorOwner={bookId:'other',noteId:'other'};else actual.thought={bookId:'other',noteId:'other',value:thought};
 const bridge={deleteNote:async()=>{sends++;},inspectNoteIdentity:async()=>({ok:true,value:actual})} as unknown as NotesBridge;
 expect(await attemptNote(bridge,{...request,kind:'delete',before:saved},true)).toMatchObject({ok:false,code:'identity-conflict'});expect(sends).toBe(0);
});

test.each(['error-result','rejected-promise'] as const)('failed write and %s identity read retain an unknown result without rejecting',async mode=>{
 const bridge={createNote:async()=>({ok:false,code:'io-failed'}),inspectNoteIdentity:async()=>{if(mode==='rejected-promise')throw Error('worker-failed');return {ok:false,code:'busy'};}} as unknown as NotesBridge;
 await expect(attemptNote(bridge,request)).resolves.toMatchObject({ok:false});
});
test('contradictory success payload requires authoritative identity read',async()=>{
 let reads=0;const bridge={createNote:async()=>({ok:true,value:{kind:'created',saved:{workspace:state(5).workspace,lastMarkerColor:'yellow',note:{...saved,noteId:'wrong'},thought:null}}}),inspectNoteIdentity:async()=>{reads++;return {ok:true,value:state(4)};}} as unknown as NotesBridge;
 expect(await attemptNote(bridge,request)).toMatchObject({ok:false});expect(reads).toBe(1);
});
