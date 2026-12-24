import { parentPort, workerData } from 'node:worker_threads';
import { LibraryService } from './service.js';
import { errorCode, LibraryError } from './errors.js';
const service = new LibraryService(workerData.profile, workerData.version);
let queue = Promise.resolve();
let thumbnailQueue=Promise.resolve();
type SearchMessage={id:number;command:string;args:unknown[]};
let acceptedSearchIntent=0;
let searchGeneration=0,searchRunning=false,latestSearch:SearchMessage|undefined;
function searchMessage(message:SearchMessage){
 if(message.args[3]!==acceptedSearchIntent){parentPort!.postMessage({id:message.id,result:{ok:false,code:'superseded'}});return;}
 searchGeneration++;if(latestSearch)parentPort!.postMessage({id:latestSearch.id,result:{ok:false,code:'superseded'}});latestSearch=message;
 if(searchRunning)return;searchRunning=true;
 void(async()=>{try{while(latestSearch){const request=latestSearch,generation=searchGeneration;latestSearch=undefined;await queue;try{const value=await service.searchLibrary(request.args[0] as string,request.args[1],request.args[2] as import('../../shared/search.js').SearchCursor|null,()=>generation===searchGeneration);parentPort!.postMessage({id:request.id,result:{ok:true,value}});}catch(error){parentPort!.postMessage({id:request.id,result:{ok:false,code:errorCode(error)}});}}}finally{searchRunning=false;}})();
}
parentPort!.on('message', (message: { id: number; command: string; args: unknown[] }) => {
  if(message.command==='search-intent'||message.command==='search-stop'){searchGeneration++;if(message.command==='search-intent')acceptedSearchIntent=message.args[0] as number;if(latestSearch){parentPort!.postMessage({id:latestSearch.id,result:{ok:false,code:'superseded'}});latestSearch=undefined;}return;}
  if(message.command==='search-library'){searchMessage(message);return;}
  if(['close','activate','retry','transfer-start'].includes(message.command))searchGeneration++;
  if(message.command==='book-cover'){
    // Serialize thumbnail decoding separately so navigation never waits for a shelf of images.
    const precedingWrites=queue;
    thumbnailQueue=thumbnailQueue.then(async()=>{
      try{
        await precedingWrites;
        const value=await service.getBookCover(...message.args as Parameters<LibraryService['getBookCover']>);
        parentPort!.postMessage({id:message.id,result:{ok:true,value}});
      }catch(error){parentPort!.postMessage({id:message.id,result:{ok:false,code:errorCode(error)}});}
    });
    return;
  }
  if(message.command==='pages-stage-image'){
    // Await preceding SQL, then leave the single writer queue free during decoding.
    void queue.then(async()=>{try{const value=await service.stagePageImage(...message.args as Parameters<LibraryService['stagePageImage']>);parentPort!.postMessage({id:message.id,result:{ok:true,value}});}catch(error){parentPort!.postMessage({id:message.id,result:{ok:false,code:errorCode(error)}});}});return;
  }
  if(message.command==='transfer-get'||message.command==='transfer-cancel'){
    try{const value=message.command==='transfer-get'?service.getTransfer(message.args[0] as string):service.cancelTransfer(message.args[0] as string);parentPort!.postMessage({id:message.id,result:{ok:true,value}});}catch(error){parentPort!.postMessage({id:message.id,result:{ok:false,code:errorCode(error)}});}return;
  }
  if (message.command === 'cancel-conversion') {
    try { service.cancelConversion(message.args[0] as string); parentPort!.postMessage({id:message.id,result:{ok:true}}); }
    catch(e) { parentPort!.postMessage({id:message.id,result:{ok:false,code:errorCode(e)}}); }
    return;
  }
  queue = queue.then(async () => {
    try {
      let value: unknown;
      const a = message.args;
      switch (message.command) {
        case 'transfer-choose':value=await service.chooseTransfer(...a as Parameters<LibraryService['chooseTransfer']>);break;
        case 'transfer-start':value=await service.startTransfer(...a as Parameters<LibraryService['startTransfer']>);break;
        case 'pages-read-image':value=await service.readPageImage(...a as Parameters<LibraryService['readPageImage']>);break;
        case 'pages-link':value=service.setPageLink(...a as Parameters<LibraryService['setPageLink']>);break;
        case 'pages-links':value=service.listPageLinks(...a as Parameters<LibraryService['listPageLinks']>);break;
        case 'pages-get':value=service.getPage(...a as Parameters<LibraryService['getPage']>);break;
        case 'pages-list':value=service.listPages(...a as Parameters<LibraryService['listPages']>);break;
        case 'pages-create':value=service.createPage(...a as Parameters<LibraryService['createPage']>);break;
        case 'pages-save':value=service.savePage(...a as Parameters<LibraryService['savePage']>);break;
        case 'pages-inspect':value=service.inspectPageWrite(...a as Parameters<LibraryService['inspectPageWrite']>);break;
        case 'notes-add-thought':value=service.addThought(...a as Parameters<LibraryService['addThought']>);break;
        case 'notes-update-thought':value=service.updateThought(...a as Parameters<LibraryService['updateThought']>);break;
        case 'notes-get':value=service.getNote(...a as Parameters<LibraryService['getNote']>);break;
        case 'notes-replies':value=service.listNoteReplies(...a as Parameters<LibraryService['listNoteReplies']>);break;
        case 'notes-anchors':value=service.listNoteAnchors(...a as Parameters<LibraryService['listNoteAnchors']>);break;
        case 'notes-bookmarks':value=service.listBookmarks(...a as Parameters<LibraryService['listBookmarks']>);break;
        case 'notes-identity':value=service.inspectNoteIdentity(...a as Parameters<LibraryService['inspectNoteIdentity']>);break;
        case 'notes-list':value=service.listNotes(...a as Parameters<LibraryService['listNotes']>);break;
        case 'notes-create':value=service.createNote(...a as Parameters<LibraryService['createNote']>);break;
        case 'notes-marker':value=service.setNoteMarker(...a as Parameters<LibraryService['setNoteMarker']>);break;
        case 'notes-delete':value=service.deleteNote(...a as Parameters<LibraryService['deleteNote']>);break;
        case 'notes-color':value=service.setLastMarkerColor(...a as Parameters<LibraryService['setLastMarkerColor']>);break;
        case 'original-pdf':value=service.getOriginalPdf(a[0] as string,a[1] as string);break;
        case 'add-bookmark':value=service.addBookmark(a[0] as string,a[1] as string,a[2] as number,a[3] as import('../../shared/reader.js').Position,a[4] as string|null);break;
        case 'rename-bookmark':value=service.renameBookmark(a[0] as string,a[1] as string,a[2] as number,a[3] as string,a[4] as string|null);break;
        case 'remove-bookmark':value=service.removeBookmark(a[0] as string,a[1] as string,a[2] as number,a[3] as string);break;
        case 'reader': value=service.getReader(a[0] as string,a[1] as string);break;
        case 'save-reader':value=service.saveReader(...a as Parameters<LibraryService['saveReader']>);break;
        case 'reader-settings':value=service.getReaderSettings(a[0] as string);break;
        case 'save-theme':value=service.saveReaderTheme(...a as Parameters<LibraryService['saveReaderTheme']>);break;
        case 'change-book-cover':value=await service.changeBookCover(...a as Parameters<LibraryService['changeBookCover']>);break;
        case 'upgrade-info': value=await service.upgradeInfo(a[0] as string|undefined);break;
        case 'removed-books':value=service.removedBooks(a[0] as string);break;
        case 'retry-cleanup':value=service.retryCleanup(a[0] as string);break;
        case 'removal-impact':value=service.removalImpact(a[0] as string,a[1] as string);break;
        case 'change-removal':value=service.changeRemoval(...a as Parameters<LibraryService['changeRemoval']>);break;
        case 'books': value = service.listBooks(a[0] as string); break;
        case 'book': value = service.encodedBook(a[0] as string, a[1] as string); break;
        case 'prepare-import': value = await service.prepareImport(a[0] as string, a[1] as string); break;
        case 'confirm-import': value = service.confirmImport(a[0] as string, a[1] as string); break;
        case 'cancel-import': value = service.cancelImport(a[0] as string, a[1] as string); break;
        case 'image': value = service.image(a[0] as string, a[1] as string, a[2] as string, a[3] as boolean); break;
        case 'start': value = await service.start(); break;
        case 'inspect': value = await service.inspect(a[0] as string); break;
        case 'activate': value = await service.activate(a[0] as string, a[1] as 'open' | 'create' | 'upgrade',a[2] as string|undefined); break;
        case 'retry': value = await service.retry(); break;
        case 'get': value = service.get(a[0] as string); break;
        case 'save': value = service.save(...a as Parameters<LibraryService['save']>); break;
        case 'close': service.close(); break;
        default: throw new LibraryError('invalid-command');
      }
      parentPort!.postMessage({ id: message.id, result: { ok: true, value } });
    } catch (e) {
      if(e instanceof LibraryError&&e.code==='worker-failed'){service.close();process.exit(1);}
      parentPort!.postMessage({ id: message.id, result: { ok: false, code: errorCode(e), libraryCreated: e instanceof LibraryError && e.libraryCreated } });
    }
  });
});
