import { contextBridge, ipcRenderer, webUtils } from 'electron';
type Request={channel:string;args:unknown[];resolve:(value:any)=>void;reject:(error:unknown)=>void};
const requests:Request[]=[];let running=false,closing=false;
type SearchRequest={args:unknown[];promise:Promise<any>;resolve:(value:any)=>void;reject:(error:unknown)=>void};
let searchDocument:string|undefined;
// Cache once in this preload: a previous document can never obtain the next document's token.
const searchContext=ipcRenderer.invoke('library:search-context').then(result=>{if(result.ok&&typeof result.value==='string')searchDocument=result.value;},()=>{});
let searchIntent=0,searchInFlight=false,activeSearch:SearchRequest|undefined,latestSearch:SearchRequest|undefined;
function sameSearch(request:SearchRequest,args:unknown[]){
 if(request.args[0]!==args[0]||request.args[1]!==args[1])return false;const a=request.args[2],b=args[2];
 if(a===null||b===null)return a===b;if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
 const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(key=>(a as Record<string,unknown>)[key]===(b as Record<string,unknown>)[key]);
}
function pumpSearch(){
 if(searchInFlight||!latestSearch||!searchDocument)return;const request=latestSearch;latestSearch=undefined;activeSearch=request;searchInFlight=true;
 ipcRenderer.invoke('library:search',...request.args,searchDocument).then(request.resolve,request.reject).finally(()=>{activeSearch=undefined;searchInFlight=false;queueMicrotask(pumpSearch);});
}
function invokeSearch(args:unknown[]):Promise<any>{
 if(latestSearch&&sameSearch(latestSearch,args))return latestSearch.promise;
 if(!latestSearch&&activeSearch&&activeSearch.args[3]===searchIntent&&sameSearch(activeSearch,args))return activeSearch.promise;
 const intent=++searchIntent;latestSearch?.resolve({ok:false,code:'superseded'});
 let resolve!:(value:any)=>void,reject!:(error:unknown)=>void;const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});
 const request={args:[...args,intent],promise,resolve,reject};latestSearch=request;
 const send=()=>{if(!searchDocument){request.resolve({ok:false,code:'superseded'});if(latestSearch===request)latestSearch=undefined;return;}ipcRenderer.send('library:search-intent',args[0],intent,searchDocument);queueMicrotask(pumpSearch);};
 if(searchDocument)send();else void searchContext.then(send);return promise;
}
const ordinaryPage=(channel:string)=>['notes:list','notes:get','notes:replies','notes:anchors','notes:bookmarks','pages:list','pages:links'].includes(channel);
function pump(){if(running)return;const request=requests.shift();if(!request)return;running=true;ipcRenderer.invoke(request.channel,...request.args).then(request.resolve,request.reject).finally(()=>{running=false;queueMicrotask(pump);});}
function invoke(channel:string,...args:unknown[]):Promise<any>{
 if(channel==='transfer:get'||channel==='transfer:cancel')return ipcRenderer.invoke(channel,...args);
 if(channel==='library:search')return invokeSearch(args);
 if(closing&&ordinaryPage(channel))return Promise.resolve({ok:false,code:'closing'});
 if(channel==='pages:stage-image'||channel==='library:cover')return closing?Promise.resolve({ok:false,code:'closing'}):ipcRenderer.invoke(channel,...args);
 if(channel==='import:cancel-conversion')return ipcRenderer.invoke(channel,...args);
 if(channel==='notes:list'&&args[2]===null){for(let i=requests.length-1;i>=0;i--){const old=requests[i];if(old.channel===channel&&old.args[0]===args[0]&&(old.args[1] as {bookId:string|null}).bookId===(args[1] as {bookId:string|null}).bookId){requests.splice(i,1);old.resolve({ok:false,code:'superseded'});}}}
 return new Promise((resolve,reject)=>{const request={channel,args,resolve,reject};if(channel==='notes:identity'||channel==='pages:inspect'||channel==='pages:get'||channel==='reader:close-complete')requests.unshift(request);else requests.push(request);queueMicrotask(pump);});
}

