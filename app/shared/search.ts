import type {PageDocument,Block,MapNode} from './pages.js';
export type SearchItem=({kind:'book';bookId:string}|{kind:'note';bookId:string;noteId:string}|{kind:'page';pageId:string})&{title:string;excerpt:string};
export type SearchCursor={session:string;libraryId:string;query:string;version:string;group:number;createdAt:string;id:string};
export type SearchReply={session:string;libraryId:string;items:SearchItem[];version:string;next:SearchCursor|null};
/** Yield saved fields individually: adjacent cells and paragraphs never form a match. */
export function* pageSearchFields(document:PageDocument):Generator<string>{
 function* tree(node:MapNode):Generator<string>{yield node.text;for(const child of node.children)yield* tree(child);}
 function* block(b:Block):Generator<string>{
  switch(b.type){
   case 'paragraph':case 'heading':case 'quote':yield b.text;break;
   case 'list':for(const item of b.items)yield item.text;break;
   case 'table':for(const c of b.columns)yield c.text;for(const r of b.rows)for(const c of r.cells)yield c.text;break;
   case 'image':yield b.alt;break;
   case 'toggle':yield b.title;for(const child of b.children)yield* block(child);break;
   case 'mindmap':yield* tree(b.root);break;
  }
 }
 for(const b of document.blocks)yield* block(b);
}
/** Preserve original text when Unicode lowercase expands (for example U+0130). */
export function matchingExcerpt(text:string,foldedQuery:string):string|null{
 const index=text.toLowerCase().indexOf(foldedQuery);if(index<0)return null;
 let original=0,folded=0;while(original<text.length&&folded<index){const c=String.fromCodePoint(text.codePointAt(original)!);original+=c.length;folded+=c.toLowerCase().length;}
 let start=Math.max(0,original-48);if(start>0&&/[\uDC00-\uDFFF]/.test(text[start]))start--;
 let end=Math.min(text.length,Math.max(original+foldedQuery.length,start+192),start+256-(start?1:0));if(end<text.length)end=Math.min(end,start+255-(start?1:0));if(end<text.length&&/[\uDC00-\uDFFF]/.test(text[end]))end--;
 return (start?'…':'')+text.slice(start,end)+(end<text.length?'…':'');
}
export const searchTitle=(text:string)=>{let end=text.length<=256?text.length:255;if(end<text.length&&/[\uDC00-\uDFFF]/.test(text[end]))end--;return text.slice(0,end)+(end<text.length?'…':'');};
export const searchQueryByteLimit=262144;
