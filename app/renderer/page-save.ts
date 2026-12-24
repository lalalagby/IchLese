import type {Ready} from '../shared/bridge.js';
import {pageResourceIds,samePageTarget,type PageState,type PageTarget,type PagesBridge,type StagedPageImage} from '../shared/pages.js';
import {pagePreviewCache} from './page-preview.js';
import {PageEditorModel} from './page-editor.js';
type Frozen={session:string;libraryId:string;revision:number;expected:number;saveId:string;target:PageTarget;generation:number};
let queue=Promise.resolve();let unresolved:PageSession|undefined;
const writeListeners=new Set<()=>void>();
export const hasUnknownPageWrite=()=>unresolved?.status==='error';
export function subscribePageWrites(listener:()=>void){writeListeners.add(listener);return()=>{writeListeners.delete(listener);};}
function setUnresolved(value:PageSession|undefined){unresolved=value;writeListeners.forEach(fn=>fn());}
export function orderedPageWrite<T>(operation:()=>Promise<T>):Promise<T>{const task=queue.then(()=>{if(unresolved)throw Error('page-write-unresolved');return operation();});queue=task.then(()=>{},()=>{});return task;}
/** One frozen write at a time across page instances. Drafts and native PM history remain independent. */
export class PageSession {
 readonly instanceId=crypto.randomUUID();readonly editor:PageEditorModel;readonly invalidDrafts=new Map<string,string>();
 generation=0;savedGeneration=0;composing=false;closing=false;ended=false;status:'saved'|'saving'|'error'='saved';error='';
 state:PageState;private relationRevision:number;images=new Map<string,StagedPageImage>();published=new Set<string>();
 private frozen?:Frozen;private running?:Promise<boolean>;private draining?:Promise<boolean>;private conflict=false;private timer?:ReturnType<typeof setTimeout>;
 private listeners=new Set<()=>void>();private rebaseUsed=false;stage?:Promise<void>;
 constructor(initial:PageState,private bridge:Pick<PagesBridge,'savePage'|'getPage'>,private ready:()=>Ready,private accept:(state:PageState,titleChanged?:boolean,pageChanged?:boolean)=>void,peers:()=>PageEditorModel[]=()=>[]){this.state=initial;this.relationRevision=initial.workspace.revision;this.editor=new PageEditorModel(initial.page.title,initial.document,peers);pageResourceIds(initial.document).forEach(id=>this.published.add(id));}
 subscribe(listener:()=>void){this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};}
 notify(){this.listeners.forEach(fn=>fn());if(unresolved===this)writeListeners.forEach(fn=>fn());}
 relations(count:number,ready:Ready){if(ready.session===this.state.workspace.session&&ready.libraryId===this.state.workspace.libraryId&&ready.revision>=this.relationRevision){this.relationRevision=ready.revision;this.state={...this.state,sourceCount:count};this.notify();}}
 previewKey(resourceId:string){return this.state.workspace.session+':'+resourceId;}
 get hasUnknown(){return unresolved===this;}
 get dirty(){return this.generation>this.savedGeneration;}
 fieldDraft(id:string,text?:string){if(text===undefined)this.invalidDrafts.delete(id);else this.invalidDrafts.set(id,text);if(this.invalidDrafts.size){clearTimeout(this.timer);this.status='error';this.error='invalid-field-draft';}else if(this.error==='invalid-field-draft'){this.error='';this.status=this.dirty?'saving':'saved';if(this.dirty)this.schedule();}this.notify();}
 edited(){this.generation++;const fields=new Set(['page-title']);this.editor.state.doc.descendants(n=>{if(n.attrs.id)fields.add(n.attrs.id);});for(const id of this.invalidDrafts.keys())if(!fields.has(id))this.invalidDrafts.delete(id);const retained=this.editor.resourceIds;for(const [id]of this.images)if(!this.published.has(id)&&!retained.has(id)&&!(this.frozen&&pageResourceIds(this.frozen.target.document).includes(id))){pagePreviewCache.release(this.previewKey(id));this.images.delete(id);}this.error=this.invalidDrafts.size?'invalid-field-draft':'';this.status=this.invalidDrafts.size?'error':'saving';this.schedule();this.notify();}
 schedule(){clearTimeout(this.timer);if(!this.composing&&!this.closing&&!this.ended&&!this.invalidDrafts.size)this.timer=setTimeout(()=>{void this.flush();},500);}
 composition(active:boolean){this.composing=active;if(active)clearTimeout(this.timer);else if(this.dirty)this.schedule();}
 addImage(image:StagedPageImage){const preview=pagePreviewCache.retain(this.previewKey(image.resourceId),image.preview);this.images.set(image.resourceId,{...image,preview});}
 discardImage(resourceId:string){if(!this.published.has(resourceId)){pagePreviewCache.release(this.previewKey(resourceId));this.images.delete(resourceId);}}
 private freeze(){const r=this.ready();if(r.session!==this.state.workspace.session||r.libraryId!==this.state.workspace.libraryId)throw Error('stale-session');const document=this.editor.document;return {session:r.session,libraryId:r.libraryId,revision:r.revision,expected:this.state.documentRevision,saveId:crypto.randomUUID(),generation:this.generation,target:{title:this.editor.title,document,imageTokens:pageResourceIds(document).filter(id=>!this.published.has(id)).map(id=>{const image=this.images.get(id);if(!image)throw Error('image-not-ready');return image.token;})}};}
 private confirmed(state:PageState,f:Frozen){
  if(state.workspace.session!==f.session||state.workspace.libraryId!==f.libraryId||state.page.pageId!==this.state.page.pageId||state.workspace.revision<f.revision||state.documentRevision<f.expected)throw Error('identity-conflict');
  const same=samePageTarget({title:state.page.title,document:state.document},{title:f.target.title,document:f.target.document});
  if(state.lastSaveId===f.saveId){if(state.documentRevision!==f.expected+1||!same)throw Error('identity-conflict');return 'saved';}
  if(state.documentRevision===f.expected&&same&&!f.target.imageTokens.length)return 'unchanged';
  if(state.documentRevision!==f.expected)throw Error('stale-page-document');
  if(same)throw Error('invalid-page-image');return state.workspace.revision===f.revision?'retry':'fresh';
 }
 private promote(state:PageState,f:Frozen){const titleChanged=this.state.page.title!==state.page.title,pageChanged=this.state.documentRevision!==state.documentRevision;this.state={...state,sourceCount:state.workspace.revision>=this.relationRevision?state.sourceCount:this.state.sourceCount};this.relationRevision=Math.max(this.relationRevision,state.workspace.revision);this.accept(this.state,titleChanged,pageChanged);this.savedGeneration=Math.max(this.savedGeneration,f.generation);pageResourceIds(f.target.document).forEach(id=>{if(!this.published.has(id))pagePreviewCache.release(this.previewKey(id));this.published.add(id);});this.frozen=undefined;if(unresolved===this)setUnresolved(undefined);}
 private async read(f:Frozen){const read=await this.bridge.getPage(f.session,this.state.page.pageId);if(!read.ok)throw Error(read.code);let outcome:ReturnType<PageSession['confirmed']>;try{outcome=this.confirmed(read.value,f);}catch(error){if(error instanceof Error&&error.message==='stale-page-document'){this.frozen=undefined;if(unresolved===this)setUnresolved(undefined);this.conflict=true;}throw error;}this.accept(read.value,false,false);if(outcome==='saved'||outcome==='unchanged')this.promote(read.value,f);else{if(unresolved===this)setUnresolved(undefined);if(outcome==='fresh'){this.state={...read.value,sourceCount:read.value.workspace.revision>=this.relationRevision?read.value.sourceCount:this.state.sourceCount};this.relationRevision=Math.max(this.relationRevision,read.value.workspace.revision);this.frozen=undefined;}}return outcome;}
 private async send(){
  if(unresolved&&unresolved!==this)throw Error('page-write-unresolved');
  if(this.frozen){const outcome=await this.read(this.frozen);if(outcome==='saved'||outcome==='unchanged')return;if(outcome==='fresh'){if(this.rebaseUsed)throw Error('stale-revision');this.rebaseUsed=true;}}
  this.frozen??=this.freeze();const f=this.frozen;setUnresolved(this);
  let written;
  try{written=await this.bridge.savePage(f.session,f.revision,this.state.page.pageId,f.expected,f.saveId,f.target);}catch{const outcome=await this.read(f);if(outcome==='saved'||outcome==='unchanged')return;throw Error('io-failed');}
  if(written.ok){const outcome=this.confirmed(written.value.state,f);if(outcome!=='saved'&&outcome!=='unchanged')throw Error('identity-conflict');this.promote(written.value.state,f);return;}
  if(['invalid-page','invalid-page-document','invalid-page-title','invalid-page-image','identity-conflict','page-budget','revision-exhausted','stale-page-document','page-not-found','stale-session'].includes(written.code)){this.frozen=undefined;setUnresolved(undefined);if(written.code==='stale-page-document')this.conflict=true;throw Error(written.code);}
  const outcome=await this.read(f);if(outcome==='saved'||outcome==='unchanged')return;
  if(outcome==='fresh'){if(this.rebaseUsed)throw Error('stale-revision');this.rebaseUsed=true;return;}throw Error(written.code);
 }
 flush(waitStage=true):Promise<boolean>{
  clearTimeout(this.timer);
  if(waitStage&&this.stage){if(this.draining)return this.draining;this.draining=this.stage.then(()=>this.flush(false),e=>{this.status='error';this.error=e instanceof Error?e.message:'image-not-ready';this.notify();return false;}).finally(()=>{this.draining=undefined;});return this.draining;}if(this.running)return this.running;
  const operation=async()=>{this.rebaseUsed=false;try{if(this.ended)return true;for(;;){if(this.composing)throw Error('composition-active');if(this.invalidDrafts.size)throw Error('invalid-field-draft');if(this.conflict&&this.dirty)throw Error('stale-page-document');if(!this.dirty&&!this.frozen)break;await this.send();}this.status='saved';this.error='';return true;
   }catch(e){this.status='error';this.error=e instanceof Error?e.message:'io-failed';return false;}finally{this.notify();}};
  const task=queue.then(operation);queue=task.then(()=>{});this.running=task.finally(()=>{this.running=undefined;});return this.running;
 }
 end(){if(this.dirty||this.frozen||this.stage||this.invalidDrafts.size)throw Error('page-still-pending');clearTimeout(this.timer);this.ended=true;for(const id of this.images.keys())if(!this.published.has(id))pagePreviewCache.release(this.previewKey(id));this.images.clear();this.listeners.clear();}
}
