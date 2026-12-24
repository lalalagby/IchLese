import {mkdirSync,existsSync,renameSync,readdirSync,statSync,realpathSync} from 'node:fs';
import path from 'node:path';
import {noLinks,publishDatabase,inspectStorageDirectory} from './files.js';
import {assertEmptyTarget,availableSpace,digestFile,resourceFiles,copyChecked,makeDirectories,overlappingPaths,archivePath,writeZip,checkZip,extractZip,verifyZip,manifestBytes,manifestByteLimit,manifestFileLimit,type TransferControl,type BackupManifest,type TransferFile} from './transfers.js';
import type {TransferKind,TransferChoice,TransferSource,TransferState,TransferResult} from '../../shared/transfers.js';
import { randomUUID } from 'node:crypto';
import {prepareBookCover,readBookCover} from './book-covers.js';
import {withImageDecoder} from './converter-runtime.js';
import type {ReaderSettings} from '../../shared/reader.js';
import {PageImageService} from './page-images.js';
import { ImportService } from './imports.js';
import { currentFormat, LibraryStore,type VerifiedResource } from './store.js';
import { ActivePointer, inspectDirectory } from './files.js';
import { LibraryError, errorCode } from './errors.js';
import type { ReaderChanges, ReaderState } from '../../shared/reader.js';
import type { Ready, State } from '../../shared/bridge.js';
export class LibraryService {
  private store?: LibraryStore;
  private imports?: ImportService;
  private pageImages?:PageImageService;
  private transferChoice?:{value:TransferChoice;directory:string;file?:string;fileIdentity?:{ino:number;size:number;mtimeMs:number};session:string;used:boolean};
  private transfer?:{state:TransferState;source:TransferSource;selectionId:string;cancellation:AbortController;pointerCommitted:boolean;observed:boolean};
  private frozen=false;
  private session = '';
  private directory = '';
  private startupLocationSaved = false;
  private pointer: ActivePointer;
  constructor(profile: string, private readonly applicationVersion = 'development') { this.pointer = new ActivePointer(profile); }
  current(): Ready {
    if (!this.store) throw new LibraryError('no-library');
    return { kind: 'ready', session: this.session, directory: this.directory, startupLocationSaved: this.startupLocationSaved, ...this.store.read() };
  }
  async start(): Promise<State> {
    try { return this.pointer.read() ? await this.retry() : { kind: 'needs-directory' }; }
    catch (e) { return { kind: 'repair-required', code: errorCode(e) }; }
  }
  async inspect(directory: string) {
    const inspected = await inspectDirectory(directory);
    if (inspected.kind === 'existing') {
      await withImageDecoder(()=>LibraryStore.open(inspected.directory,undefined,true).close());
    }
    return inspected;
  }
  async activate(directory: string, mode: 'create' | 'open' | 'upgrade', expectedId?: string): Promise<Ready> {
    if(this.frozen)throw new LibraryError('busy');
    const checked = await inspectDirectory(directory);
    if ((mode === 'create') !== (checked.kind === 'new-empty')) throw new LibraryError('directory-changed');
    const candidate=mode==='create'?LibraryStore.create(checked.directory):await withImageDecoder(async()=>{
      if(this.frozen)throw new LibraryError('busy');
      if(mode==='upgrade')await LibraryStore.upgrade(checked.directory,expectedId);
      return LibraryStore.open(checked.directory,expectedId);
    });
    try{candidate.retryBookFileDeletions();}catch(error){candidate.close();throw error;}
    let startupLocationSaved: boolean;
    try { this.pointer.write({ libraryId: candidate.libraryId, directory: checked.directory }); startupLocationSaved = true; }
    catch { startupLocationSaved = false; }
    this.pageImages?.close();
    this.store?.close();
    this.store = candidate;
    this.imports = new ImportService(checked.directory, candidate);
    this.pageImages=new PageImageService(checked.directory,candidate);
    this.directory = checked.directory;
    this.startupLocationSaved = startupLocationSaved;
    this.session = randomUUID();
    return this.current();
  }
  async retry() {
    const pointer = this.pointer.read();
    if (!pointer) throw new LibraryError('no-library');
    return this.activate(pointer.directory, 'open', pointer.libraryId);
  }
  async upgradeInfo(directory?:string) {
    const pointer=directory?{directory,libraryId:undefined}:this.pointer.read();
    if(!pointer)throw new LibraryError('no-library');
    return withImageDecoder(()=>{
      const source=LibraryStore.open(pointer.directory,pointer.libraryId,true);
      try{return {directory:pointer.directory,libraryId:source.libraryId,sourceVersion:source.formatVersion,targetVersion:currentFormat};}finally{source.close();}
    });
  }
  cancelConversion(session: string) { this.get(session); this.imports!.cancelConversion();this.pageImages?.cancelActive(); }
  removedBooks(session:string){this.get(session);return this.store!.removedBooks();}
  removalImpact(session:string,id:string){this.get(session);return this.store!.removalImpact(id);}
  changeRemoval(session:string,id:string,revision:number,action:'remove'|'restore'|'purge'){
    this.get(session);
    if(this.imports?.inFlight||this.imports?.pending||this.pageImages?.inFlight)throw new LibraryError('busy');
    return this.noteResult(this.store!.changeRemoval(id,revision,action));
  }
  retryCleanup(session:string){this.get(session);return this.store!.retryBookFileDeletions();}
  listBooks(session: string) { this.get(session); return this.store!.listBookItems(); }
  getReaderSettings(session:string) {
    const workspace=this.get(session);
    return {settings:this.store!.settings(),workspace};
  }

