import {orderedPageWrite} from './page-save.js';
import type {NotesBridge,NoteSummary,NoteRange,Marker,MarkerColor,InitialNote,Thought,NoteIdentityQuery,NoteIdentityState} from '../shared/notes.js';
import type {Ready} from '../shared/bridge.js';
export type NoteIntent=(
 {kind:'create';noteId:string;anchorId:string;range:NoteRange;initial:InitialNote}|
 {kind:'marker';noteId:string;marker:Marker|null;before:NoteSummary}|
 {kind:'add-thought';noteId:string;thoughtId:string;role:Thought['role'];text:string;before:NoteSummary}|
 {kind:'update-thought';noteId:string;thoughtId:string;text:string;before:NoteSummary;beforeThought?:Thought}|
 {kind:'delete';noteId:string;before:NoteSummary}|
 {kind:'color';color:MarkerColor});
export type NoteAction={session:string;libraryId:string;bookId:string;revision:number}&NoteIntent;
type Accepted={workspace:Ready;lastMarkerColor?:MarkerColor;note?:NoteSummary|null};
export type NoteAttempt={ok:true;state:Accepted;noteId?:string;overlap?:string[]}|{ok:false;code:string;state?:Accepted};
export function identityQuery(action:NoteIntent,bookId:string):NoteIdentityQuery|null {
 if(action.kind==='color')return null;
 return {bookId,noteId:action.noteId,anchorId:action.kind==='create'?action.anchorId:action.before.anchorId,thoughtId:action.kind==='create'?(action.initial.kind==='thought'?action.initial.thoughtId:null):'thoughtId' in action?action.thoughtId:null};
}
function outcome(action:NoteAction,state:NoteIdentityState):'saved'|'retry'|'stale-revision'|'identity-conflict' {
 if(state.workspace.libraryId!==action.libraryId||state.workspace.session!==action.session||state.workspace.revision<action.revision)return 'stale-revision';
 const note=state.note,thought=state.thought?.value;
 if(action.kind!=='color'){
  // Check global owners before treating any missing target as a completed deletion.
  if(note&&(note.bookId!==action.bookId||note.noteId!==action.noteId)||state.anchorOwner&&(state.anchorOwner.bookId!==action.bookId||state.anchorOwner.noteId!==action.noteId)||state.thought&&(state.thought.bookId!==action.bookId||state.thought.noteId!==action.noteId))return 'identity-conflict';
  if(note&&(note.anchorId!==(action.kind==='create'?action.anchorId:action.before.anchorId)||JSON.stringify(note.range)!==JSON.stringify(action.kind==='create'?action.range:action.before.range)))return 'identity-conflict';
 }
 let saved=false;
 if(action.kind==='color')saved=state.lastMarkerColor===action.color;
 else if(action.kind==='create') {
  if(note){
   if(JSON.stringify(note.range)!==JSON.stringify(action.range))return 'identity-conflict';
   const initial=action.initial;
   saved=initial.kind==='marker'?note.marker?.style===initial.marker.style&&note.marker?.color===initial.marker.color&&!note.mainThought&&!note.replyCount:note.marker===null&&note.replyCount===0&&note.mainThought?.thoughtId===initial.thoughtId&&thought?.thoughtId===initial.thoughtId&&thought.role==='main'&&thought.text===initial.text;
   if(!saved)return 'identity-conflict';
  }
 }else if(action.kind==='add-thought'){
  saved=!!thought&&thought.thoughtId===action.thoughtId&&thought.role===action.role&&thought.text===action.text;
  if(thought&&!saved)return 'identity-conflict';
 }else if(action.kind==='update-thought'){
  const before=action.beforeThought;
  saved=!!before&&(!action.text.trim()?!thought:!!thought&&thought.thoughtId===before.thoughtId&&thought.role===before.role&&thought.sequence===before.sequence&&thought.createdAt===before.createdAt&&thought.text===action.text);
 }else if(action.kind==='delete')saved=!note;
 else saved=action.marker===null?(!note&&!action.before.mainThought&&!action.before.replyCount||!!note&&note.marker===null):note?.marker?.style===action.marker.style&&note?.marker?.color===action.marker.color;
 if(saved)return 'saved';
 if(state.workspace.revision!==action.revision)return 'stale-revision';
 if('before' in action&&JSON.stringify(note)!==JSON.stringify(action.before))return 'stale-revision';
 if(action.kind==='update-thought'&&JSON.stringify(thought)!==JSON.stringify(action.beforeThought))return 'stale-revision';
 if(action.kind==='create'&&(state.anchorOwner||state.thought))return 'identity-conflict';
 return 'retry';
}
export async function attemptNote(bridge:NotesBridge,action:NoteAction,retry=false):Promise<NoteAttempt> {
 const read=async()=>{const r=await bridge.inspectNoteIdentity(action.session,identityQuery(action,action.bookId));if(!r.ok)throw Error(r.code);return r.value;};
 const result=(state:Accepted):NoteAttempt=>({ok:true,state,...action.kind!=='color'?{noteId:action.noteId}:{}});
 const reconcile=async(code:string):Promise<NoteAttempt>=>{const state=await read(),match=outcome(action,state);return match==='saved'?result(state):{ok:false,code:match==='retry'?code:match,state};};
 try {
  if(retry){const state=await read(),match=outcome(action,state);if(match==='saved')return result(state);if(match!=='retry')return {ok:false,code:match,state};}
  const s=action.session,r=action.revision,b=action.bookId;
  const written=await orderedPageWrite(async()=>action.kind==='create'?bridge.createNote(s,r,b,action.noteId,action.anchorId,action.range,action.initial)
   :action.kind==='marker'?bridge.setNoteMarker(s,r,b,action.noteId,action.marker)
   :action.kind==='add-thought'?bridge.addThought(s,r,b,action.noteId,action.thoughtId,action.role,action.text)
   :action.kind==='update-thought'?bridge.updateThought(s,r,b,action.noteId,action.thoughtId,action.text)
   :action.kind==='delete'?bridge.deleteNote(s,r,b,action.noteId):bridge.setLastMarkerColor(s,r,action.color));
  if(!written.ok)return await reconcile(written.code);
  const value=written.value;
  if('kind' in value&&value.kind==='overlap')return {ok:true,state:{workspace:value.workspace},overlap:value.noteIds};
  const accepted='kind' in value?value.saved:value;
  if(accepted.workspace.session!==s||accepted.workspace.libraryId!==action.libraryId||accepted.workspace.revision<r)return await reconcile('stale-revision');
  // A committed acknowledgement is sufficient; subsequent display failures do not reopen the write.
  const note=('note' in accepted?accepted.note:null) as NoteSummary|null,thought=('thought' in accepted?accepted.thought:null) as Thought|null;
  const proof:NoteIdentityState={workspace:accepted.workspace,lastMarkerColor:accepted.lastMarkerColor,note,anchorOwner:note?{bookId:note.bookId,noteId:note.noteId}:null,thought:thought&&note?{bookId:note.bookId,noteId:note.noteId,value:thought}:null};
  const changed=action.kind==='create'||action.kind==='add-thought'||action.kind==='delete'||action.kind==='update-thought'&&action.text!==action.beforeThought?.text||action.kind==='marker'&&JSON.stringify(action.marker)!==JSON.stringify(action.before.marker);
  if(changed&&accepted.workspace.revision<=r||outcome(action,proof)!=='saved')return await reconcile('io-failed');
  return result(accepted);
 }catch(error){try{return await reconcile((error as Error).message);}catch{return {ok:false,code:(error as Error).message};}}
}
