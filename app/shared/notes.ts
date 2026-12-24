import type {Ready,Result} from './bridge.js';
import type {Position} from './reader.js';
import {fields} from './reader.js';
export const markerColors=['yellow','green','red','blue'] as const;
export type MarkerColor=typeof markerColors[number];
export type Marker={style:'highlight'|'wave'|'underline';color:MarkerColor};
export type NoteRange={start:Position;end:Position};
export type Thought={thoughtId:string;role:'main'|'reply';sequence:number;text:string;createdAt:string;updatedAt:string};
export type NoteSource={bookTitle:string;sectionId:string;chapterTitle:string|null;quote:string;progress:number};
export type NoteSummary={noteId:string;anchorId:string;bookId:string;range:NoteRange;marker:Marker|null;mainThought:Thought|null;replyCount:number;pageCount:number;createdAt:string;updatedAt:string;source:NoteSource};
export type PageCursor={session:string;libraryId:string;scope:string;version:string;offset:number};
export type PageData<T>={items:T[];total:number;version:string;next:PageCursor|null};
export type NoteListQuery={bookId:string|null;filter:'all'|'marked';query:string};
export type NoteListPage=PageData<NoteSummary>&{workspace:Ready;lastMarkerColor:MarkerColor;counts:{all:number;marked:number}};
export type NoteDetail={workspace:Ready;lastMarkerColor:MarkerColor;note:NoteSummary;replies:PageData<Thought>};
export type ReplyPage=PageData<Thought>&{workspace:Ready;bookId:string;noteId:string};
export type AnchorHint={noteId:string;anchorId:string;bookId:string;range:NoteRange;marker:Marker|null;hasThought:boolean;hasPageLinks:boolean};
export type AnchorPage=PageData<AnchorHint>&{workspace:Ready;bookId:string;window:NoteRange};
export type BookmarkPage=PageData<import('./reader.js').Bookmark>&{workspace:Ready;bookId:string};
export type NoteIdentityQuery={bookId:string;noteId:string;anchorId:string|null;thoughtId:string|null};
export type NoteIdentityState={workspace:Ready;lastMarkerColor:MarkerColor;note:NoteSummary|null;anchorOwner:{bookId:string;noteId:string}|null;thought:{bookId:string;noteId:string;value:Thought}|null};
export type InitialNote={kind:'marker';marker:Marker}|{kind:'thought';thoughtId:string;text:string};
export type NoteWrite={workspace:Ready;lastMarkerColor:MarkerColor;note:NoteSummary|null;thought:Thought|null};
export type CreateNoteResult={kind:'created';saved:NoteWrite&{note:NoteSummary}}|{kind:'overlap';workspace:Ready;noteIds:string[]};
export type MarkerColorState={workspace:Ready;lastMarkerColor:MarkerColor};
export type NotesBridge={
 listNotes(session:string,query:NoteListQuery,cursor:PageCursor|null):Promise<Result<NoteListPage>>;
 getNote(session:string,bookId:string,noteId:string):Promise<Result<NoteDetail>>;
 listNoteReplies(session:string,bookId:string,noteId:string,cursor:PageCursor|null):Promise<Result<ReplyPage>>;
 listNoteAnchors(session:string,bookId:string,window:NoteRange,cursor:PageCursor|null):Promise<Result<AnchorPage>>;
 listBookmarks(session:string,bookId:string,cursor:PageCursor|null):Promise<Result<BookmarkPage>>;
 inspectNoteIdentity(session:string,query:NoteIdentityQuery|null):Promise<Result<NoteIdentityState>>;
 createNote(session:string,revision:number,bookId:string,noteId:string,anchorId:string,range:NoteRange,initial:InitialNote):Promise<Result<CreateNoteResult>>;
 setNoteMarker(session:string,revision:number,bookId:string,noteId:string,marker:Marker|null):Promise<Result<NoteWrite>>;
 addThought(session:string,revision:number,bookId:string,noteId:string,thoughtId:string,role:Thought['role'],text:string):Promise<Result<NoteWrite>>;
 updateThought(session:string,revision:number,bookId:string,noteId:string,thoughtId:string,text:string):Promise<Result<NoteWrite>>;
 deleteNote(session:string,revision:number,bookId:string,noteId:string):Promise<Result<NoteWrite>>;
 setLastMarkerColor(session:string,revision:number,color:MarkerColor):Promise<Result<MarkerColorState>>;
};
export function validateNoteId(value:unknown):asserts value is string {
 if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value))throw Error('invalid-note');
}
export function validateMarker(value:unknown):asserts value is Marker {
 if(!fields(value,['style','color'])||!['highlight','wave','underline'].includes(value.style as string)||!markerColors.includes(value.color as MarkerColor))throw Error('invalid-note');
}