  saveReaderTheme(session:string,revision:number,theme:ReaderSettings['theme']) {
    this.get(session);
    return this.noteResult(this.store!.saveReaderTheme(revision,theme));
  }

  async changeBookCover(session:string,id:string,revision:number,source:string|null) {
    const state=this.get(session);
    if(state.revision!==revision)throw new LibraryError('stale-revision');
    this.store!.bookCover(id);
    const cover=source===null?null:await prepareBookCover(this.directory,source);
    this.get(session);
    return this.noteResult(this.store!.changeBookCover(id,revision,cover));
  }

  async getBookCover(session:string,id:string,digest:string) {
    this.get(session);
    const cover=this.store!.bookCover(id);
    if(!cover||cover.sha256!==digest)throw new LibraryError('stale-cover');
    const thumbnail=await readBookCover(this.directory,cover);
    this.get(session);
    if(this.store!.bookCover(id)?.sha256!==digest)throw new LibraryError('stale-cover');
    return thumbnail;
  }

  getBook(session: string, id: string) { this.get(session); return this.store!.getBook(id); }
  encodedBook(session:string,id:string) { this.get(session);return this.store!.encodedBook(id); }
  prepareImport(session: string, file: string) { this.get(session); return this.imports!.prepare(file); }
  confirmImport(session: string, token: string) { this.get(session); return this.imports!.confirm(token); }
  cancelImport(session: string, token: string) { this.get(session); this.imports!.cancel(token); }
  image(session: string, id: string, ref: string, preview: boolean) {
    this.get(session);
    return preview ? this.imports!.image(id, ref) : this.store!.bookImage(id, ref);
  }
  get(session: string) {
    if(this.frozen)throw new LibraryError('busy');
    if (session !== this.session) throw new LibraryError('stale-session');
    return this.current();
  }
  save(session: string, revision: number, snapshot: unknown, openedBookId?:string) {
    this.get(session);
    this.store!.save(this.store!.libraryId, revision, snapshot,openedBookId);
    return this.current();
  }
  private readerResult(data: ReturnType<LibraryStore['getReader']>): ReaderState {
    const {libraryId,revision,snapshot,...reader}=data;
    return {...reader,workspace:{kind:'ready',session:this.session,directory:this.directory,startupLocationSaved:this.startupLocationSaved,libraryId,revision,snapshot}};
  }
  getReader(session:string,id:string) { this.get(session);return this.readerResult(this.store!.getReader(id)); }
  getOriginalPdf(session:string,id:string) {this.get(session);return this.store!.getOriginalPdf(id);}
  addBookmark(session:string,id:string,revision:number,position:import('../../shared/reader.js').Position,title:string|null) {
    this.get(session);const result=this.store!.addBookmark(id,revision,position,title);return {...result,state:this.readerResult(result.state)};
  }
  renameBookmark(session:string,id:string,revision:number,bookmarkId:string,title:string|null) {this.get(session);const result=this.store!.renameBookmark(id,revision,bookmarkId,title);return {...result,state:this.readerResult(result.state)};}
  removeBookmark(session:string,id:string,revision:number,bookmarkId:string) {this.get(session);const result=this.store!.removeBookmark(id,revision,bookmarkId);return {...result,state:this.readerResult(result.state)};}
  saveReader(session:string,id:string,revision:number,changes:ReaderChanges,openedBookId?:string) {
    this.get(session);return this.readerResult(this.store!.saveReader(id,revision,changes,openedBookId));
  }

