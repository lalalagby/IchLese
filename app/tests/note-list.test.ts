import {test,expect} from 'vitest';
import {searchNotes} from '../renderer/note-list.js';
import type {NoteSummary,Thought} from '../shared/notes.js';
type NoteView=Omit<NoteSummary,'mainThought'|'replyCount'>&{thoughts:Thought[]};
const note=(id:string,quote:string,texts:string[]):NoteView=>({noteId:id,source:{quote},thoughts:texts.map(text=>({text}))} as NoteView);
test('book note search matches saved quote/main/replies once, literally and case sensitively, preserving input order',()=>{
 const notes=[note('later','甲😀ABC',['主想法','回复词','重复词']),note('earlier','另一原文',['回复词','回复词']),note('third','a.b [x]',[])];
 expect(searchNotes(notes,' 回复词 ').map(n=>n.noteId)).toEqual(['later','earlier']);
 expect(searchNotes(notes,'😀').map(n=>n.noteId)).toEqual(['later']);
 expect(searchNotes(notes,'abc')).toEqual([]);expect(searchNotes(notes,'ABC').map(n=>n.noteId)).toEqual(['later']);
 expect(searchNotes(notes,'.').map(n=>n.noteId)).toEqual(['third']);expect(searchNotes(notes,'不存在')).toEqual([]);
 expect(searchNotes(notes,'　 ')).toEqual(notes);expect(searchNotes(notes,'原文 回复词').map(n=>n.noteId)).toEqual(['earlier']);
});
