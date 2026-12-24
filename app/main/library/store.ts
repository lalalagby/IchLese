import {searchQueryByteLimit,matchingExcerpt,pageSearchFields,searchTitle,type SearchCursor,type SearchReply,type SearchItem} from '../../shared/search.js';
import {setImmediate as searchYield} from 'node:timers/promises';
import {validatePageDocument,validatePageTitle,validPageId,pageFields,pageResourceIds,compactBytes,samePageTarget,type PageDocument,type PageSource,type PageTarget,type PageSummary,type PageState} from '../../shared/pages.js';
import {markerColors,validateNoteId,validateMarker,type MarkerColor,type Marker,type NoteRange,type InitialNote,type NoteSummary,type Thought,type PageCursor,type PageData,type NoteListQuery,type NoteIdentityQuery,type AnchorHint} from '../../shared/notes.js';
import Database from 'better-sqlite3';
import {originalPdfByteLimit, type BookListItem} from '../../shared/content.js';
import {bookCoverPath,validateBookCover,type BookCover} from './book-covers.js';
import { unlinkSync, readFileSync, readdirSync, mkdirSync, existsSync, openSync, readSync, closeSync, fstatSync, statSync, writeFileSync, fsyncSync, renameSync } from 'node:fs';
import { randomUUID,createHash } from 'node:crypto';
import path from 'node:path';
import { initialWorkspace, validateWorkspace, type Workspace } from '../../shared/workspace.js';
import { LibraryError } from './errors.js';
import { publishDatabase, noLinks, resourcePath } from './files.js';

import type { Book, Content } from '../../shared/content.js';
import { unitIndexFor,contentProgress,resolveSelection,findOverlap, fields, resolvePosition, firstPosition, validateSettings, type ReaderData, type ReaderChanges, type Position, type ReaderSettings, type Bookmark } from '../../shared/reader.js';
import {converterOutputByteLimit} from './converter-runtime.js';
import { digest, fileDigest, readBookImage, readVerifiedBytes, validateContent } from './content.js';

const schema = readFileSync(new URL('./migrations/0001-initialize-library.sql', import.meta.url), 'utf8');
const upgradeSchema = readFileSync(new URL('./migrations/0002-import-books.sql', import.meta.url), 'utf8');
const readerSchema = readFileSync(new URL('./migrations/0003-reader-state.sql', import.meta.url), 'utf8');
const notesSchema = readFileSync(new URL('./migrations/0004-reading-notes.sql', import.meta.url), 'utf8');
const pagesSchema = readFileSync(new URL('./migrations/0005-note-pages.sql', import.meta.url), 'utf8');
const presentationSchema = readFileSync(new URL('./migrations/0006-book-presentation.sql', import.meta.url), 'utf8');
const formatsSchema = readFileSync(new URL('./migrations/0007-book-formats.sql', import.meta.url), 'utf8');
const removalSchema = readFileSync(new URL('./migrations/0008-book-removal.sql', import.meta.url), 'utf8');
export const currentFormat = 8;
function* upgradeRowJson(db:Database.Database,version:number): Generator<string> {
  const tables=['library_meta','workspace_state',...(version>=2?['books','book_content']:[]),...(version>=3?['reader_settings','reading_positions','bookmarks']:[]),...(version>=4?['reading_notes','note_thoughts','note_settings']:[]),...(version>=5?['note_pages','note_page_links','page_images']:[]),...(version>=6?['book_presentation']:[])];
  yield '[';
  for (const [index, table] of tables.entries()) {
    yield index ? ',[' : '[';
    const order = table === 'note_page_links' ? 'note_id,page_id' : '1';
    let first = true;
    for (const row of db.prepare('SELECT * FROM '+table+' ORDER BY '+order).iterate()) {
      if (!first) yield ',';
      yield JSON.stringify(row);
      first = false;
    }
    yield ']';
  }
  yield ']';
}

function jsonDigest(parts: Iterable<string>) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
}

type UpgradeResource = {relative:string; length:number; sha256:string};

/** Keep the exact JSON written by earlier releases, including format 5's implicit target. */
function* upgradeManifestJson(db:Database.Database, libraryId:string, sourceVersion:number,
  targetVersion:number, resources:UpgradeResource[]) {
  const header = {libraryId,sourceVersion,...(targetVersion === 5 ? {} : {targetVersion})};
  yield JSON.stringify(header).slice(0,-1) + ',"sourceRows":';
  yield* upgradeRowJson(db,sourceVersion);
  yield ',"resources":[';
  for (const [index,resource] of resources.entries()) {
    if (index) yield ',';
    yield JSON.stringify(resource);
  }
  yield ']}';
}
type StoredPageState=Omit<PageState,'workspace'>&{workspace:SavedWorkspace};
type PageRow={page_id:string;creation_kind:'free'|'from-note';creation_note_id:string|null;title:string;document_json:string;document_revision:number;last_save_id:string|null;created_at:string;updated_at:string};
const tableDefinitions = (sql: string) => sql.split(';').flatMap(sql=>{
  const match=sql.trim().match(/^CREATE (TABLE|INDEX) (\w+)/);
  return match?[{type:match[1].toLowerCase(),name:match[2],sql}]:[];
}).sort((a,b)=>a.name.localeCompare(b.name));
const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type VerifiedResource={bytes:number;sha256:string;ino:number;mtimeMs:number};
export type SavedWorkspace = { libraryId: string; revision: number; snapshot: Workspace };

function configure(db: Database.Database) {
  db.pragma('foreign_keys = ON');
  db.pragma('trusted_schema = OFF');
  db.pragma('busy_timeout = 3000');
  db.pragma('synchronous = EXTRA');
  for (const [key, expected] of Object.entries({ foreign_keys: 1, trusted_schema: 0, busy_timeout: 3000, synchronous: 3, journal_mode: 'delete' })) {
    if (db.pragma(key, { simple: true }) !== expected) throw new LibraryError('unsupported-settings');
  }
}
export class LibraryStore {
  private constructor(private db: Database.Database, readonly libraryId: string, private root: string = '') {}
  private transferResources?:ReadonlyMap<string,VerifiedResource>;
  private notesVersion:string=randomUUID();
  private bookmarksVersion:string=randomUUID();
  private pagesVersion:string=randomUUID();
  static reidentifyCopy(root:string,libraryId:string){
    if(!uuid.test(libraryId))throw new LibraryError('invalid-operation');noLinks(path.join(root,'library.sqlite'));
    const db=new Database(path.join(root,'library.sqlite'),{fileMustExist:true});try{configure(db);db.transaction(()=>{db.prepare('UPDATE library_meta SET library_id=? WHERE singleton=1').run(libraryId);}).immediate();}finally{db.close();}
  }
  get formatVersion():number {return Number(this.db.pragma('user_version',{simple:true}));}
  verifyBackupSnapshot(file:string,revision:number,proofs:ReadonlyMap<string,VerifiedResource>) {
    const db=new Database(file,{readonly:true,fileMustExist:true});
    try {
      configure(db);
      const id=LibraryStore.validate(db,this.libraryId,false);
      const snapshot=new LibraryStore(db,id,this.root);
      if(snapshot.read().revision!==revision)throw new LibraryError('directory-changed');
      if(snapshot.pendingBookFileCount())throw new LibraryError('cleanup-pending');
      snapshot.transferResources=proofs;
      snapshot.validateBookState();
      snapshot.validatePages();
      const coverPaths=snapshot.coverPaths();
      for(const name of proofs.keys()){
        if(name.toLowerCase().startsWith('resources/covers/')&&!coverPaths.has(name.slice('resources/'.length)))throw new LibraryError('directory-changed');
      }
      for(const cover of snapshot.coverRows()){
        snapshot.verifyResource(bookCoverPath(cover),cover.sha256,cover.bytes);
        validateBookCover(this.root,cover);
      }
    } finally {db.close();}
  }
  async backupTo(file:string,check:()=>void){check();await this.db.backup(file,{progress:()=>{check();return 100;}});check();}
  searchVersion(){return this.notesVersion+':'+this.pagesVersion;}
  /** Keyset batches close their statements before yielding to saves or control messages. */
  async searchLibrary(session:string,query:unknown,cursor:SearchCursor|null,active:()=>boolean):Promise<SearchReply>{
    if(typeof query!=='string'||/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(query))throw new LibraryError('invalid-query');
    if(query.length>searchQueryByteLimit||Buffer.byteLength(query,'utf8')>searchQueryByteLimit)throw new LibraryError('query-too-large');
    const q=query.trim(),folded=q.toLowerCase(),version=this.searchVersion(),libraryId=this.libraryId,items:SearchItem[]=[];
    if(cursor&&(!pageFields(cursor,['session','libraryId','query','version','group','createdAt','id'])||cursor.session!==session||cursor.libraryId!==libraryId||cursor.query!==q||cursor.version!==version||!Number.isInteger(cursor.group)||cursor.group<0||cursor.group>2||typeof cursor.createdAt!=='string'||!uuid.test(cursor.id)))throw new LibraryError('stale-page');
    const check=()=>{if(!active())throw new LibraryError('superseded');if(this.searchVersion()!==version)throw new LibraryError('stale-page');};
    check();if(!q)return {session,libraryId,items,version,next:null};
    const groups=[{table:'books',id:'book_id',date:'imported_at'},{table:'reading_notes',id:'note_id',date:'created_at'},{table:'note_pages',id:'page_id',date:'created_at'}];
    for(let group=cursor?.group??0;group<groups.length;group++){
      const {table,id,date}=groups[group];let after=group===cursor?.group?cursor:null;
      while(true){
        check();const filters=group<2&&this.formatVersion>=8?['book_id NOT IN (SELECT book_id FROM removed_books)']:[];
        if(after)filters.push(`${date}<=? AND (${date}<? OR ${id}>?)`);
        const where=filters.length?'WHERE '+filters.join(' AND '):'';
        const rows:Record<string,any>[]=[],statement=this.db.prepare(`SELECT ${group===2?'page_id,title,created_at,document_json':'*'} FROM ${table} ${where} ORDER BY ${date} DESC,${id} ASC LIMIT 32`);let rawBytes=0;
        // Close the SQLite iterator before yielding. One extra row may be read to discover the byte boundary.
        for(const value of statement.iterate(...(after?[after.createdAt,after.createdAt,after.id]:[]))){const row=value as Record<string,any>,bytes=group===2?Buffer.byteLength(row.document_json):0;if(rows.length&&rawBytes+bytes>2097152)break;rows.push(row);rawBytes+=bytes;}
        if(!rows.length)break;
        for(const row of rows){
          check();let title:string,excerpt:string|null=null,target:{kind:'book'|'note'|'page';bookId?:string;noteId?:string;pageId?:string};
          if(group===0){title=row.title;excerpt=matchingExcerpt(title,folded);target={kind:'book',bookId:row.book_id};}
          else if(group===1){
            title=(this.db.prepare('SELECT title FROM books WHERE book_id=?').get(row.book_id) as {title:string}).title;
            const data=this.bookContentRow(row.book_id);
            const content=JSON.parse(data.content_json) as Content;
            const quote=resolveSelection(content,{contentId:row.content_id,unitId:row.start_unit_id,offset:row.start_offset},{contentId:row.content_id,unitId:row.end_unit_id,offset:row.end_offset}).quote;
            excerpt=matchingExcerpt(quote,folded);
            if(excerpt===null){let sequence=-1;const thoughts=this.db.prepare('SELECT sequence,text FROM note_thoughts WHERE note_id=? AND sequence>? ORDER BY sequence LIMIT 1');while(true){await searchYield();check();const thought=thoughts.get(row.note_id,sequence) as {sequence:number;text:string}|undefined;if(!thought)break;sequence=thought.sequence;excerpt=matchingExcerpt(thought.text,folded);if(excerpt!==null)break;}}
            target={kind:'note',bookId:row.book_id,noteId:row.note_id};
          }else{title=row.title;excerpt=matchingExcerpt(title,folded);if(excerpt===null){for(const field of pageSearchFields(JSON.parse(row.document_json) as PageDocument)){excerpt=matchingExcerpt(field,folded);if(excerpt!==null)break;}}target={kind:'page',pageId:row.page_id};}
          after={session,libraryId,query:q,version,group,createdAt:row[date],id:row[id]};
          if(excerpt!==null){items.push({...target,title:searchTitle(title),excerpt} as SearchItem);if(items.length===15){check();return {session,libraryId,items,version,next:after};}}

        }
        await searchYield();check();
      }
    }
    check();return {session,libraryId,items,version,next:null};
  }
  private cachedBook?: {id:string; content:Content};
  // Immutable rows verified at activation need structural validation again only if the stored JSON text or book fingerprint changes.
  private validatedRows = new Map<string,{fingerprint:string;digest:string}>();
  removedBooks() {
    const books=this.db.prepare(`SELECT b.book_id,b.title,r.removed_at FROM removed_books r JOIN books b USING(book_id)
      ORDER BY r.removed_at DESC,b.book_id`).all() as {book_id:string;title:string;removed_at:string}[];
    return {books,pending:this.pendingBookFileCount()};
  }