  private noteResult<T extends {workspace:import('./store.js').SavedWorkspace}>(data:T) {
    return {...data,workspace:{...data.workspace,kind:'ready' as const,session:this.session,directory:this.directory,startupLocationSaved:this.startupLocationSaved}};
  }
  listNotes(session:string,query:import('../../shared/notes.js').NoteListQuery,cursor:import('../../shared/notes.js').PageCursor|null) {this.get(session);return this.noteResult(this.store!.listNotes(query,cursor,session));}
  getNote(session:string,bookId:string,noteId:string){this.get(session);return this.noteResult(this.store!.getNote(bookId,noteId,session));}
  listNoteReplies(session:string,bookId:string,noteId:string,cursor:import('../../shared/notes.js').PageCursor|null){this.get(session);return this.noteResult(this.store!.listNoteReplies(bookId,noteId,cursor,session));}
  listNoteAnchors(session:string,bookId:string,window:import('../../shared/notes.js').NoteRange,cursor:import('../../shared/notes.js').PageCursor|null){this.get(session);return this.noteResult(this.store!.listNoteAnchors(bookId,window,cursor,session));}
  listBookmarks(session:string,bookId:string,cursor:import('../../shared/notes.js').PageCursor|null){this.get(session);return this.noteResult(this.store!.listBookmarks(bookId,cursor,session));}
  inspectNoteIdentity(session:string,query:import('../../shared/notes.js').NoteIdentityQuery|null){this.get(session);return this.noteResult(this.store!.inspectNoteIdentity(query));}
  createNote(session:string,revision:number,bookId:string,noteId:string,anchorId:string,range:import('../../shared/notes.js').NoteRange,initial:import('../../shared/notes.js').InitialNote) {
    this.get(session);const result=this.store!.createNote(revision,bookId,noteId,anchorId,range,initial);
    return result.kind==='created'?{kind:'created' as const,saved:this.noteResult(result.saved)}:this.noteResult(result);
  }
  setNoteMarker(session:string,revision:number,bookId:string,noteId:string,marker:import('../../shared/notes.js').Marker|null) {this.get(session);return this.noteResult(this.store!.setNoteMarker(revision,bookId,noteId,marker));}
  addThought(session:string,...args:Parameters<LibraryStore['addThought']>){this.get(session);return this.noteResult(this.store!.addThought(...args));}
  updateThought(session:string,...args:Parameters<LibraryStore['updateThought']>){this.get(session);return this.noteResult(this.store!.updateThought(...args));}
  deleteNote(session:string,revision:number,bookId:string,noteId:string) {this.get(session);return this.noteResult(this.store!.deleteNote(revision,bookId,noteId));}
  setLastMarkerColor(session:string,revision:number,color:import('../../shared/notes.js').MarkerColor) {this.get(session);return this.noteResult(this.store!.setLastMarkerColor(revision,color));}

