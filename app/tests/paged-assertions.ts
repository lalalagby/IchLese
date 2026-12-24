import type {LibraryStore} from '../main/library/store.js';
import type {PageCursor,Thought} from '../shared/notes.js';
// Regression assertions traverse the real paged APIs; production never reconstructs this projection.
export function readSavedNotes(store:LibraryStore,bookId:string|null) {
 const session='test-pages';let cursor:PageCursor|null=null;
 const notes=[] as (NonNullable<ReturnType<LibraryStore['getNote']>['note']>&{thoughts:Thought[]})[];
 let page:ReturnType<LibraryStore['listNotes']>;
 do{page=store.listNotes({bookId,filter:'all',query:''},cursor,session);for(const note of page.items){let replyCursor:PageCursor|null=null;const thoughts:Thought[]=note.mainThought?[note.mainThought]:[];do{const replies=store.listNoteReplies(note.bookId,note.noteId,replyCursor,session);thoughts.push(...replies.items);replyCursor=replies.next;}while(replyCursor);notes.push({...note,thoughts});}cursor=page.next;}while(cursor);
 return {workspace:page.workspace,lastMarkerColor:page.lastMarkerColor,notes};
}
export function savedThoughts(store:LibraryStore,bookId:string,noteId:string){const detail=store.getNote(bookId,noteId,'test-pages');return [...(detail.note.mainThought?[detail.note.mainThought]:[]),...detail.replies.items];}