  private pendingBookFileCount(){
    return (this.db.prepare('SELECT count(*) AS count FROM pending_book_file_deletions').get() as {count:number}).count;
  }

  removalImpact(id:string) {
    if(!this.isRemoved(id))throw new LibraryError('missing');
    const counts=this.db.prepare(`SELECT (SELECT count(*) FROM bookmarks WHERE book_id=?) AS bookmarks,
      (SELECT count(*) FROM reading_notes WHERE book_id=?) AS notes`).get(id,id) as {bookmarks:number;notes:number};
    const pages=this.db.prepare(`SELECT DISTINCT p.page_id,p.title FROM reading_notes n JOIN note_page_links l USING(note_id)
      JOIN note_pages p USING(page_id) WHERE n.book_id=? ORDER BY p.title,p.page_id`).all(id) as {page_id:string;title:string}[];
    return {...counts,pages,revision:this.read().revision};
  }

  changeRemoval(id:string,revision:number,action:'remove'|'restore'|'purge') {
    const workspace=this.db.transaction(()=>{
      const current=this.read();
      if(current.revision!==revision)throw new LibraryError('stale-revision');
      if(!uuid.test(id)||!this.db.prepare('SELECT 1 FROM books WHERE book_id=?').get(id))throw new LibraryError('missing');
      if((action==='remove')===this.isRemoved(id))throw new LibraryError('invalid-operation');
      const next=current.snapshot;
      if(action==='remove'){
        next.tabs=next.tabs.filter(tab=>tab.kind!=='book'||tab.objectId!==id);
        if(!next.tabs.length)next.tabs.push({kind:'library'});
        if(next.activeTab.kind==='book'&&next.activeTab.objectId===id)next.activeTab=next.tabs[0];
      }
      this.save(this.libraryId,revision,next);
      if(action==='remove')this.db.prepare('INSERT INTO removed_books VALUES(?,?)').run(id,new Date().toISOString());
      else if(action==='restore')this.db.prepare('DELETE FROM removed_books WHERE book_id=?').run(id);
      else if(action==='purge'){
        if(this.removalImpact(id).pages.length)throw new LibraryError('linked-pages');
        const {book,content}=this.readVerifiedBook(id),cover=this.bookCover(id);
        const queue=this.db.prepare('INSERT INTO pending_book_file_deletions VALUES(?,?) ON CONFLICT(resource_path) DO UPDATE SET sha256=excluded.sha256');
        queue.run(book.original_path,book.fingerprint);
        for(const image of content.resources)queue.run(image.path,image.sha256);
        this.db.prepare('DELETE FROM note_thoughts WHERE note_id IN (SELECT note_id FROM reading_notes WHERE book_id=?)').run(id);
        for(const table of ['reading_notes','bookmarks','reading_positions','book_presentation','removed_books','book_content','books'])
          this.db.prepare('DELETE FROM '+table+' WHERE book_id=?').run(id);
        if(cover&&!this.coverPaths().has(bookCoverPath(cover)))queue.run(bookCoverPath(cover),cover.sha256);
      }else throw new LibraryError('invalid-operation');
      return this.read();
    }).immediate();
    this.notesVersion=randomUUID();
    this.bookmarksVersion=randomUUID();
    this.cachedBook=undefined;
    this.validatedRows.delete(id);
    const pending=action==='purge'?this.retryBookFileDeletions():this.pendingBookFileCount();
    return {workspace,pending};
  }

  /** Hold the database write lock while checking ownership and unlinking each recorded file. */
  retryBookFileDeletions() {
    const rows=this.db.prepare('SELECT resource_path,sha256 FROM pending_book_file_deletions').all() as {resource_path:string;sha256:string}[];
    for(const row of rows)this.db.transaction(()=>{
      const ref=row.resource_path;
      if(!this.db.prepare('SELECT 1 FROM pending_book_file_deletions WHERE resource_path=? AND sha256=?').get(ref,row.sha256))return;
      const parts=ref.split('/');
      const cover=parts.length===2&&parts[0]==='covers'&&[row.sha256+'.png',row.sha256+'.jpg'].includes(parts[1]);
      const book=parts[0]==='books'&&uuid.test(parts[1]??'')&&(
        parts.length===3&&['original.pdf','original.epub','original.docx'].includes(parts[2])||
        parts.length===4&&parts[2]==='images');
      if(!cover&&!book)throw new LibraryError('corrupt');
      const inUse=cover?this.coverPaths().has(ref):this.db.prepare('SELECT 1 FROM books WHERE book_id=? COLLATE NOCASE').get(parts[1]);
      if(!inUse){
        try{
          const file=resourcePath(this.root,ref);
          if(!statSync(file).isFile()||fileDigest(file)!==row.sha256)return;
          unlinkSync(file);
        }catch(error){
          const code=(error as NodeJS.ErrnoException).code;
          if(['EPERM','EACCES','EBUSY','unsafe-path','EIO'].includes(code??''))return;
          if(code!=='ENOENT')throw error;
        }
      }
      this.db.prepare('DELETE FROM pending_book_file_deletions WHERE resource_path=?').run(ref);
    }).immediate();
    return this.pendingBookFileCount();
  }

