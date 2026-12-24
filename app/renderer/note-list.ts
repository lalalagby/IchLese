type NoteText={source:{quote:string};thoughts:{text:string}[]};
export function searchNotes<T extends NoteText>(notes:T[],query:string):T[] {
 const needle=query.trim();
 return needle?notes.filter(note=>[note.source.quote,...note.thoughts.map(t=>t.text)].join(' ').includes(needle)):notes;
}