const dropListeners = new Set<(result: unknown) => void>();
const closeListeners=new Set<(id:string)=>void>();
let pendingClose:string|undefined;
ipcRenderer.on('reader:close-request',(_event,id:string)=>{closing=true;for(let i=requests.length-1;i>=0;i--)if(ordinaryPage(requests[i].channel)){const [request]=requests.splice(i,1);request.resolve({ok:false,code:'closing'});}pendingClose=id;for(const listener of closeListeners)listener(id);});
ipcRenderer.on('reader:close-cancelled',(_event,id:string)=>{if(pendingClose===id){pendingClose=undefined;closing=false;}});
window.addEventListener('dragover', event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
window.addEventListener('drop', event => {
  if (!event.isTrusted || !event.dataTransfer?.files.length) return;
  event.preventDefault();
  const paths = Array.from(event.dataTransfer.files).map(file => webUtils.getPathForFile(file)).filter(Boolean);
  void invoke('import:dropped', paths).then(result => { for (const listener of dropListeners) listener(result); });
});
contextBridge.exposeInMainWorld('ichlese', Object.freeze({
  chooseTransfer:(kind:string)=>invoke('transfer:choose',kind),
  startTransfer:(operationId:string,selectionId:string,source:unknown)=>invoke('transfer:start',operationId,selectionId,source),
  getTransfer:(operationId:string)=>invoke('transfer:get',operationId),
  cancelTransfer:(operationId:string)=>invoke('transfer:cancel',operationId),
  searchLibrary:(session:string,query:string,cursor:unknown)=>invoke('library:search',session,query,cursor),
  setPageLink:(session:string,revision:number,noteId:string,pageId:string,linked:boolean)=>invoke('pages:link',session,revision,noteId,pageId,linked),
  listPageLinks:(session:string,query:unknown,cursor:unknown)=>invoke('pages:links',session,query,cursor),
  stagePageImage:(session:string,pageId:string)=>invoke('pages:stage-image',session,pageId),
  readPageImage:(session:string,pageId:string,resourceId:string)=>invoke('pages:read-image',session,pageId,resourceId),
  getPage:(session:string,pageId:string)=>invoke('pages:get',session,pageId),
  listPages:(session:string,query:unknown,cursor:unknown)=>invoke('pages:list',session,query,cursor),
  createPage:(session:string,revision:number,pageId:string,source:unknown)=>invoke('pages:create',session,revision,pageId,source),
  savePage:(session:string,revision:number,pageId:string,expectedDocumentRevision:number,saveId:string,target:unknown)=>invoke('pages:save',session,revision,pageId,expectedDocumentRevision,saveId,target),
  inspectPageWrite:(session:string,query:unknown)=>invoke('pages:inspect',session,query),
  addThought:(session:string,revision:number,bookId:string,noteId:string,thoughtId:string,role:string,text:string)=>invoke('notes:add-thought',session,revision,bookId,noteId,thoughtId,role,text),
  updateThought:(session:string,revision:number,bookId:string,noteId:string,thoughtId:string,text:string)=>invoke('notes:update-thought',session,revision,bookId,noteId,thoughtId,text),
  listNotes:(session:string,query:unknown,cursor:unknown)=>invoke('notes:list',session,query,cursor),
  getNote:(session:string,bookId:string,noteId:string)=>invoke('notes:get',session,bookId,noteId),
  listNoteReplies:(session:string,bookId:string,noteId:string,cursor:unknown)=>invoke('notes:replies',session,bookId,noteId,cursor),
  listNoteAnchors:(session:string,bookId:string,window:unknown,cursor:unknown)=>invoke('notes:anchors',session,bookId,window,cursor),
  listBookmarks:(session:string,bookId:string,cursor:unknown)=>invoke('notes:bookmarks',session,bookId,cursor),
  inspectNoteIdentity:(session:string,query:unknown)=>invoke('notes:identity',session,query),
  createNote:(session:string,revision:number,bookId:string,noteId:string,anchorId:string,range:unknown,initial:unknown)=>invoke('notes:create',session,revision,bookId,noteId,anchorId,range,initial),
  setNoteMarker:(session:string,revision:number,bookId:string,noteId:string,marker:unknown)=>invoke('notes:marker',session,revision,bookId,noteId,marker),
  deleteNote:(session:string,revision:number,bookId:string,noteId:string)=>invoke('notes:delete',session,revision,bookId,noteId),
  setLastMarkerColor:(session:string,revision:number,color:string)=>invoke('notes:color',session,revision,color),
  getOriginalPdf:(session:string,id:string)=>invoke('reader:original-pdf',session,id),
  addBookmark:(session:string,id:string,revision:number,position:unknown,title:string|null)=>invoke('reader:add-bookmark',session,id,revision,position,title),
  renameBookmark:(session:string,id:string,revision:number,bookmarkId:string,title:string|null)=>invoke('reader:rename-bookmark',session,id,revision,bookmarkId,title),
  removeBookmark:(session:string,id:string,revision:number,bookmarkId:string)=>invoke('reader:remove-bookmark',session,id,revision,bookmarkId),
  getReader:(session:string,id:string)=>invoke('reader:get',session,id),
  saveReader:(session:string,id:string,revision:number,changes:unknown,openedBookId?:string)=>invoke('reader:save',session,id,revision,changes,openedBookId),
  onCloseRequested:(callback:(id:string)=>void)=>{
    closeListeners.add(callback);if(pendingClose)queueMicrotask(()=>{if(pendingClose&&closeListeners.has(callback))callback(pendingClose);});
    return ()=>closeListeners.delete(callback);
  },
  completeClose:async(id:string,outcome:string)=>{const result=await invoke('reader:close-complete',id,outcome);if(result.ok&&pendingClose===id&&outcome==='cancel'){pendingClose=undefined;closing=false;}return result;},
  onLibraryFailure: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('library:failed', listener);
    return () => ipcRenderer.removeListener('library:failed', listener);
  },
  onFilesDropped: (callback: (result: unknown) => void) => { dropListeners.add(callback); return () => { dropListeners.delete(callback); }; },
  chooseImportFiles: (session: string) => invoke('import:choose',session),
  prepareImport: (session: string, id: string) => invoke('import:prepare',session,id),
  confirmImport: (session: string, token: string) => invoke('import:confirm',session,token),
  cancelConversion: (session: string) => invoke('import:cancel-conversion',session),
  cancelImport: (session: string, id: string) => invoke('import:cancel',session,id),
  changeBookCover:(session:string,id:string,revision:number,action:'choose'|'reset')=>invoke('library:change-cover',session,id,revision,action),
  getBookCover:(session:string,id:string,digest:string)=>invoke('library:cover',session,id,digest),
  getReaderSettings:(session:string)=>invoke('reader:settings',session),
  saveReaderTheme:(session:string,revision:number,theme:string)=>invoke('reader:theme',session,revision,theme),
  removedBooks:(session:string)=>invoke('library:removed-books',session),
  removalImpact:(session:string,id:string)=>invoke('library:removal-impact',session,id),
  retryCleanup:(session:string)=>invoke('library:retry-cleanup',session),
  changeRemoval:(session:string,id:string,revision:number,action:string)=>invoke('library:change-removal',session,id,revision,action),
  listBooks: (session: string) => invoke('library:books',session),
  // Carry the complete validated JSON through both IPC hops; expose the usual object to the renderer.
  getBook: async (session:string,id:string) => {
    const result=await invoke('library:book',session,id);
    if(!result.ok)return result;
    const {book,contentJson}=result.value;
    return {ok:true,value:{book,content:JSON.parse(contentJson)}};
  },
  image: (session: string, id: string, ref: string, preview: boolean) => invoke('library:image',session,id,ref,preview),
  checkUpdate: () => ipcRenderer.invoke('updates:check'),
  openReleases: () => ipcRenderer.invoke('updates:open'),
  getState: () => invoke('library:state'),
  chooseDirectory: () => invoke('library:choose'),
  activate: (selectionId: string, mode: string) => invoke('library:activate', selectionId, mode),
  retry: () => invoke('library:retry'),
  getWorkspace: (session: string) => invoke('library:get', session),
  saveWorkspace: (session: string, revision: number, snapshot: unknown, openedBookId?:string) => invoke('library:save', session, revision, snapshot, openedBookId),
}));