  getPage(session:string,pageId:string){this.get(session);return this.noteResult(this.store!.getPage(pageId));}
  listPages(session:string,query:import('../../shared/pages.js').PageListQuery,cursor:import('../../shared/notes.js').PageCursor|null){this.get(session);return this.noteResult(this.store!.listPages(query,cursor,session));}
  createPage(session:string,revision:number,pageId:string,source:import('../../shared/pages.js').PageSource){this.get(session);const r=this.store!.createPage(revision,pageId,source);return {...r,state:this.noteResult(r.state)};}
  savePage(session:string,revision:number,pageId:string,expectedDocumentRevision:number,saveId:string,target:import('../../shared/pages.js').PageTarget){this.get(session);const r=this.pageImages!.save(revision,pageId,expectedDocumentRevision,saveId,target,session);return {...r,state:this.noteResult(r.state)};}
  inspectPageWrite(session:string,query:Parameters<LibraryStore['inspectPageWrite']>[0]){this.get(session);return this.noteResult(this.store!.inspectPageWrite(query));}

  setPageLink(session:string,...args:Parameters<LibraryStore['setPageLink']>){this.get(session);return this.noteResult(this.store!.setPageLink(...args));}
  listPageLinks(session:string,query:import('../../shared/pages.js').PageLinkQuery,cursor:import('../../shared/notes.js').PageCursor|null){this.get(session);return this.noteResult(this.store!.listPageLinks(query,cursor,session));}
  stagePageImage(session:string,pageId:string,file:string){this.get(session);return this.pageImages!.stage(pageId,file);}
  readPageImage(session:string,pageId:string,resourceId:string){this.get(session);return this.pageImages!.read(pageId,resourceId);}

