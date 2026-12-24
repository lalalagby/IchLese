import type { Content, ContentUnit } from './content.js';
import type { Workspace } from './workspace.js';
import type { Ready } from './bridge.js';
export type Position = { contentId:string; unitId:string; offset:number };
export type ReaderSettings = { mode:'scrolling'|'paginated'; fontSize:number; lineHeight:number; margin:'narrow'|'standard'|'wide'; font:'system'|'bundled'; theme:'light'|'eye'|'dark' };
export type Bookmark = {bookmarkId:string;position:Position;title:string|null};
export type ReaderChanges = {position?:Position;settings?:ReaderSettings;workspace?:Workspace};
export type ReaderData = {bookId:string;settings:ReaderSettings;position:Position|null;bookmarkCount:number};
export type BookmarkWrite<T extends Bookmark|null=Bookmark|null>={state:ReaderState;bookmark:T};
export type ReaderState = ReaderData & {workspace:Ready};
export function fields(value:unknown,keys:string[]):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).sort().join(',')===[...keys].sort().join(',');
}
export function validateSettings(value:unknown):asserts value is ReaderSettings {
  if(!fields(value,['mode','fontSize','lineHeight','margin','font','theme'])
    || !['scrolling','paginated'].includes(value.mode as string)
    || typeof value.fontSize!=='number' || !Number.isFinite(value.fontSize) || value.fontSize<12 || value.fontSize>22
    || typeof value.lineHeight!=='number' || !Number.isFinite(value.lineHeight) || value.lineHeight<1 || value.lineHeight>2.2
    || !['narrow','standard','wide'].includes(value.margin as string) || !['system','bundled'].includes(value.font as string)
    || !['light','eye','dark'].includes(value.theme as string)) throw Error('invalid-reader-state');
}
// Both content formats validate the unit ordinal when the book is opened.
export function unitIndexFor(content:Content,id:string|undefined):number {
  if(typeof id!=='string')return -1;
  const index=Number(id.slice(content.identity.content_id.length+2));
  return Number.isSafeInteger(index)&&index>=0&&content.identity.units[index]?.id===id?index:-1;
}
export function resolvePosition(content:Content,position:Position) {
  if(!fields(position,['contentId','unitId','offset']) || position.contentId!==content.identity.content_id || !Number.isSafeInteger(position.offset) || position.offset<0) throw Error('invalid-position');
  const unitIndex=unitIndexFor(content,position.unitId),unit=content.identity.units[unitIndex];
  if(!unit || (unit.text===undefined && (content.version!==2 || !['image','table'].includes(unit.kind)))) throw Error('invalid-position');
  const textLength=Array.from(unit.text??'').length;
  if(position.offset>textLength)throw Error('invalid-position');
  return {unitIndex,sectionId:unit.section_id,textLength};
}
/** Map a case-insensitive directory result back to the original book's code-point position. */
export function directoryHit(text:string,needle:string):{offset:number;excerpt:string}|null {
  const folded=text.toLocaleLowerCase(),index=folded.indexOf(needle);
  if(index<0)return null;
  const chars=Array.from(text);
  let offset=0;
  if(folded===text) {
    offset=Array.from(text.slice(0,index)).length;
  } else {
    // Whole prefixes preserve locale-sensitive context; a match in an expansion
    // belongs to the original character that produced it.
    let end=chars.length;
    while(offset<end) {
      const mid=Math.floor((offset+end+1)/2);
      if(chars.slice(0,mid).join('').toLocaleLowerCase().length<=index)offset=mid;
      else end=mid-1;
    }
  }
  return {offset,excerpt:chars.slice(Math.max(0,offset-15),offset+60).join('')};
}
export function directoryUnitHit(unit:ContentUnit,needle:string) {
  if(unit.text)return directoryHit(unit.text,needle);
  if(unit.kind==='table' && unit.source_map) {
    for(const row of unit.rows??[])for(const cell of row) {
      if(typeof cell!=='string')continue;
      const hit=directoryHit(cell,needle);
      if(hit)return {offset:0,excerpt:hit.excerpt};
    }
  }
  return null;
}
export function firstPosition(content:Content):Position|null {
  const unit=content.identity.units.find(u=>u.text?.length||(content.version===2&&u.kind==='table'&&u.source_map))??(content.version===2?content.identity.units[0]:undefined);
  return unit ? {contentId:content.identity.content_id,unitId:unit.id,offset:0} : null;
}
// Imported content is immutable. Release its code-point offsets when its owner is released.
const progressOffsets = new WeakMap<Content, Float64Array>();
export function contentProgress(content:Content,position:Position):number {
  const {unitIndex}=resolvePosition(content,position);
  let offsets=progressOffsets.get(content);
  if (!offsets) {
    const units=content.identity.units;
    offsets=new Float64Array(units.length+1);
    for(let i=0;i<units.length;i++) offsets[i+1]=offsets[i]+Array.from(units[i].text??'').length;
    progressOffsets.set(content,offsets);
  }
  const total=offsets[offsets.length-1];
  if(!total && content.version===2)return unitIndex/Math.max(1,content.identity.units.length-1);
  if(!total) throw Error('invalid-position');
  return (offsets[unitIndex]+position.offset)/total;
}
export function resolveSelection(content:Content,a:Position,b:Position) {
  if(content.layout==='original-pdf')throw Error('non-text-selection');
  const left=resolvePosition(content,a),right=resolvePosition(content,b);
  const reverse=left.unitIndex>right.unitIndex||left.unitIndex===right.unitIndex&&a.offset>b.offset;
  const start=reverse?b:a,end=reverse?a:b,from=reverse?right:left,to=reverse?left:right;
  const units=content.identity.units.slice(from.unitIndex,to.unitIndex+1);
  if(units.some(u=>typeof u.text!=='string'))throw Error('non-text-selection');
  if(units.some(u=>u.section_id!==from.sectionId))throw Error('cross-section-selection');
  const fragments=units.map((u,i)=>Array.from(u.text!).slice(i===0?start.offset:0,i===units.length-1?end.offset:undefined).join(''));
  if(!fragments.some(t=>t.length))throw Error('empty-selection');
  return {start,end,sectionId:from.sectionId,quote:fragments.join('\n')};
}
export function findOverlap(content:Content,range:{start:Position;end:Position},existing:{anchorId:string;start:Position;end:Position}[]):string[] {
  const selected=resolveSelection(content,range.start,range.end);
  const compare=(a:Position,b:Position)=>resolvePosition(content,a).unitIndex-resolvePosition(content,b).unitIndex||a.offset-b.offset;
  return existing.map(anchor=>({...resolveSelection(content,anchor.start,anchor.end),anchorId:anchor.anchorId}))
    .filter(anchor=>compare(anchor.start,selected.end)<0&&compare(selected.start,anchor.end)<0)
    .sort((a,b)=>compare(a.start,b.start)||compare(a.end,b.end)).map(a=>a.anchorId);
}