  isRemoved(id:string){return this.formatVersion>=8 && !!this.db.prepare('SELECT 1 FROM removed_books WHERE book_id=?').get(id);}
  private resolves = (tab: import('../../shared/workspace.js').Tab) => tab.kind === 'library' || tab.kind === 'book' && !this.isRemoved(tab.objectId) && !!this.db.prepare('SELECT 1 FROM books WHERE book_id=?').get(tab.objectId) || tab.kind === 'page' && Number(this.db.pragma('user_version',{simple:true}))>=5 && !!this.db.prepare('SELECT 1 FROM note_pages WHERE page_id=?').get(tab.objectId);
  static create(root: string): LibraryStore {
    noLinks(root);
    if (readdirSync(root).length) throw new LibraryError('unrelated-content');
    const stage = path.join(root, '.pending', randomUUID());
    mkdirSync(stage, { recursive: true });
    const file = path.join(stage, 'library.sqlite');
    const db = new Database(file);
    try {
      db.pragma('journal_mode = DELETE');
      configure(db);
      db.transaction(() => {
        db.exec(schema);
        db.exec(upgradeSchema);
        db.prepare('INSERT INTO library_meta VALUES (1, ?)').run(randomUUID());
        db.prepare('INSERT INTO workspace_state VALUES (1, 0, ?)').run(JSON.stringify(initialWorkspace()));
        db.exec(readerSchema);
        db.exec(notesSchema);
        db.exec(pagesSchema);
        db.exec(presentationSchema);
        db.exec(formatsSchema);
        db.exec(removalSchema);
      }).immediate();
    } finally { db.close(); }
    const staged = LibraryStore.open(stage);
    staged.close();
    mkdirSync(path.join(root, 'resources'));
    publishDatabase(file, path.join(root, 'library.sqlite'));
    return LibraryStore.open(root);
  }
  static open(root: string, expectedId?: string, allowLegacy = false, finishRecovery = true, transferResources?:ReadonlyMap<string,VerifiedResource>): LibraryStore {
    const file = path.join(root, 'library.sqlite');
    noLinks(file);
    if (existsSync(file + '-journal')) noLinks(file + '-journal');
    const fd = openSync(file, 'r');
    const header = Buffer.alloc(100);
    try { if (readSync(fd, header, 0, 100, 0) !== 100) throw new LibraryError('corrupt'); }
    finally { closeSync(fd); }
    if (header.subarray(0, 16).toString() !== 'SQLite format 3\0' || header.readUInt32BE(68) !== 1229738821) throw new LibraryError('unrelated-content');
    if (![1, 2, 3, 4, 5, 6, 7, currentFormat].includes(header.readUInt32BE(60))) throw new LibraryError('unsupported-version');
    let db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      try { configure(db); LibraryStore.validate(db, expectedId, allowLegacy); }
      catch (e) {
        // SQLite may require a write connection to recover a hot rollback journal.
        if ((e as {code?: string}).code !== 'SQLITE_READONLY_ROLLBACK') throw e;
        db.close();
        db = new Database(file, { fileMustExist: true });
        configure(db);
        LibraryStore.validate(db, expectedId, allowLegacy);
      }
      db.close();
      db = new Database(file, { fileMustExist: true });
      configure(db);
      const id = LibraryStore.validate(db, expectedId, allowLegacy);
      const store = new LibraryStore(db, id, root);store.transferResources=transferResources;
      store.validateBookState();
      if(Number(db.pragma('user_version',{simple:true}))>=5)store.validatePages();
      if(store.formatVersion>=6)store.validateCovers();
      store.verifyUpgradeRecovery(finishRecovery);store.transferResources=undefined;
      return store;
    } catch (e) { if (db.open) db.close(); throw e; }
  }
  private static validate(db: Database.Database, expectedId?: string, allowLegacy = false): string {
    if (db.pragma('application_id', { simple: true }) !== 1229738821) throw new LibraryError('unrelated-content');
    const version = db.pragma('user_version', { simple: true });
    if (version !== 1 && version !== 2 && version !== 3 && version !== 4 && version !== 5 && version !== 6 && version !== 7 && version !== currentFormat) throw new LibraryError('unsupported-version');
    if (db.pragma('journal_mode', { simple: true }) !== 'delete') throw new LibraryError('unsupported-settings');
    const objects = db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE NOT (name GLOB 'sqlite_*' AND type IN ('table','index')) ORDER BY name").all() as {type:string;name:string;sql:string}[];
    const tables = tableDefinitions(schema + (Number(version) >= 7 ? formatsSchema : Number(version) >= 2 ? upgradeSchema : '') + (Number(version) >= 3 ? readerSchema : '') + (Number(version) >= 4 ? notesSchema : '') + (Number(version) >= 5 ? pagesSchema : '') + (Number(version) >= 6 ? presentationSchema : '') + (Number(version) >= 8 ? removalSchema : ''));
    if (objects.length !== tables.length || objects.some((o, i) => o.type!==tables[i].type || o.name!==tables[i].name || normalize(o.sql) !== normalize(tables[i].sql))) throw new LibraryError('corrupt');
    if(Number(version)>=2 && db.prepare('SELECT 1 FROM book_content WHERE octet_length(content_json)>? LIMIT 1').get(converterOutputByteLimit))
      throw new LibraryError('book-content-size-limit');
    if (db.pragma('integrity_check', { simple: true }) !== 'ok' || (db.pragma('foreign_key_check') as unknown[]).length) throw new LibraryError('corrupt');
    const meta = db.prepare('SELECT library_id FROM library_meta').all() as {library_id: string}[];
    if (meta.length !== 1 || !uuid.test(meta[0].library_id)) throw new LibraryError('corrupt');
    if (expectedId && expectedId !== meta[0].library_id) throw new LibraryError('identity-mismatch');
    const checkedStore = new LibraryStore(db, meta[0].library_id);
    checkedStore.read();
    if (Number(version) >= 3) checkedStore.settings();
    if (Number(version) >= 4) {
      const colors=db.prepare('SELECT last_marker_color FROM note_settings').all() as {last_marker_color:string}[];
      if(colors.length!==1 || !['yellow','green','red','blue'].includes(colors[0].last_marker_color)) throw new LibraryError('corrupt');
    }
    if (version !== currentFormat && !allowLegacy) throw new LibraryError('upgrade-required');
    return meta[0].library_id;
  }
  static async upgrade(root: string, expectedId?: string) {
    const store = LibraryStore.open(root, expectedId, true);
    try {
      const version = store.db.pragma('user_version', { simple: true });
      if (version === currentFormat) return;
      const before = store.read();
      const sourceRows=(db:Database.Database)=>jsonDigest(upgradeRowJson(db,Number(version)));
      const baseline=sourceRows(store.db);
      const resources=store.resourceInventory();
      const stage = path.join(root, '.pending', randomUUID());
      noLinks(root);
      if (existsSync(path.join(root, '.pending'))) noLinks(path.join(root, '.pending'));
      mkdirSync(stage, { recursive: true });
      const backup = path.join(stage, 'before-upgrade.sqlite');
      await store.db.backup(backup);
      const check = new Database(backup, { readonly: true, fileMustExist: true });
      try {
        configure(check);
        LibraryStore.validate(check,store.libraryId,true);
        const copy=new LibraryStore(check,store.libraryId,root);
        copy.validateBookState();
        if(Number(version)>=5)copy.validatePages();
        if(Number(version)>=6)copy.validateCovers();
        if(check.pragma('user_version',{simple:true})!==version || sourceRows(check)!==baseline
          || JSON.stringify(store.resourceInventory())!==JSON.stringify(resources))throw new LibraryError('corrupt');
        const manifest=openSync(path.join(stage,'before-upgrade-manifest.json'),'wx');
        try {
          for(const part of upgradeManifestJson(check,store.libraryId,Number(version),currentFormat,resources))
            writeFileSync(manifest,part);
          fsyncSync(manifest);
        } finally {closeSync(manifest);}
      } finally {check.close();}
      store.writeUpgradeRecovery({stage:path.basename(stage),complete:false});
      store.db.transaction(() => {
        if(store.db.pragma('user_version',{simple:true})!==version || sourceRows(store.db)!==baseline || JSON.stringify(store.resourceInventory())!==JSON.stringify(resources)) throw new LibraryError('corrupt');
        if (version === 1) store.db.exec(upgradeSchema);
        if(Number(version)<3) store.db.exec(readerSchema);
        if(Number(version)<4)store.db.exec(notesSchema);
        if(Number(version)<5)store.db.exec(pagesSchema);
        if(Number(version)<6)store.db.exec(presentationSchema);
        if(Number(version)<7)store.db.exec(formatsSchema);
        store.db.exec(removalSchema);
        LibraryStore.validate(store.db, store.libraryId);
        store.validateBookState();store.validatePages();store.validateCovers();
        if(Number(version)<6&&store.db.prepare('SELECT 1 FROM book_presentation LIMIT 1').get())throw new LibraryError('corrupt');
        if(Number(version)<4&&(store.noteColor()!=='yellow'||store.db.prepare('SELECT 1 FROM reading_notes UNION ALL SELECT 1 FROM note_thoughts').get()))throw new LibraryError('corrupt');
        if(Number(version)<3&&(JSON.stringify(store.settings())!==JSON.stringify({mode:'scrolling',fontSize:16,lineHeight:1.8,margin:'standard',font:'system',theme:'light'})||store.db.prepare('SELECT 1 FROM reading_positions UNION ALL SELECT 1 FROM bookmarks').get()))throw new LibraryError('corrupt');
        if (JSON.stringify(store.read()) !== JSON.stringify(before) || sourceRows(store.db)!==baseline || JSON.stringify(store.resourceInventory())!==JSON.stringify(resources)) throw new LibraryError('corrupt');
      }).immediate();
      try{const verified=LibraryStore.open(root,store.libraryId,false,false);try{if(sourceRows(verified.db)!==baseline || JSON.stringify(verified.resourceInventory())!==JSON.stringify(resources))throw Error();}finally{verified.close();}store.writeUpgradeRecovery({stage:path.basename(stage),complete:true});}catch{throw new LibraryError('committed-but-unavailable');}
    } catch(error){if(store.db.open&&store.db.inTransaction)throw new LibraryError('worker-failed');throw error;} finally { store.close(); }
  }
  read(): SavedWorkspace {
    if(!this.db.open)throw new LibraryError('worker-failed');
    const rows = this.db.prepare('SELECT revision, snapshot_json FROM workspace_state').all() as {revision: number; snapshot_json: string}[];
    if (rows.length !== 1 || !Number.isSafeInteger(rows[0].revision) || rows[0].revision < 0) throw new LibraryError('corrupt');
    let snapshot: unknown;
    try { snapshot = JSON.parse(rows[0].snapshot_json); validateWorkspace(snapshot, this.resolves); }
    catch { throw new LibraryError('corrupt'); }
    return { libraryId: this.libraryId, revision: rows[0].revision, snapshot: snapshot as Workspace };
  }
  save(libraryId: string, expectedRevision: number, snapshot: unknown, openedBookId?:string): number {
    if (libraryId !== this.libraryId) throw new LibraryError('identity-mismatch');
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new LibraryError('stale-revision');
    validateWorkspace(snapshot, this.resolves);
    return this.db.transaction(() => {
      const result = this.db.prepare(`UPDATE workspace_state SET snapshot_json = ?, revision = revision + 1
        WHERE singleton = 1 AND revision = ? AND revision < 9007199254740991 RETURNING revision`)
        .get(JSON.stringify(snapshot), expectedRevision) as { revision: number } | undefined;
      if (result) {
        if(openedBookId!==undefined)this.recordBookOpen(openedBookId,snapshot,result.revision);
        return result.revision;
      }
      const current = this.read();
      throw new LibraryError(current.revision === Number.MAX_SAFE_INTEGER ? 'revision-exhausted' : 'stale-revision');
    }).immediate();
  }

  private recordBookOpen(id:string,snapshot:Workspace|undefined,revision:number) {
    if(typeof id!=='string'||snapshot?.activeTab.kind!=='book'||snapshot.activeTab.objectId!==id)throw new LibraryError('invalid-workspace');
    this.db.prepare(`INSERT INTO book_presentation(book_id,last_opened_revision) VALUES (?,?)
      ON CONFLICT(book_id) DO UPDATE SET last_opened_revision=excluded.last_opened_revision`).run(id,revision);
  }

  listBookItems():BookListItem[] {
    return this.db.prepare(`SELECT b.*, p.last_opened_revision AS lastOpenedRevision, p.cover_sha256 AS coverDigest
      FROM books b LEFT JOIN book_presentation p USING(book_id) ${this.formatVersion>=8?'WHERE b.book_id NOT IN (SELECT book_id FROM removed_books)':''} ORDER BY b.imported_at DESC,b.book_id`).all() as BookListItem[];
  }

  private coverRows():BookCover[] {
    return this.db.prepare(`SELECT DISTINCT cover_sha256 AS sha256,cover_media_type AS mediaType,cover_bytes AS bytes
      FROM book_presentation WHERE cover_sha256 IS NOT NULL`).all() as BookCover[];
  }

  coverPaths():Set<string> {return new Set(this.coverRows().map(bookCoverPath));}

  validateCovers() {
    if(this.db.prepare('SELECT 1 FROM book_presentation WHERE last_opened_revision>? LIMIT 1').get(this.read().revision))throw new LibraryError('corrupt');
    for(const cover of this.coverRows())validateBookCover(this.root,cover);
  }

  bookCover(id:string):BookCover|null {
    const row=this.db.prepare(`SELECT p.cover_sha256 AS sha256,p.cover_media_type AS mediaType,p.cover_bytes AS bytes
      FROM books b LEFT JOIN book_presentation p USING(book_id) WHERE b.book_id=?`).get(id) as BookCover|undefined;
    if(!row)throw new LibraryError('missing');
    return row.sha256===null?null:row;
  }

  changeBookCover(id:string,revision:number,cover:BookCover|null) {
    return this.db.transaction(()=>{
      const previous=this.bookCover(id),workspace=this.read();
      if(workspace.revision!==revision)throw new LibraryError('stale-revision');
      if((previous?.sha256??null)!==(cover?.sha256??null)){
        // A pending purge may have reclaimed this digest after the cover picker prepared it.
        if(cover)this.verifyResource(bookCoverPath(cover),cover.sha256,cover.bytes);
        this.save(this.libraryId,revision,workspace.snapshot);
        this.db.prepare(`INSERT INTO book_presentation(book_id,cover_sha256,cover_media_type,cover_bytes) VALUES(?,?,?,?)
          ON CONFLICT(book_id) DO UPDATE SET cover_sha256=excluded.cover_sha256,cover_media_type=excluded.cover_media_type,cover_bytes=excluded.cover_bytes`)
          .run(id,cover?.sha256??null,cover?.mediaType??null,cover?.bytes??null);
      }
      const book=this.db.prepare(`SELECT b.*,p.last_opened_revision AS lastOpenedRevision,p.cover_sha256 AS coverDigest
        FROM books b LEFT JOIN book_presentation p USING(book_id) WHERE b.book_id=?`).get(id) as BookListItem;
      return {book,workspace:this.read()};
    }).immediate();
  }

  saveReaderTheme(revision:number,theme:ReaderSettings['theme']) {
    return this.db.transaction(()=>{
      const workspace=this.read(),previous=this.settings(),settings={...previous,theme};
      validateSettings(settings);
      if(workspace.revision!==revision)throw new LibraryError('stale-revision');
      if(previous.theme!==theme){
        this.save(this.libraryId,revision,workspace.snapshot);
        this.db.prepare('UPDATE reader_settings SET theme=? WHERE singleton=1').run(theme);
      }
      return {settings,workspace:this.read()};
    }).immediate();
  }

  listBooks(): Book[] {
    return this.db.prepare('SELECT * FROM books ORDER BY imported_at DESC, book_id').all() as Book[];
  }
  findBook(fingerprint: string): Book | undefined {
    return this.db.prepare('SELECT * FROM books WHERE fingerprint = ?').get(fingerprint) as Book | undefined;
  }
  /** Private transfer proofs come only from completed hash streams, never the manifest alone. */
  private verifyResource(reference:string,sha256:string,bytes?:number){
    const file=resourcePath(this.root,reference),info=statSync(file);
    if(!info.isFile()||bytes!==undefined&&info.size!==bytes)throw new LibraryError('corrupt');
    if(this.transferResources){const proof=this.transferResources.get('resources/'+reference);if(!proof||proof.bytes!==info.size||proof.ino!==info.ino||proof.mtimeMs!==info.mtimeMs||proof.sha256!==sha256)throw new LibraryError('corrupt');}
    else if(fileDigest(file)!==sha256)throw new LibraryError('corrupt');
  }
  private verifyBookFiles(book: Book, content: Content) {
    if (!uuid.test(book.book_id) || !['docx','pdf','epub'].includes(book.format) || (book.format==='epub'&&content.version!==2) || (content.layout==='original-pdf'&&book.format!=='pdf') || !book.title.trim()
      || !Number.isFinite(Date.parse(book.imported_at)) || book.original_path !== `books/${book.book_id}/original.${book.format}`) throw new LibraryError('corrupt');
    this.verifyResource(book.original_path,book.fingerprint);
    for (const resource of content.resources) {
      if (!resource.path.startsWith(`books/${book.book_id}/images/`)) throw new LibraryError('corrupt');
      this.verifyResource(resource.path,resource.sha256,resource.size);
    }
  }
  private bookContentRow(id:string) {
    const row=this.db.prepare('SELECT content_id,content_version,CASE WHEN octet_length(content_json)<=? THEN content_json END AS content_json FROM book_content WHERE book_id=?')
      .get(converterOutputByteLimit,id) as {content_id:string;content_version:number;content_json:string|null}|undefined;
    if(!row)throw new LibraryError('corrupt');
    if(row.content_json===null)throw new LibraryError('book-content-size-limit');
    return {...row,content_json:row.content_json};
  }
  private readVerifiedBook(id:string) {
    const book = this.db.prepare('SELECT * FROM books WHERE book_id = ?').get(id) as Book | undefined;
    const row=this.bookContentRow(id);
    if (!book) throw new LibraryError('corrupt');
    let content: Content;
    const proof=this.validatedRows.get(id),rowDigest=digest(row.content_json);
    try {
      content=JSON.parse(row.content_json);
      if(proof?.fingerprint!==book.fingerprint||proof.digest!==rowDigest)validateContent(content,book.fingerprint);
    }
    catch { throw new LibraryError('corrupt'); }
    if (row.content_version !== content.version || row.content_id !== content.identity.content_id) throw new LibraryError('corrupt');
    this.verifyBookFiles(book, content);
    this.validatedRows.set(id,{fingerprint:book.fingerprint,digest:rowDigest});
    return {book,content,contentJson:row.content_json};
  }
  getBook(id:string):{book:Book;content:Content} {
    const {book,content}=this.readVerifiedBook(id);return {book,content};
  }
  encodedBook(id:string) {
    const {book,contentJson}=this.readVerifiedBook(id);return {book,contentJson};
  }
  private validateBookState() {
    const version=this.formatVersion;
    if(version<2)return;
    if(version>=3)this.settings();
    for(const book of this.listBooks()){
      const id=book.book_id,content=this.getBook(id).content;
      // Reuse the verified body for this book's positions and notes only.
      this.cachedBook={id,content};
      try {
        if(version>=3)this.validateReader(id,content);
        if(version>=4)this.validateBookNotes(id,content);
      } finally { this.cachedBook=undefined; }
    }
  }
  insertBook(book: Book, content: Content): Book {
    validateContent(content, book.fingerprint);
    this.verifyBookFiles(book, content);
    const notesVersion=randomUUID(),bookmarksVersion=randomUUID();let inserted=false;
    const publish=()=>{if(inserted){this.notesVersion=notesVersion;this.bookmarksVersion=bookmarksVersion;}};
    try{const result=this.db.transaction(() => {
      const duplicate = this.findBook(book.fingerprint);
      if (duplicate) return duplicate;
      const contentJson=JSON.stringify(content);
      if(Buffer.byteLength(contentJson)>converterOutputByteLimit)throw new LibraryError('book-content-size-limit');
      this.db.prepare('INSERT INTO books VALUES (@book_id,@fingerprint,@title,@format,@original_path,@imported_at)').run(book);
      this.db.prepare('INSERT INTO book_content VALUES (?, ?, ?, ?)').run(book.book_id,content.identity.content_id,content.version,contentJson);
      inserted=true;return book;
    }).immediate();publish();return result;}catch(error){if(this.db.inTransaction){this.close();throw new LibraryError('worker-failed');}try{if(inserted&&this.findBook(book.fingerprint))publish();}catch{this.close();throw new LibraryError('worker-failed');}throw error;}
  }
  bookImage(id: string, ref: string) {
    const resource=this.readerContent(id).resources.find(item=>item.ref===ref);
    if(!resource)throw new LibraryError('corrupt');
    return readBookImage(resourcePath(this.root,resource.path),resource);
  }
  getOriginalPdf(id:string):Uint8Array {
    if(typeof id!=='string' || !uuid.test(id))throw new LibraryError('book-not-found');
    const row=this.db.prepare('SELECT format,original_path FROM books WHERE book_id=?').get(id) as Pick<Book,'format'|'original_path'>|undefined;
    if(!row)throw new LibraryError('book-not-found');
    if(row.format!=='pdf')throw new LibraryError('unsupported-format');
    if(row.original_path!==`books/${id}/original.pdf`)throw new LibraryError('corrupt');
    const fd=openSync(resourcePath(this.root,row.original_path),'r');
    try {
      const size=fstatSync(fd).size;
      if(size>originalPdfByteLimit)throw new LibraryError('pdf-size-limit');
      const {book}=this.getBook(id);
      const bytes=readVerifiedBytes(fd,size,book.fingerprint);
      return new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    } finally {closeSync(fd);}
  }
  settings(): ReaderSettings {
    const rows=this.db.prepare('SELECT mode,font_size AS fontSize,line_height AS lineHeight,margin,font,theme FROM reader_settings').all();
    try { if(rows.length!==1) throw Error(); validateSettings(rows[0]); return rows[0]; }
    catch { throw new LibraryError('corrupt'); }
  }
  private readerContent(id:string):Content {
    if(typeof id!=='string' || !uuid.test(id) || !this.db.prepare('SELECT 1 FROM books WHERE book_id=?').get(id)) throw new LibraryError('book-not-found');
    if(this.cachedBook?.id!==id)this.cachedBook={id,content:this.getBook(id).content};
    return this.cachedBook.content;
  }
  listBookmarks(id:string,cursor:PageCursor|null,session:string) {
    return this.db.transaction(()=>{
      const scope=JSON.stringify(['bookmarks',id]),offset=this.offset(cursor,session,scope,this.bookmarksVersion);
      this.readerContent(id);
      const total=(this.db.prepare('SELECT count(*) AS n FROM bookmarks WHERE book_id=?').get(id) as {n:number}).n;
      // Validated unit IDs share a book prefix and a zero-padded ordinal. Length
      // keeps the order numeric even when the ordinal outgrows the padding.
      const rows=this.db.prepare(`SELECT bookmark_id AS bookmarkId,title,content_id AS contentId,unit_id AS unitId,offset
        FROM bookmarks WHERE book_id=? ORDER BY length(unit_id),unit_id,offset,bookmark_id LIMIT 15 OFFSET ?`)
        .all(id,offset) as (Position&{bookmarkId:string;title:string|null})[];
      const items=rows.map(({bookmarkId,title,...position})=>({bookmarkId,title,position}));
      return {...this.page(items,total,offset,session,scope,this.bookmarksVersion),workspace:this.read(),bookId:id};
    })();
  }
  private bookmark(bookmarkId:string):Bookmark|null {
    const row=this.db.prepare('SELECT bookmark_id AS bookmarkId,title,content_id AS contentId,unit_id AS unitId,offset FROM bookmarks WHERE bookmark_id=?').get(bookmarkId) as (Position&{bookmarkId:string;title:string|null})|undefined;
    if(!row)return null;const {bookmarkId:id,title,...position}=row;return {bookmarkId:id,title,position};
  }
  getReader(id:string):ReaderData & SavedWorkspace {
    return this.db.transaction(()=>{
      const content=this.readerContent(id);
      const position=this.db.prepare('SELECT content_id AS contentId,unit_id AS unitId,offset FROM reading_positions WHERE book_id=?').get(id) as Position|undefined;
      const bookmarkCount=(this.db.prepare('SELECT count(*) AS n FROM bookmarks WHERE book_id=?').get(id) as {n:number}).n;
      try {if(position)resolvePosition(content,position);if((position||bookmarkCount)&&!firstPosition(content))throw Error();}catch{throw new LibraryError('corrupt');}
      return {...this.read(),bookId:id,settings:this.settings(),position:position??null,bookmarkCount};
    })();
  }
  private validateReader(id:string,content:Content) {
    this.getReader(id);
    try {
      for(const row of this.db.prepare('SELECT bookmark_id AS bookmarkId FROM bookmarks WHERE book_id=?').all(id) as {bookmarkId:string}[]){
        const b=this.bookmark(row.bookmarkId)!;
        resolvePosition(content,b.position);
        if(!uuid.test(b.bookmarkId)||b.title!==null&&(typeof b.title!=='string'||!b.title.trim()||b.title!==b.title.trim()))throw Error();
      }
    } catch {throw new LibraryError('corrupt');}
  }
  saveReader(id:string,revision:number,changes:ReaderChanges,openedBookId?:string):ReaderData & SavedWorkspace {
    const content=this.readerContent(id);
    if(!changes || typeof changes!=='object' || Array.isArray(changes) || !Object.keys(changes).length
      || Object.keys(changes).some(k=>!['position','settings','workspace'].includes(k))) throw new LibraryError('invalid-reader-state');
    if('position' in changes) { if(!firstPosition(content)) throw new LibraryError('invalid-position');resolvePosition(content,changes.position!); }
    if('settings' in changes) validateSettings(changes.settings);
    if('workspace' in changes) validateWorkspace(changes.workspace,this.resolves);
    return this.db.transaction(()=>{
      const before=this.getReader(id);
      if(!Number.isSafeInteger(revision) || before.revision!==revision) throw new LibraryError('stale-revision');
      const different=changes.position && (!before.position||changes.position.contentId!==before.position.contentId||changes.position.unitId!==before.position.unitId||changes.position.offset!==before.position.offset)
        || changes.settings && Object.keys(changes.settings).some(k=>changes.settings![k as keyof ReaderSettings]!==before.settings[k as keyof ReaderSettings])
        || changes.workspace && JSON.stringify(changes.workspace)!==JSON.stringify(before.snapshot);
      if(openedBookId!==undefined&&openedBookId!==id)throw new LibraryError('invalid-workspace');
      if(!different&&openedBookId===undefined) return before;
      if(revision===Number.MAX_SAFE_INTEGER) throw new LibraryError('revision-exhausted');
      if(openedBookId!==undefined)this.recordBookOpen(openedBookId,changes.workspace,revision+1);
      if(changes.position) this.db.prepare('INSERT INTO reading_positions VALUES(?,?,?,?) ON CONFLICT(book_id) DO UPDATE SET content_id=excluded.content_id,unit_id=excluded.unit_id,offset=excluded.offset').run(id,changes.position.contentId,changes.position.unitId,changes.position.offset);
      if(changes.settings) {
        const v=changes.settings;
        this.db.prepare('UPDATE reader_settings SET mode=?,font_size=?,line_height=?,margin=?,font=?,theme=? WHERE singleton=1').run(v.mode,v.fontSize,v.lineHeight,v.margin,v.font,v.theme);
      }
      this.db.prepare('UPDATE workspace_state SET revision=revision+1,snapshot_json=? WHERE singleton=1 AND revision=?').run(JSON.stringify(changes.workspace??before.snapshot),revision);
      return this.getReader(id);
    }).immediate();
  }
  private bookmarkWrite(id:string,revision:number,write:()=>boolean) {
    return this.noteTransaction(()=>{
      const before=this.getReader(id);
      if(!Number.isSafeInteger(revision)||before.revision!==revision)throw new LibraryError('stale-revision');
      if(write()) {
        if(revision===Number.MAX_SAFE_INTEGER)throw new LibraryError('revision-exhausted');
        this.db.prepare('UPDATE workspace_state SET revision=revision+1 WHERE singleton=1 AND revision=?').run(revision);
      }
      return this.getReader(id);
    },'bookmarks');
  }
  private bookmarkTitle(title:string|null) {
    if(title!==null&&typeof title!=='string')throw new LibraryError('invalid-bookmark');
    return title?.trim()||null;
  }
  addBookmark(id:string,revision:number,position:Position,title:string|null) {
    const content=this.readerContent(id);resolvePosition(content,position);
    if(!firstPosition(content))throw new LibraryError('invalid-position');
    const normalized=this.bookmarkTitle(title);let bookmarkId='';
    const state=this.bookmarkWrite(id,revision,()=>{
      const existing=this.db.prepare('SELECT bookmark_id FROM bookmarks WHERE book_id=? AND content_id=? AND unit_id=? AND offset=?').get(id,position.contentId,position.unitId,position.offset) as {bookmark_id:string}|undefined;
      if(existing){bookmarkId=existing.bookmark_id;return false;}
      bookmarkId=randomUUID();this.db.prepare('INSERT INTO bookmarks VALUES(?,?,?,?,?,?)').run(bookmarkId,id,position.contentId,position.unitId,position.offset,normalized);return true;
    });
    return {state,bookmark:this.bookmark(bookmarkId)!};
  }
  renameBookmark(id:string,revision:number,bookmarkId:string,title:string|null) {
    if(typeof bookmarkId!=='string'||!uuid.test(bookmarkId))throw new LibraryError('invalid-bookmark');
    const normalized=this.bookmarkTitle(title);
    const state=this.bookmarkWrite(id,revision,()=>{
      const row=this.db.prepare('SELECT book_id,title FROM bookmarks WHERE bookmark_id=?').get(bookmarkId) as {book_id:string;title:string|null}|undefined;
      if(!row||row.book_id!==id)throw new LibraryError('invalid-bookmark');
      if(row.title===normalized)return false;
      this.db.prepare('UPDATE bookmarks SET title=? WHERE bookmark_id=?').run(normalized,bookmarkId);return true;
    });
    return {state,bookmark:this.bookmark(bookmarkId)!};
  }
  removeBookmark(id:string,revision:number,bookmarkId:string) {
    if(typeof bookmarkId!=='string'||!uuid.test(bookmarkId))throw new LibraryError('invalid-bookmark');
    const state=this.bookmarkWrite(id,revision,()=>{
      const row=this.db.prepare('SELECT book_id FROM bookmarks WHERE bookmark_id=?').get(bookmarkId) as {book_id:string}|undefined;
      if(!row)return false;if(row.book_id!==id)throw new LibraryError('invalid-bookmark');
      this.db.prepare('DELETE FROM bookmarks WHERE bookmark_id=?').run(bookmarkId);return true;
    });
    return {state,bookmark:null};
  }

  private noteColor():MarkerColor {
    const rows=this.db.prepare('SELECT last_marker_color AS color FROM note_settings').all() as {color:MarkerColor}[];
    if(rows.length!==1 || !markerColors.includes(rows[0].color))throw new LibraryError('corrupt');
    return rows[0].color;
  }
  private anchorRows(bookId:string):AnchorHint[] {
    const content=this.readerContent(bookId),ranks=new Map(content.identity.units.map((u,i)=>[u.id,i]));
    const pageProjection=Number(this.db.pragma('user_version',{simple:true}))>=5?'EXISTS(SELECT 1 FROM note_page_links l WHERE l.note_id=n.note_id)':'0';
    const rows=this.db.prepare('SELECT note_id,anchor_id,content_id,start_unit_id,start_offset,end_unit_id,end_offset,marker_style,marker_color,EXISTS(SELECT 1 FROM note_thoughts t WHERE t.note_id=n.note_id) AS has_thought,'+pageProjection+' AS has_page_links FROM reading_notes n WHERE book_id=?').all(bookId) as {note_id:string;anchor_id:string;content_id:string;start_unit_id:string;start_offset:number;end_unit_id:string;end_offset:number;marker_style:Marker['style']|null;marker_color:MarkerColor|null;has_thought:number;has_page_links:number}[];
    return rows.map(r=>({noteId:r.note_id,anchorId:r.anchor_id,bookId,range:{start:{contentId:r.content_id,unitId:r.start_unit_id,offset:r.start_offset},end:{contentId:r.content_id,unitId:r.end_unit_id,offset:r.end_offset}},marker:r.marker_style===null&&r.marker_color===null?null:{style:r.marker_style!,color:r.marker_color!},hasThought:!!r.has_thought,hasPageLinks:!!r.has_page_links}))
      .sort((a,b)=>ranks.get(a.range.start.unitId)!-ranks.get(b.range.start.unitId)!||a.range.start.offset-b.range.start.offset||a.noteId.localeCompare(b.noteId));
  }
  private thoughtRow(thoughtId:string):Thought|undefined {
    return this.db.prepare('SELECT thought_id AS thoughtId,role,sequence,text,created_at AS createdAt,updated_at AS updatedAt FROM note_thoughts WHERE thought_id=?').get(thoughtId) as Thought|undefined;
  }
  private summary(noteId:string):NoteSummary|null {
    const r=this.db.prepare('SELECT * FROM reading_notes WHERE note_id=?').get(noteId) as {note_id:string;anchor_id:string;book_id:string;content_id:string;start_unit_id:string;start_offset:number;end_unit_id:string;end_offset:number;marker_style:Marker['style']|null;marker_color:MarkerColor|null;created_at:string;updated_at:string}|undefined;
    if(!r)return null;
    const content=this.readerContent(r.book_id),start={contentId:r.content_id,unitId:r.start_unit_id,offset:r.start_offset},end={contentId:r.content_id,unitId:r.end_unit_id,offset:r.end_offset};
    const selected=resolveSelection(content,start,end),rank=unitIndexFor(content,start.unitId);
    const chapter=content.outline.filter(o=>unitIndexFor(content,o.unitId)<=rank).at(-1);
    const title=this.db.prepare('SELECT title FROM books WHERE book_id=?').get(r.book_id) as {title:string};
    const main=this.db.prepare("SELECT thought_id FROM note_thoughts WHERE note_id=? AND role='main'").get(noteId) as {thought_id:string}|undefined;
    const count=this.db.prepare("SELECT count(*) AS n FROM note_thoughts WHERE note_id=? AND role='reply'").get(noteId) as {n:number};
    return {noteId,anchorId:r.anchor_id,bookId:r.book_id,range:{start,end},marker:r.marker_style===null?null:{style:r.marker_style,color:r.marker_color!},mainThought:main?this.thoughtRow(main.thought_id)!:null,replyCount:count.n,pageCount:Number(this.db.pragma('user_version',{simple:true}))>=5?(this.db.prepare('SELECT count(*) AS n FROM note_page_links WHERE note_id=?').get(noteId) as {n:number}).n:0,createdAt:r.created_at,updatedAt:r.updated_at,source:{bookTitle:title.title,sectionId:selected.sectionId,chapterTitle:chapter?.title??null,quote:selected.quote,progress:contentProgress(content,start)}};
  }
  private validateBookNotes(id:string,content:Content) {
    try {
      const anchors=this.anchorRows(id);
      const compare=(a:Position,b:Position)=>resolvePosition(content,a).unitIndex-resolvePosition(content,b).unitIndex||a.offset-b.offset;
      let previous:AnchorHint|undefined;
      for(const anchor of anchors) {
        validateNoteId(anchor.noteId);validateNoteId(anchor.anchorId);
        const selected=resolveSelection(content,anchor.range.start,anchor.range.end);
        if(selected.start!==anchor.range.start||!anchor.marker&&!anchor.hasThought&&!anchor.hasPageLinks||previous&&compare(previous.range.end,anchor.range.start)>0)throw Error();
        if(anchor.marker)validateMarker(anchor.marker);
        const note=this.summary(anchor.noteId)!;
        const date=(v:string)=>new Date(v).toISOString()===v;
        if(!date(note.createdAt)||!date(note.updatedAt))throw Error();
        for(const row of this.db.prepare('SELECT thought_id FROM note_thoughts WHERE note_id=? ORDER BY sequence').iterate(anchor.noteId) as Iterable<{thought_id:string}>) {
          const t=this.thoughtRow(row.thought_id)!;validateNoteId(t.thoughtId);
          if(!['main','reply'].includes(t.role)||!Number.isSafeInteger(t.sequence)||(t.role==='main'?t.sequence!==0:t.sequence<=0)||!t.text.trim()||!date(t.createdAt)||!date(t.updatedAt))throw Error();
        }
        previous=anchor;
      }
    }catch{throw new LibraryError('corrupt');}
  }
  private offset(cursor:PageCursor|null,session:string,scope:string,version:string) {
    if(cursor===null)return 0;
    if(!fields(cursor,['session','libraryId','scope','version','offset'])||typeof cursor.session!=='string'||typeof cursor.libraryId!=='string'||typeof cursor.scope!=='string'||typeof cursor.version!=='string'||!Number.isSafeInteger(cursor.offset)||cursor.offset<=0||cursor.offset%15!==0)throw new LibraryError('invalid-page');
    if(cursor.session!==session||cursor.libraryId!==this.libraryId||cursor.scope!==scope)throw new LibraryError('invalid-page');
    if(cursor.version!==version)throw new LibraryError('stale-page');
    return cursor.offset;
  }
  private page<T>(items:T[],total:number,offset:number,session:string,scope:string,version:string):PageData<T> {
    if(offset>0&&offset>=total)throw new LibraryError('invalid-page');
    const next=offset+items.length;
    return {items,total,version,next:next<total?{session,libraryId:this.libraryId,scope,version,offset:next}:null};
  }
  private matches(anchor:AnchorHint,query:string,content:Content,thoughts:Database.Statement) {
    if(!query)return true;
    // Retain only the boundary needed by includes(), including cross-field matches.
    let tail='';
    const feed=(text:string)=>{const chunk=tail+text,found=chunk.includes(query);tail=query.length>1?chunk.slice(1-query.length):'';return found;};
    if(feed(resolveSelection(content,anchor.range.start,anchor.range.end).quote))return true;
    for(const row of thoughts.iterate(anchor.noteId) as Iterable<{text:string}>)if(feed(' ')||feed(row.text))return true;
    return false;
  }
  listNotes(query:NoteListQuery,cursor:PageCursor|null,session:string) {
    if(!fields(query,['bookId','filter','query'])||query.bookId!==null&&typeof query.bookId!=='string'||!['all','marked'].includes(query.filter)||typeof query.query!=='string'||query.bookId===null&&query.query.trim())throw new LibraryError('invalid-page');
    return this.db.transaction(()=>{
      const scope=JSON.stringify(['notes',query.bookId,query.filter,query.query.trim()]),offset=this.offset(cursor,session,scope,this.notesVersion);
      const counts={all:0,marked:0};let total=0;const items:NoteSummary[]=[];
      const text=query.query.trim(),thoughts=this.db.prepare('SELECT text FROM note_thoughts WHERE note_id=? ORDER BY sequence');
      for(const book of query.bookId===null?this.listBooks().filter(book=>!this.isRemoved(book.book_id)):[{book_id:query.bookId}]) {
       const content=this.readerContent(book.book_id);
       if(!text){
        const {n,marked}=this.db.prepare('SELECT count(*) AS n,count(marker_style) AS marked FROM reading_notes WHERE book_id=?')
          .get(book.book_id) as {n:number;marked:number};
        counts.all+=n;counts.marked+=marked;
        const size=query.filter==='marked'?marked:n;
        if(total+size>offset&&items.length<15){
          const rows=this.db.prepare(`SELECT note_id FROM reading_notes WHERE book_id=? AND (?=0 OR marker_style IS NOT NULL)
            ORDER BY length(start_unit_id),start_unit_id,start_offset,note_id LIMIT ? OFFSET ?`)
            .all(book.book_id,Number(query.filter==='marked'),15-items.length,Math.max(0,offset-total)) as {note_id:string}[];
          for(const row of rows)items.push(this.summary(row.note_id)!);
        }
        total+=size;
        continue;
       }
       for(const anchor of this.anchorRows(book.book_id)) {
        counts.all++;if(anchor.marker)counts.marked++;
        if(query.filter==='marked'&&!anchor.marker||!this.matches(anchor,text,content,thoughts))continue;
        if(total>=offset&&items.length<15)items.push(this.summary(anchor.noteId)!);total++;
       }
      }
      return {...this.page(items,total,offset,session,scope,this.notesVersion),workspace:this.read(),lastMarkerColor:this.noteColor(),counts};
    })();
  }
  getNote(bookId:string,noteId:string,session:string) {
    validateNoteId(noteId);this.readerContent(bookId);
    return this.db.transaction(()=>{
      const note=this.summary(noteId);if(!note||note.bookId!==bookId)throw new LibraryError('note-not-found');
      const {workspace,bookId:_,noteId:__,...replies}=this.listNoteReplies(bookId,noteId,null,session);
      return {workspace,lastMarkerColor:this.noteColor(),note,replies};
    })();
  }
  listNoteReplies(bookId:string,noteId:string,cursor:PageCursor|null,session:string) {
    validateNoteId(noteId);this.readerContent(bookId);
    return this.db.transaction(()=>{
      const scope=JSON.stringify(['replies',bookId,noteId]),offset=this.offset(cursor,session,scope,this.notesVersion);
      if(!this.db.prepare('SELECT 1 FROM reading_notes WHERE book_id=? AND note_id=?').get(bookId,noteId))throw new LibraryError('note-not-found');
      const total=(this.db.prepare("SELECT count(*) AS n FROM note_thoughts WHERE note_id=? AND role='reply'").get(noteId) as {n:number}).n;
      const items=this.db.prepare("SELECT thought_id AS thoughtId,role,sequence,text,created_at AS createdAt,updated_at AS updatedAt FROM note_thoughts WHERE note_id=? AND role='reply' ORDER BY sequence LIMIT 15 OFFSET ?").all(noteId,offset) as Thought[];
      return {...this.page(items,total,offset,session,scope,this.notesVersion),workspace:this.read(),bookId,noteId};
    })();
  }
  listNoteAnchors(bookId:string,window:NoteRange,cursor:PageCursor|null,session:string) {
    const content=this.readerContent(bookId);
    if(!fields(window,['start','end']))throw new LibraryError('invalid-page');
    const compare=(a:Position,b:Position)=>resolvePosition(content,a).unitIndex-resolvePosition(content,b).unitIndex||a.offset-b.offset;
    if(compare(window.start,window.end)>=0)throw new LibraryError('invalid-page');
    return this.db.transaction(()=>{
      const scope=JSON.stringify(['anchors',bookId,window.start.contentId,window.start.unitId,window.start.offset,window.end.unitId,window.end.offset]),offset=this.offset(cursor,session,scope,this.notesVersion);
      const matches=this.anchorRows(bookId).filter(a=>compare(a.range.start,window.end)<0&&compare(window.start,a.range.end)<0);
      return {...this.page(matches.slice(offset,offset+15),matches.length,offset,session,scope,this.notesVersion),workspace:this.read(),bookId,window};
    })();
  }
  inspectNoteIdentity(query:NoteIdentityQuery|null) {
    if(query!==null) {
      if(!fields(query,['bookId','noteId','anchorId','thoughtId']))throw new LibraryError('invalid-note');
      this.readerContent(query.bookId);validateNoteId(query.noteId);if(query.anchorId!==null)validateNoteId(query.anchorId);if(query.thoughtId!==null)validateNoteId(query.thoughtId);
    }
    return this.db.transaction(()=>{
      const owner=query?.thoughtId?this.db.prepare('SELECT n.book_id AS bookId,n.note_id AS noteId FROM note_thoughts t JOIN reading_notes n ON n.note_id=t.note_id WHERE t.thought_id=?').get(query.thoughtId) as {bookId:string;noteId:string}|undefined:undefined;
      return {workspace:this.read(),lastMarkerColor:this.noteColor(),note:query?this.summary(query.noteId):null,anchorOwner:query?.anchorId?(this.db.prepare('SELECT book_id AS bookId,note_id AS noteId FROM reading_notes WHERE anchor_id=?').get(query.anchorId) as {bookId:string;noteId:string}|undefined)??null:null,thought:owner?{...owner,value:this.thoughtRow(query!.thoughtId!)!}:null};
    })();
  }
  private noteTransaction<T>(action:()=>T,domain:'notes'|'bookmarks'|null='notes'):T {
    const revision=this.read().revision,next=randomUUID();
    const publish=()=>{if(domain&&this.read().revision!==revision){if(domain==='notes')this.notesVersion=next;else this.bookmarksVersion=next;}};
    try{const result=this.db.transaction(action).immediate();publish();return result;}
    catch(error) {
      // Never return an uncertain live transaction to the worker queue.
      if(this.db.open&&this.db.inTransaction){this.close();throw new LibraryError('worker-failed');}
      try{publish();}catch{this.close();throw new LibraryError('worker-failed');}
      throw error;
    }
  }
  private noteRevision(revision:number) {
    if(!Number.isSafeInteger(revision)||revision!==this.read().revision)throw new LibraryError('stale-revision');
  }
  private advanceNoteRevision(revision:number) {
    if(revision===Number.MAX_SAFE_INTEGER)throw new LibraryError('revision-exhausted');
    this.db.prepare('UPDATE workspace_state SET revision=revision+1 WHERE singleton=1 AND revision=?').run(revision);
  }
  createNote(revision:number,bookId:string,noteId:string,anchorId:string,range:NoteRange,initial:InitialNote) {
    validateNoteId(noteId);validateNoteId(anchorId);
    if(!fields(range,['start','end']))throw new LibraryError('invalid-note');
    if(fields(initial,['kind','marker'])&&initial.kind==='marker')validateMarker(initial.marker);
    else if(fields(initial,['kind','thoughtId','text'])&&initial.kind==='thought'){validateNoteId(initial.thoughtId);if(typeof initial.text!=='string'||!initial.text.trim())throw new LibraryError('invalid-note');}
    else throw new LibraryError('invalid-note');
    const content=this.readerContent(bookId),selected=resolveSelection(content,range.start,range.end);
    return this.noteTransaction(()=>{
      this.noteRevision(revision);
      if(this.db.prepare('SELECT 1 FROM reading_notes WHERE note_id=? OR anchor_id=?').get(noteId,anchorId))throw new LibraryError('identity-conflict');
      if(initial.kind==='thought'&&this.db.prepare('SELECT 1 FROM note_thoughts WHERE thought_id=?').get(initial.thoughtId))throw new LibraryError('identity-conflict');
      const before=this.anchorRows(bookId);
      const anchors=findOverlap(content,selected,before.map(n=>({anchorId:n.anchorId,...n.range})));
      if(anchors.length)return {kind:'overlap' as const,workspace:this.read(),noteIds:before.filter(n=>anchors.includes(n.anchorId)).map(n=>n.noteId)};
      const now=new Date().toISOString();
      this.db.prepare('INSERT INTO reading_notes VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(noteId,anchorId,bookId,selected.start.contentId,selected.start.unitId,selected.start.offset,selected.end.unitId,selected.end.offset,initial.kind==='marker'?initial.marker.style:null,initial.kind==='marker'?initial.marker.color:null,now,now);
      if(initial.kind==='thought')this.db.prepare('INSERT INTO note_thoughts VALUES(?,?,?,?,?,?,?)').run(initial.thoughtId,noteId,'main',0,initial.text,now,now);
      this.advanceNoteRevision(revision);
      return {kind:'created' as const,saved:{workspace:this.read(),lastMarkerColor:this.noteColor(),note:this.summary(noteId)!,thought:initial.kind==='thought'?this.thoughtRow(initial.thoughtId)!:null}};
    });
  }


  private editNote(revision:number,bookId:string,noteId:string,edit:(note:NoteSummary)=>boolean,thoughtId?:string) {
    validateNoteId(noteId);this.readerContent(bookId);
    return this.noteTransaction(()=>{
      this.noteRevision(revision);
      const note=this.summary(noteId);
      if(!note||note.bookId!==bookId)throw new LibraryError('note-not-found');
      if(edit(note))this.advanceNoteRevision(revision);
      return {workspace:this.read(),lastMarkerColor:this.noteColor(),note:this.summary(noteId),thought:thoughtId?this.thoughtRow(thoughtId)??null:null};
    });
  }
  setNoteMarker(revision:number,bookId:string,noteId:string,marker:Marker|null) {
    if(marker!==null)validateMarker(marker);
    return this.editNote(revision,bookId,noteId,note=>{
      if(note.marker?.style===marker?.style&&note.marker?.color===marker?.color)return false;
      if(!marker&&!note.mainThought&&!note.replyCount&&!this.hasPageLinks(noteId))this.db.prepare('DELETE FROM reading_notes WHERE note_id=?').run(noteId);
      else this.db.prepare('UPDATE reading_notes SET marker_style=?,marker_color=?,updated_at=? WHERE note_id=?').run(marker?.style??null,marker?.color??null,new Date().toISOString(),noteId);
      return true;
    });
  }
  addThought(revision:number,bookId:string,noteId:string,thoughtId:string,role:'main'|'reply',text:string) {
    validateNoteId(thoughtId);
    if(!['main','reply'].includes(role)||typeof text!=='string'||!text.trim())throw new LibraryError('invalid-note');
    const value=role==='reply'?text.trim():text;
    return this.editNote(revision,bookId,noteId,note=>{
      if(this.db.prepare('SELECT 1 FROM note_thoughts WHERE thought_id=?').get(thoughtId))throw new LibraryError('identity-conflict');
      if(role==='main'&&note.mainThought)throw new LibraryError('main-thought-exists');
      const sequence=role==='main'?0:(this.db.prepare('SELECT coalesce(max(sequence),0) AS n FROM note_thoughts WHERE note_id=?').get(noteId) as {n:number}).n+1;
      if(!Number.isSafeInteger(sequence))throw new LibraryError('sequence-exhausted');
      const now=new Date().toISOString();
      this.db.prepare('INSERT INTO note_thoughts VALUES(?,?,?,?,?,?,?)').run(thoughtId,noteId,role,sequence,value,now,now);
      this.db.prepare('UPDATE reading_notes SET updated_at=? WHERE note_id=?').run(now,noteId);
      return true;
    },thoughtId);
  }
  updateThought(revision:number,bookId:string,noteId:string,thoughtId:string,text:string) {
    validateNoteId(thoughtId);
    if(typeof text!=='string')throw new LibraryError('invalid-note');
    return this.editNote(revision,bookId,noteId,note=>{
      const owner=this.db.prepare('SELECT note_id FROM note_thoughts WHERE thought_id=?').get(thoughtId) as {note_id:string}|undefined;
      const thought=owner?.note_id===noteId?this.thoughtRow(thoughtId):undefined;
      if(!thought)throw new LibraryError('thought-not-found');
      if(thought.text===text)return false;
      const now=new Date().toISOString();
      if(!text.trim())this.db.prepare('DELETE FROM note_thoughts WHERE thought_id=? AND note_id=?').run(thoughtId,noteId);
      else this.db.prepare('UPDATE note_thoughts SET text=?,updated_at=? WHERE thought_id=? AND note_id=?').run(text,now,thoughtId,noteId);
      if(!text.trim()&&!note.marker&&note.replyCount+(note.mainThought?1:0)===1&&!this.hasPageLinks(noteId))this.db.prepare('DELETE FROM reading_notes WHERE note_id=?').run(noteId);
      else this.db.prepare('UPDATE reading_notes SET updated_at=? WHERE note_id=?').run(now,noteId);
      return true;
    },thoughtId);
  }
  deleteNote(revision:number,bookId:string,noteId:string) {
    return this.editNote(revision,bookId,noteId,()=>{
      if(Number(this.db.pragma('user_version',{simple:true}))>=5)this.db.prepare('DELETE FROM note_page_links WHERE note_id=?').run(noteId);
      this.db.prepare('DELETE FROM note_thoughts WHERE note_id=?').run(noteId);
      this.db.prepare('DELETE FROM reading_notes WHERE note_id=?').run(noteId);return true;
    });
  }
  setLastMarkerColor(revision:number,color:MarkerColor) {
    if(!markerColors.includes(color))throw new LibraryError('invalid-note');
    return this.noteTransaction(()=>{
      this.noteRevision(revision);
      if(this.noteColor()!==color){this.db.prepare('UPDATE note_settings SET last_marker_color=? WHERE singleton=1').run(color);this.advanceNoteRevision(revision);}
      return {workspace:this.read(),lastMarkerColor:this.noteColor()};
    },null);
  }

  close() { this.validatedRows.clear();this.cachedBook=undefined;if(this.db.open)this.db.close(); }

  /** The existing upgrade backup and its comparison manifest are the only recovery evidence. */
  private writeUpgradeRecovery(value:{stage:string;complete:boolean}) {
    const directory=path.join(this.root,'.pending');noLinks(directory);
    const target=path.join(directory,'upgrade-recovery.json');if(existsSync(target))noLinks(target);
    const temp=target+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(value));
    const fd=openSync(temp,'r+');try{fsyncSync(fd);}finally{closeSync(fd);}renameSync(temp,target);
  }
  private verifyUpgradeRecovery(finish:boolean) {
    const directory=path.join(this.root,'.pending');if(!existsSync(directory))return;noLinks(directory);
    const marker=path.join(directory,'upgrade-recovery.json');
    if(!existsSync(marker)){
      for(const entry of readdirSync(directory,{withFileTypes:true}))if(entry.isDirectory()&&existsSync(path.join(directory,entry.name,'before-upgrade-manifest.json')))throw new LibraryError('corrupt');
      return;
    }
    try{
      noLinks(marker);const state:unknown=JSON.parse(readFileSync(marker,'utf8'));
      if(!pageFields(state,['stage','complete'])||!validPageId(state.stage)||typeof state.complete!=='boolean')throw Error();
      if(state.complete)return;
      const stage=path.join(directory,state.stage),manifest=path.join(stage,'before-upgrade-manifest.json'),backup=path.join(stage,'before-upgrade.sqlite');noLinks(manifest);noLinks(backup);
      const version=this.formatVersion, resources=this.resourceInventory(), recorded=fileDigest(manifest);
      const copy=new Database(backup,{readonly:true,fileMustExist:true});
      let sourceVersion:number, targetVersion:number|undefined;
      try {
        configure(copy);
        LibraryStore.validate(copy,this.libraryId,true);
        sourceVersion=Number(copy.pragma('user_version',{simple:true}));
        targetVersion=[5,6,7,currentFormat].find(target=>sourceVersion<target
          && (version===sourceVersion || version===target)
          && jsonDigest(upgradeManifestJson(copy,this.libraryId,sourceVersion,target,resources))===recorded);
      } finally { copy.close(); }
      if(targetVersion===undefined
        || jsonDigest(upgradeManifestJson(this.db,this.libraryId,sourceVersion,targetVersion,resources))!==recorded)
        throw new LibraryError('corrupt');
      if(version===targetVersion){
        if(targetVersion>=8&&this.db.prepare('SELECT 1 FROM removed_books UNION ALL SELECT 1 FROM pending_book_file_deletions LIMIT 1').get())throw Error();
        if(targetVersion>=6&&sourceVersion<6&&this.db.prepare('SELECT 1 FROM book_presentation LIMIT 1').get())throw Error();
        if(sourceVersion<5&&this.db.prepare('SELECT 1 FROM note_pages UNION ALL SELECT 1 FROM note_page_links UNION ALL SELECT 1 FROM page_images').get())throw Error();
        if(sourceVersion<4&&(this.noteColor()!=='yellow'||this.db.prepare('SELECT 1 FROM reading_notes UNION ALL SELECT 1 FROM note_thoughts').get()))throw Error();
        if(sourceVersion<3&&(JSON.stringify(this.settings())!==JSON.stringify({mode:'scrolling',fontSize:16,lineHeight:1.8,margin:'standard',font:'system',theme:'light'})||this.db.prepare('SELECT 1 FROM reading_positions UNION ALL SELECT 1 FROM bookmarks').get()))throw Error();
      }
      if(finish)this.writeUpgradeRecovery({stage:state.stage,complete:true});
    }catch{throw new LibraryError('corrupt');}
  }
  private hasPageLinks(noteId:string):boolean {
    return Number(this.db.pragma('user_version',{simple:true}))>=5&&!!this.db.prepare('SELECT 1 FROM note_page_links WHERE note_id=? LIMIT 1').get(noteId);
  }
  private resourceInventory():{relative:string;length:number;sha256:string}[] {
    const root=path.join(this.root,'resources'),rows:{relative:string;length:number;sha256:string}[]=[];
    const visit=(dir:string)=>{noLinks(dir);for(const item of readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,item.name);noLinks(file);if(item.isDirectory())visit(file);else if(item.isFile())rows.push({relative:path.relative(root,file).split(path.sep).join('/'),length:statSync(file).size,sha256:fileDigest(file)});else throw new LibraryError('unsafe-path');}};
    if(existsSync(root))visit(root);return rows.sort((a,b)=>a.relative.localeCompare(b.relative));
  }
  private pageRow(pageId:string):PageRow {
    if(!validPageId(pageId))throw new LibraryError('invalid-page');
    const row=this.db.prepare('SELECT * FROM note_pages WHERE page_id=?').get(pageId) as PageRow|undefined;
    if(!row)throw new LibraryError('page-not-found');return row;
  }
  private readPageDocument(row:PageRow):PageDocument {
    try{
      if(row.document_json.length>2097152||Buffer.byteLength(row.document_json)>2097152)throw Error();
      validatePageTitle(row.title);const document:unknown=JSON.parse(row.document_json);validatePageDocument(document);
      for(const resourceId of pageResourceIds(document)){
        const image=this.db.prepare('SELECT * FROM page_images WHERE resource_id=? AND page_id=?').get(resourceId,row.page_id) as {media_type:string;byte_length:number;sha256:string}|undefined;
        if(!image)throw Error();
        if(image.byte_length>20971520)throw Error();this.verifyResource(`page-images/${row.page_id}/${resourceId}.${image.media_type==='image/png'?'png':'jpg'}`,image.sha256,image.byte_length);
      }
      return document;
    }catch{throw new LibraryError('corrupt');}
  }
  private validatePages() {
    try{
      const date=(s:string)=>typeof s==='string'&&new Date(s).toISOString()===s;
      for(const row of this.db.prepare('SELECT * FROM note_pages').iterate() as Iterable<PageRow>){
        if(!validPageId(row.page_id)||!['free','from-note'].includes(row.creation_kind)||row.creation_kind==='free'&&row.creation_note_id!==null||row.creation_kind==='from-note'&&!validPageId(row.creation_note_id)||!Number.isSafeInteger(row.document_revision)||row.document_revision<0||row.document_revision===0&&row.last_save_id!==null||row.document_revision>0&&!validPageId(row.last_save_id)||!date(row.created_at)||!date(row.updated_at))throw Error();this.readPageDocument(row);
      }
      for(const row of this.db.prepare('SELECT * FROM note_page_links').iterate() as Iterable<{note_id:string;page_id:string;created_at:string}>){if(!validPageId(row.note_id)||!validPageId(row.page_id)||!date(row.created_at))throw Error();}
      for(const row of this.db.prepare('SELECT * FROM page_images').iterate() as Iterable<{resource_id:string;page_id:string;sha256:string;media_type:string;byte_length:number;width:number;height:number;created_at:string}>){if(!validPageId(row.resource_id)||!validPageId(row.page_id)||!/^[0-9a-f]{64}$/.test(row.sha256)||!['image/png','image/jpeg'].includes(row.media_type)||!Number.isSafeInteger(row.byte_length)||row.byte_length<1||row.byte_length>20971520||!Number.isSafeInteger(row.width)||!Number.isSafeInteger(row.height)||row.width<1||row.height<1||row.width*row.height>40000000||!date(row.created_at))throw Error();}
    }catch{throw new LibraryError('corrupt');}
  }
  getPage(pageId:string):StoredPageState {
    return this.db.transaction(()=>{const row=this.pageRow(pageId);const count=this.db.prepare('SELECT count(*) AS n FROM note_page_links WHERE page_id=?').get(pageId) as {n:number};return {workspace:this.read(),page:{pageId,title:row.title,createdAt:row.created_at,updatedAt:row.updated_at},document:this.readPageDocument(row),documentRevision:row.document_revision,lastSaveId:row.last_save_id,sourceCount:count.n};})();
  }
  private pageTransaction<T>(action:()=>T,notes=false,pages=true):T {
    const before=this.read().revision,next=randomUUID();
    try{return this.noteTransaction(action,notes?'notes':null);}finally{if(pages&&this.db.open&&this.read().revision!==before)this.pagesVersion=next;}
  }
  private validPageSource(source:unknown):source is PageSource{return pageFields(source,['kind'])&&source.kind==='free'||pageFields(source,['kind','noteId'])&&source.kind==='from-note'&&validPageId(source.noteId);}
  createPage(revision:number,pageId:string,source:PageSource):{kind:'created'|'existing';state:StoredPageState}{
    if(!Number.isSafeInteger(revision)||revision<0||!validPageId(pageId)||!this.validPageSource(source))throw new LibraryError('invalid-page');
    return this.pageTransaction(()=>{
      const existing=this.db.prepare('SELECT creation_kind,creation_note_id FROM note_pages WHERE page_id=?').get(pageId) as {creation_kind:string;creation_note_id:string|null}|undefined;
      if(existing){if(existing.creation_kind!==source.kind||existing.creation_note_id!==(source.kind==='from-note'?source.noteId:null))throw new LibraryError('identity-conflict');return {kind:'existing' as const,state:this.getPage(pageId)};}
      this.noteRevision(revision);if(revision===Number.MAX_SAFE_INTEGER)throw new LibraryError('revision-exhausted');if(source.kind==='from-note'&&!this.summary(source.noteId))throw new LibraryError('note-not-found');const now=new Date().toISOString();
      this.db.prepare('INSERT INTO note_pages VALUES(?,?,?,?,?,?,?,?,?)').run(pageId,source.kind,source.kind==='from-note'?source.noteId:null,'未命名页面',JSON.stringify({format:1,blocks:[]}),0,null,now,now);
      if(source.kind==='from-note'){this.db.prepare('INSERT INTO note_page_links VALUES(?,?,?)').run(source.noteId,pageId,now);this.db.prepare('UPDATE reading_notes SET updated_at=? WHERE note_id=?').run(now,source.noteId);}
      this.advanceNoteRevision(revision);return {kind:'created' as const,state:this.getPage(pageId)};
    },source.kind==='from-note');
  }

  savePage(revision:number,pageId:string,expectedDocumentRevision:number,saveId:string,target:PageTarget,session='',images:import('./page-images.js').PageImageMetadata[]=[]):{kind:'saved'|'unchanged'|'confirmed';state:StoredPageState} {
    try{if(!validPageId(pageId)||!validPageId(saveId)||!Number.isSafeInteger(revision)||revision<0||!Number.isSafeInteger(expectedDocumentRevision)||expectedDocumentRevision<0||!pageFields(target,['title','document','imageTokens'])||!Array.isArray(target.imageTokens)||target.imageTokens.some(x=>!validPageId(x))||new Set(target.imageTokens).size!==target.imageTokens.length)throw Error('invalid-page');validatePageTitle(target.title);validatePageDocument(target.document);compactBytes({session,revision,pageId,expectedDocumentRevision,saveId,...target},4194304);}catch(e){throw new LibraryError(e instanceof Error?e.message:'invalid-page');}
    return this.pageTransaction(()=>{
      const current=this.getPage(pageId),same=samePageTarget({title:current.page.title,document:current.document},{title:target.title,document:target.document});
      if(current.lastSaveId===saveId){if(current.documentRevision!==expectedDocumentRevision+1||!same)throw new LibraryError('identity-conflict');return {kind:'confirmed' as const,state:current};}
      if(current.documentRevision!==expectedDocumentRevision)throw new LibraryError('stale-page-document');this.noteRevision(revision);
      if(same){if(target.imageTokens.length)throw new LibraryError('invalid-page-image');return {kind:'unchanged' as const,state:current};}if(current.documentRevision===Number.MAX_SAFE_INTEGER||revision===Number.MAX_SAFE_INTEGER)throw new LibraryError('revision-exhausted');
      const needed=this.unpublishedPageResources(pageId,pageResourceIds(target.document));
      if(needed.length!==images.length||images.length!==target.imageTokens.length||needed.some(id=>!images.some(i=>i.resourceId===id&&i.pageId===pageId)))throw new LibraryError('invalid-page-image');
      for(const image of images)this.db.prepare('INSERT INTO page_images VALUES(?,?,?,?,?,?,?,?)').run(image.resourceId,pageId,image.sha256,image.mediaType,image.byteLength,image.width,image.height,new Date().toISOString());
      for(const resourceId of pageResourceIds(target.document)){const image=this.pageImage(pageId,resourceId),file=resourcePath(this.root,`page-images/${pageId}/${resourceId}.${image.mediaType==='image/png'?'png':'jpg'}`);if(statSync(file).size!==image.byteLength||digest(readFileSync(file))!==image.sha256)throw new LibraryError('corrupt');}
      const changed=this.db.prepare('UPDATE note_pages SET title=?,document_json=?,document_revision=document_revision+1,last_save_id=?,updated_at=? WHERE page_id=? AND document_revision=?').run(target.title,JSON.stringify(target.document),saveId,new Date().toISOString(),pageId,expectedDocumentRevision);
      if(changed.changes!==1)throw new LibraryError('stale-page-document');this.advanceNoteRevision(revision);return {kind:'saved' as const,state:this.getPage(pageId)};
    });
  }
  unpublishedPageResources(pageId:string,ids:string[]){this.pageRow(pageId);return ids.filter(id=>!this.db.prepare('SELECT 1 FROM page_images WHERE page_id=? AND resource_id=?').get(pageId,id));}
  pageImage(pageId:string,resourceId:string):import('./page-images.js').PageImageMetadata {
    this.pageRow(pageId);if(!validPageId(resourceId))throw new LibraryError('invalid-page-image');
    const row=this.db.prepare('SELECT resource_id AS resourceId,page_id AS pageId,sha256,media_type AS mediaType,byte_length AS byteLength,width,height FROM page_images WHERE page_id=? AND resource_id=?').get(pageId,resourceId) as import('./page-images.js').PageImageMetadata|undefined;
    if(!row)throw new LibraryError('invalid-page-image');return row;
  }
  listPages(query:{titleQuery:string;excludeLinkedNoteId:string|null},cursor:PageCursor|null,session:string){
    if(!pageFields(query,['titleQuery','excludeLinkedNoteId'])||typeof query.titleQuery!=='string'||query.excludeLinkedNoteId!==null&&!validPageId(query.excludeLinkedNoteId))throw new LibraryError('invalid-page');
    return this.db.transaction(()=>{
      if(query.excludeLinkedNoteId&&!this.summary(query.excludeLinkedNoteId))throw new LibraryError('note-not-found');
      const scope='pages:'+JSON.stringify(query),version=this.pagesVersion+(query.excludeLinkedNoteId?':'+this.pageLinksVersion({kind:'note',noteId:query.excludeLinkedNoteId}):''),offset=this.offset(cursor,session,scope,version);
      const where='instr(title,?)>0 AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM note_page_links l WHERE l.page_id=p.page_id AND l.note_id=?))',args=[query.titleQuery,query.excludeLinkedNoteId,query.excludeLinkedNoteId];
      const total=(this.db.prepare('SELECT count(*) AS n FROM note_pages p WHERE '+where).get(...args) as {n:number}).n;
      const items=this.db.prepare('SELECT page_id AS pageId,title,created_at AS createdAt,updated_at AS updatedAt FROM note_pages p WHERE '+where+' ORDER BY created_at DESC,page_id ASC LIMIT 15 OFFSET ?').all(...args,offset) as PageSummary[];
      return {...this.page(items,total,offset,session,scope,version),workspace:this.read()};
    })();
  }
  inspectPageWrite(query:{kind:'creation';pageId:string;source:PageSource}|{kind:'link';noteId:string;pageId:string}){
    if(!query||typeof query!=='object'||!validPageId(query.pageId))throw new LibraryError('invalid-page');
    if(query.kind==='link'){
      if(!pageFields(query,['kind','noteId','pageId'])||!validPageId(query.noteId))throw new LibraryError('invalid-page');
      return this.db.transaction(()=>{const noteExists=!!this.db.prepare('SELECT 1 FROM reading_notes WHERE note_id=?').get(query.noteId),pageExists=!!this.db.prepare('SELECT 1 FROM note_pages WHERE page_id=?').get(query.pageId);return {kind:'link' as const,workspace:this.read(),noteId:query.noteId,pageId:query.pageId,noteExists,pageExists,linked:noteExists&&pageExists&&!!this.db.prepare('SELECT 1 FROM note_page_links WHERE note_id=? AND page_id=?').get(query.noteId,query.pageId)};})();
    }
    if(!pageFields(query,['kind','pageId','source'])||query.kind!=='creation'||!this.validPageSource(query.source))throw new LibraryError('invalid-page');
    return this.db.transaction(()=>{const row=this.db.prepare('SELECT creation_kind,creation_note_id FROM note_pages WHERE page_id=?').get(query.pageId) as {creation_kind:'free'|'from-note';creation_note_id:string|null}|undefined;return {kind:'creation' as const,workspace:this.read(),pageId:query.pageId,creation:row?{kind:row.creation_kind,noteId:row.creation_note_id}:null,matches:row?row.creation_kind===query.source.kind&&row.creation_note_id===(query.source.kind==='from-note'?query.source.noteId:null):null};})();
  }
  setPageLink(revision:number,noteId:string,pageId:string,linked:boolean){
    if(!Number.isSafeInteger(revision)||revision<0||!validPageId(noteId)||!validPageId(pageId)||typeof linked!=='boolean')throw new LibraryError('invalid-page');
    return this.pageTransaction(()=>{
      this.noteRevision(revision);if(!this.db.prepare('SELECT 1 FROM note_pages WHERE page_id=?').get(pageId))throw new LibraryError('page-not-found');const note=this.summary(noteId);if(!note&&linked)throw new LibraryError('note-not-found');
      const existing=!!this.db.prepare('SELECT 1 FROM note_page_links WHERE note_id=? AND page_id=?').get(noteId,pageId),changed=existing!==linked;
      if(changed){if(revision===Number.MAX_SAFE_INTEGER)throw new LibraryError('revision-exhausted');const now=new Date().toISOString();if(linked)this.db.prepare('INSERT INTO note_page_links VALUES(?,?,?)').run(noteId,pageId,now);else this.db.prepare('DELETE FROM note_page_links WHERE note_id=? AND page_id=?').run(noteId,pageId);
        if(note&&!linked&&!note.marker&&!note.mainThought&&!note.replyCount&&!this.hasPageLinks(noteId))this.db.prepare('DELETE FROM reading_notes WHERE note_id=?').run(noteId);else this.db.prepare('UPDATE reading_notes SET updated_at=? WHERE note_id=?').run(now,noteId);this.advanceNoteRevision(revision);}
      const after=this.summary(noteId),pageCount=(this.db.prepare('SELECT count(*) AS n FROM note_page_links WHERE page_id=?').get(pageId) as {n:number}).n;
      return {kind:changed?'changed' as const:'unchanged' as const,workspace:this.read(),linked,noteExists:!!after,notePageCount:after?.pageCount??0,pageSourceCount:pageCount};
    },true,false);
  }
  private pageLinksVersion(query:import('../../shared/pages.js').PageLinkQuery){
    const hash=createHash('sha256');hash.update(JSON.stringify(query));
    const sql=query.kind==='note'?'SELECT l.page_id,l.created_at,p.title FROM note_page_links l JOIN note_pages p ON p.page_id=l.page_id WHERE l.note_id=? ORDER BY l.created_at,l.page_id':'SELECT l.note_id,l.created_at,n.book_id,n.content_id,n.start_unit_id,n.start_offset,n.end_unit_id,n.end_offset,b.title FROM note_page_links l JOIN reading_notes n ON n.note_id=l.note_id JOIN books b ON b.book_id=n.book_id WHERE l.page_id=? ORDER BY l.created_at,l.note_id';
    for(const row of this.db.prepare(sql).iterate(query.kind==='note'?query.noteId:query.pageId))hash.update(JSON.stringify(row)+'\n');return hash.digest('hex');
  }
  listPageLinks(query:import('../../shared/pages.js').PageLinkQuery,cursor:PageCursor|null,session:string){
    if(!query||typeof query!=='object'||!(['note','page'].includes(query.kind))||!pageFields(query,query.kind==='note'?['kind','noteId']:['kind','pageId'])||!validPageId(query.kind==='note'?query.noteId:query.pageId))throw new LibraryError('invalid-page');
    return this.db.transaction(()=>{
      const id=query.kind==='note'?query.noteId:query.pageId;
      if(query.kind==='note'){if(!this.summary(id))throw new LibraryError('note-not-found');}else if(!this.db.prepare('SELECT 1 FROM note_pages WHERE page_id=?').get(id))throw new LibraryError('page-not-found');
      const scope='page-links:'+JSON.stringify(query),version=this.pageLinksVersion(query),offset=this.offset(cursor,session,scope,version),where=query.kind==='note'?'note_id':'page_id',other=query.kind==='note'?'page_id':'note_id';
      const total=(this.db.prepare('SELECT count(*) AS n FROM note_page_links WHERE '+where+'=?').get(id) as {n:number}).n;
      const ids=this.db.prepare('SELECT '+other+' AS id FROM note_page_links WHERE '+where+'=? ORDER BY created_at,'+other+' LIMIT 15 OFFSET ?').all(id,offset) as {id:string}[];
      const items:import('../../shared/pages.js').PageLink[]=ids.map(row=>{if(query.kind==='note'){const page=this.db.prepare('SELECT page_id AS pageId,title FROM note_pages WHERE page_id=?').get(row.id) as {pageId:string;title:string}|undefined;if(!page)throw new LibraryError('corrupt');return page;}const note=this.summary(row.id);if(!note)throw new LibraryError('corrupt');return {noteId:note.noteId,bookId:note.bookId,bookTitle:note.source.bookTitle,chapterTitle:note.source.chapterTitle,quote:note.source.quote,range:note.range};});
      return {...this.page(items,total,offset,session,scope,version),workspace:this.read()};
    })();
  }

}