  private protectedDirectories(){
    const roots=this.directory?[this.directory]:[];
    try{const pointer=this.pointer.read();if(pointer&&!roots.includes(pointer.directory))roots.push(pointer.directory);}catch(error){if(errorCode(error)!=='corrupt-pointer')throw error;}
    return roots;
  }
  private async inspectTransferPaths(kind:TransferKind,directory:string,file?:string){
    let actualFile:string|undefined,fileIdentity:{ino:number;size:number;mtimeMs:number}|undefined;
    if(file!==undefined){
      if(!path.isAbsolute(file)||file.startsWith('\\'))throw new LibraryError('non-local');archivePath('resources/'+path.basename(file));
      const parent=await inspectStorageDirectory(path.dirname(file),true);actualFile=path.join(parent,path.basename(file));
      if(kind==='backup'){if(existsSync(actualFile))throw new LibraryError('already-exists');for(const root of this.protectedDirectories()){noLinks(root);if(overlappingPaths(realpathSync(root),actualFile))throw new LibraryError('unsafe-path');}}
      else{noLinks(actualFile);const info=statSync(actualFile);if(!info.isFile())throw new LibraryError('invalid-backup');fileIdentity={ino:info.ino,size:info.size,mtimeMs:info.mtimeMs};}
    }
    if(kind==='backup'){if(!actualFile)throw new LibraryError('invalid-selection');return {directory:path.dirname(actualFile),file:actualFile,fileIdentity};}
    const inspected=await inspectDirectory(directory);if(inspected.kind!=='new-empty')throw new LibraryError('unrelated-content');
    return {directory:assertEmptyTarget(inspected.directory,this.protectedDirectories(),actualFile),file:actualFile,fileIdentity};
  }
  async chooseTransfer(kind:TransferKind,paths:{directory?:string;file?:string}):Promise<TransferChoice>{
    if(!['backup','restore','migrate'].includes(kind)||!paths||typeof paths!=='object'||kind!=='backup'&&typeof paths.directory!=='string'||kind!=='migrate'&&typeof paths.file!=='string')throw new LibraryError('invalid-selection');
    if(this.frozen)throw new LibraryError('busy');if(kind!=='restore')this.current();const context=this.session;
    const checked=await this.inspectTransferPaths(kind,paths.directory??'',paths.file);if(context!==this.session)throw new LibraryError('stale-session');
    const value:TransferChoice={kind,selectionId:randomUUID(),summary:kind==='backup'?checked.file!:kind==='restore'?checked.file+' → '+checked.directory:checked.directory};
    this.transferChoice={value,...checked,session:context,used:false};return value;
  }  getTransfer(operationId:string):TransferState{if(this.transfer?.state.operationId!==operationId)throw new LibraryError('operation-not-found');if(this.transfer.state.phase!=='running')this.transfer.observed=true;return this.transfer.state;}
  cancelTransfer(operationId:string){const state=this.getTransfer(operationId);if(state.phase!=='running')return 'finished' as const;if(!state.canCancel)return 'too-late' as const;this.transfer!.cancellation.abort(new LibraryError('transfer-cancelled'));return 'requested' as const;}
  async startTransfer(operationId:string,selectionId:string,source:TransferSource):Promise<TransferState>{
    if(this.transfer?.state.operationId===operationId){if(this.transfer.selectionId!==selectionId||JSON.stringify(this.transfer.source)!==JSON.stringify(source))throw new LibraryError('identity-conflict');if(this.transfer.state.phase!=='running')this.transfer.observed=true;return this.transfer.state;}
    if(this.frozen||this.transfer&&!this.transfer.observed&&this.transfer.state.phase!=='running'||this.transfer?.state.phase==='running'||this.transfer?.state.phase==='failed'&&this.transfer.state.code==='outcome-unknown')throw new LibraryError('busy');
    if(typeof operationId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operationId))throw new LibraryError('invalid-operation');
    const choice=this.transferChoice;if(!choice||choice.value.selectionId!==selectionId||choice.used||choice.session!==this.session)throw new LibraryError('invalid-selection');
    const validSource=()=>this.store?!!source&&Object.keys(source).sort().join(',')==='revision,session'&&source.session===this.session&&source.revision===this.current().revision:source===null&&choice.value.kind==='restore';
    if(!validSource())throw new LibraryError('stale-revision');
    if(this.imports?.pending)throw new LibraryError('pending-import');if(this.imports?.inFlight||this.pageImages?.inFlight)throw new LibraryError('busy');
    const checked=await this.inspectTransferPaths(choice.value.kind,choice.directory,choice.file);
    if(JSON.stringify(checked.fileIdentity)!==JSON.stringify(choice.fileIdentity)||checked.directory!==choice.directory||checked.file!==choice.file)throw new LibraryError('directory-changed');
    if(!validSource()||this.frozen||this.imports?.pending||this.imports?.inFlight||this.pageImages?.inFlight)throw new LibraryError('stale-revision');
    if(source&&choice.value.kind!=='restore'&&this.store!.retryBookFileDeletions())throw new LibraryError('cleanup-pending');
    choice.used=true;this.frozen=true;const kind=choice.value.kind;
    const operation={state:{operationId,kind,phase:'running',step:'preparing',canCancel:true} as TransferState,source,selectionId,cancellation:new AbortController(),pointerCommitted:false,observed:false};this.transfer=operation;
    const execution=kind==='migrate'?this.runMigration(choice.directory,operationId):kind==='backup'?this.runBackup(choice.file!,operationId):this.runRestore(choice.file!,choice.directory,operationId);
    void execution.then(result=>{operation.state={operationId,kind,phase:'succeeded',result};this.frozen=false;},error=>{
      const code=errorCode(error);operation.state=code==='transfer-cancelled'?{operationId,kind,phase:'cancelled'}:{operationId,kind,phase:'failed',code:operation.pointerCommitted?'outcome-unknown':code};if(!operation.pointerCommitted)this.frozen=false;
    });return operation.state;
  }
  private transferControl(operationId:string):TransferControl{
    const operation=this.transfer!,kind=operation.state.kind;return {check:()=>operation.cancellation.signal.throwIfAborted(),step:step=>{operation.state={operationId,kind,phase:'running',step,canCancel:!['publishing','switching'].includes(step)};}};
  }
  private verifyTransfer<T>(verify:()=>T|Promise<T>){
    return withImageDecoder(verify,this.transfer!.cancellation.signal);
  }
  private async runBackup(file:string,operationId:string):Promise<TransferResult>{
    const store=this.store!,sourceRoot=this.directory,control=this.transferControl(operationId),stage=path.join(sourceRoot,'.pending',operationId);makeDirectories(stage);
    const source=await digestFile(path.join(sourceRoot,'library.sqlite'),control);await availableSpace(sourceRoot,source.bytes);const snapshot=path.join(stage,'library.sqlite');await store.backupTo(snapshot,control.check);
    const files:TransferFile[]=[{...await digestFile(snapshot,control),path:'library.sqlite'}];const manifest:BackupManifest={backupFormatVersion:1,backupId:operationId,applicationVersion:this.applicationVersion,databaseFormatVersion:currentFormat,sourceLibraryId:store.libraryId,revision:store.read().revision,createdAt:new Date().toISOString(),files};let metadataBytes=manifestBytes(manifest).length;
    const proofs=new Map<string,VerifiedResource>();
    const coverPaths=store.coverPaths();
    for await(const relative of resourceFiles(sourceRoot,coverPaths)){control.check();const item={...await digestFile(path.join(sourceRoot,relative),control,proof=>proofs.set(relative,proof)),path:relative};if(relative.startsWith('resources/covers/')&&path.parse(relative).name!==item.sha256)throw new LibraryError('corrupt');files.push(item);metadataBytes+=Buffer.byteLength(JSON.stringify(item))+1;if(files.length>manifestFileLimit||metadataBytes>manifestByteLimit)throw new LibraryError('backup-metadata-budget');}
    manifestBytes(manifest);
    await this.verifyTransfer(()=>store.verifyBackupSnapshot(snapshot,manifest.revision,proofs));
    control.step('copying');const temporary=file+'.'+operationId+'.partial';await writeZip(sourceRoot,manifest,temporary,control,snapshot);control.step('verifying');await verifyZip(temporary,manifest,control);
    control.check();await this.inspectTransferPaths('backup',path.dirname(file),file);control.check();control.step('publishing');try{publishDatabase(temporary,file);}catch(error){
      if(!existsSync(file)&&existsSync(temporary))throw error;
      try{await verifyZip(file,manifest,{check:()=>{},step:()=>{}});}catch{this.transfer!.pointerCommitted=true;throw new LibraryError('outcome-unknown');}
    }
    return {kind:'backup',backupId:operationId,locationLabel:file};
  }
  private async runRestore(file:string,target:string,operationId:string):Promise<TransferResult>{
    const control=this.transferControl(operationId),validated=await checkZip(file,control),manifest=validated.manifest;
    const database=manifest.files.find(item=>item.path==='library.sqlite')!,total=manifest.files.reduce((sum,item)=>sum+item.bytes,0);await availableSpace(target,total+database.bytes*(manifest.databaseFormatVersion<currentFormat?2:1));
    control.check();assertEmptyTarget(target,this.protectedDirectories(),file);const stage=path.join(target,'.pending',operationId);makeDirectories(stage);makeDirectories(path.join(stage,'resources'));control.step('copying');const proofs=await extractZip(file,stage,manifest,control);
    control.step('verifying');
    const copy=await this.verifyTransfer(()=>LibraryStore.open(stage,manifest.sourceLibraryId,manifest.databaseFormatVersion<currentFormat,true,proofs));
    try{
      if(copy.formatVersion>=8&&copy.removedBooks().pending)throw new LibraryError('invalid-backup');
      if(copy.formatVersion!==manifest.databaseFormatVersion||copy.read().revision!==manifest.revision)throw new LibraryError('corrupt');
      if(copy.formatVersion>=6){
        const covers=copy.coverPaths();
        for(const entry of manifest.files)if(entry.path.toLowerCase().startsWith('resources/covers/')&&!covers.has(entry.path.slice('resources/'.length)))throw new LibraryError('invalid-backup');
      }
    }finally{copy.close();}
    const libraryId=randomUUID();LibraryStore.reidentifyCopy(stage,libraryId);
    if(manifest.databaseFormatVersion<currentFormat){control.check();await this.verifyTransfer(()=>LibraryStore.upgrade(stage,libraryId));}
    await this.verifyTransfer(()=>LibraryStore.open(stage,libraryId,false,true,proofs).close());
    control.check();await inspectStorageDirectory(target);noLinks(target);if(readdirSync(target).some(name=>name!=='.pending')||existsSync(path.join(target,'library.sqlite'))||existsSync(path.join(target,'resources')))throw new LibraryError('directory-changed');
    const after=statSync(file);if(after.ino!==validated.identity.ino||after.size!==validated.identity.size||after.mtimeMs!==validated.identity.mtimeMs)throw new LibraryError('directory-changed');
    control.check();control.step('publishing');renameSync(path.join(stage,'resources'),path.join(target,'resources'));try{publishDatabase(path.join(stage,'library.sqlite'),path.join(target,'library.sqlite'));}catch(error){
      if(!existsSync(path.join(target,'library.sqlite'))&&existsSync(path.join(stage,'library.sqlite')))throw error;
      try{await this.verifyTransfer(()=>LibraryStore.open(target,libraryId,false,true,proofs).close());}catch{this.transfer!.pointerCommitted=true;throw new LibraryError('outcome-unknown');}
    }
    return {kind:'restore',libraryId,selection:{selectionId:randomUUID(),directory:target,kind:'existing'}};
  }  private async runMigration(target:string,operationId:string):Promise<TransferResult>{
    const operation=this.transfer!,store=this.store!,libraryId=store.libraryId;
    const control=this.transferControl(operationId);
    const stage=path.join(target,'.pending',operationId);control.check();assertEmptyTarget(target,this.protectedDirectories());makeDirectories(stage);makeDirectories(path.join(stage,'resources'));
    const files:TransferFile[]=[];let resourceBytes=0;for await(const relative of resourceFiles(this.directory,store.coverPaths())){control.check();const file={...await digestFile(path.join(this.directory,relative),control),path:relative};files.push(file);resourceBytes+=file.bytes;if(!Number.isSafeInteger(resourceBytes))throw new LibraryError('insufficient-space');}
    const sourceDatabase=await digestFile(path.join(this.directory,'library.sqlite'),control);
    // Same target volume holds one snapshot and its journal, plus one resource copy.
    await availableSpace(target,sourceDatabase.bytes*2+resourceBytes);await store.backupTo(path.join(stage,'library.sqlite'),control.check);
    const proofs=new Map<string,VerifiedResource>();control.step('copying');for(const expected of files){proofs.set(expected.path,await copyChecked(path.join(this.directory,expected.path),path.join(stage,expected.path),expected,control));}
    control.step('verifying');const copy=await this.verifyTransfer(()=>LibraryStore.open(stage,libraryId,false,true,proofs));try{if(JSON.stringify(copy.read())!==JSON.stringify(store.read()))throw new LibraryError('corrupt');}finally{copy.close();}
    control.check();const checked=await inspectStorageDirectory(target);if(checked!==target)throw new LibraryError('directory-changed');
    noLinks(target);if(readdirSync(target).some(name=>name!=='.pending')||existsSync(path.join(target,'library.sqlite'))||existsSync(path.join(target,'resources')))throw new LibraryError('directory-changed');
    control.check();control.step('publishing');renameSync(path.join(stage,'resources'),path.join(target,'resources'));publishDatabase(path.join(stage,'library.sqlite'),path.join(target,'library.sqlite'));
    const candidate=await this.verifyTransfer(()=>LibraryStore.open(target,libraryId,false,true,proofs));let imports:ImportService,images:PageImageService;
    try{imports=new ImportService(target,candidate);images=new PageImageService(target,candidate);control.step('switching');this.pointer.write({libraryId,directory:target});operation.pointerCommitted=true;}
    catch(error){candidate.close();
      // Atomic pointer publication can succeed before its acknowledgement is lost.
      try{const pointer=this.pointer.read();operation.pointerCommitted=pointer?.directory===target&&pointer.libraryId===libraryId;}catch{operation.pointerCommitted=true;}
      throw error;
    }
    this.pageImages?.close();this.store?.close();this.store=candidate;this.imports=imports;this.pageImages=images;this.directory=target;this.session=randomUUID();this.startupLocationSaved=true;this.transferChoice=undefined;
    return {kind:'migrate',workspace:this.current()};
  }
  searchLibrary(session:string,query:unknown,cursor:import('../../shared/search.js').SearchCursor|null,active:()=>boolean){this.get(session);return this.store!.searchLibrary(session,query,cursor,()=>active()&&session===this.session);}
  close() { this.pageImages?.close();this.store?.close(); this.store = undefined; }
}
