// Full projections are only assembled by regression assertions through the real bounded APIs.
export async function readSavedNotes(page){return page.evaluate(async()=>{
 const s=await window.ichlese.getState();if(!s.ok||s.value.kind!=='ready')throw Error(s.ok?'state':s.code);
 const books=await window.ichlese.listBooks(s.value.session);if(!books.ok)throw Error(books.code);
 const bookId=s.value.snapshot.activeTab.kind==='book'?s.value.snapshot.activeTab.objectId:books.value[0].book_id;
 let cursor=null,result;const notes=[];
 do{result=await window.ichlese.listNotes(s.value.session,{bookId,filter:'all',query:''},cursor);if(!result.ok)throw Error(result.code);
 for(const note of result.value.items){let next=null;const thoughts=note.mainThought?[note.mainThought]:[];do{const replies=await window.ichlese.listNoteReplies(s.value.session,bookId,note.noteId,next);if(!replies.ok)throw Error(replies.code);thoughts.push(...replies.value.items);next=replies.value.next;}while(next);notes.push({...note,thoughts});}
 cursor=result.value.next;}while(cursor);
 return {...result.value,notes};
});}
