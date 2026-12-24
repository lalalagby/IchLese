import { isDeepStrictEqual } from 'node:util';
import { openSync, readSync, closeSync, fsyncSync, fstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Content, ContentUnit } from '../../shared/content.js';
import {bookImageByteLimit} from '../../shared/content.js';
import { LibraryError } from './errors.js';

export const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export function fileDigest(file: string): string {
  const fd = openSync(file, 'r');
  try { return descriptorDigest(fd); } finally { closeSync(fd); }
}
export function flushVerifiedFile(file:string, expected:string) {
  const fd=openSync(file,'r+');
  try {
    if(descriptorDigest(fd)!==expected)throw new LibraryError('corrupt');
    fsyncSync(fd);
  } finally { closeSync(fd); }
}
function descriptorDigest(fd:number) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(64 * 1024);
  let count;
  while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
    hash.update(buffer.subarray(0, count));
  }
  return hash.digest('hex');
}
export function readVerifiedBytes(fd:number,size:number,sha256:string) {
  const bytes=Buffer.alloc(size);
  let offset=0;
  while(offset<size){
    const count=readSync(fd,bytes,offset,size-offset,null);
    if(!count)throw new LibraryError('corrupt');
    offset+=count;
  }
  if(fstatSync(fd).size!==size||digest(bytes)!==sha256)throw new LibraryError('corrupt');
  return bytes;
}

export function readBookImage(file:string,resource:Content['resources'][number]) {
  if(resource.size>bookImageByteLimit)throw new LibraryError('book-image-size-limit');
  const fd=openSync(file,'r');
  try {
    const info=fstatSync(fd);
    if(!info.isFile()||info.size!==resource.size)throw new LibraryError('corrupt');
    const bytes=readVerifiedBytes(fd,resource.size,resource.sha256);
    return `data:${resource.mime};base64,${bytes.toString('base64')}`;
  } finally {closeSync(fd);}
}
function sorted(value: unknown, semantic = false): unknown {
  if (Array.isArray(value)) return value.map(v => sorted(v, semantic));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .filter(([key]) => !semantic || !['source_map','pdfPoint','id','section_id'].includes(key)).map(([k,v]) => [k,sorted(v,semantic)]));
  return value;
}
const canonical = (value: unknown) => JSON.stringify(sorted(value));
export function validateContent(value: unknown, fingerprint: string): asserts value is Content {
  try {
    const c = value as Content;
    if (![1,2].includes(c.version) || (c.layout !== undefined && (c.layout !== 'original-pdf' || c.version !== 2 || !c.pageCount)) || c.document.type !== 'document' || !Array.isArray(c.document.children)
      || !/^[0-9a-f]{64}$/.test(fingerprint) || !Array.isArray(c.resources) || !Array.isArray(c.outline)
      || !(c.pageCount === null || Number.isSafeInteger(c.pageCount) && c.pageCount > 0)) throw Error();
    if (!Array.isArray(c.pageSizes) || c.pageSizes.length !== (c.pageCount ?? 0) || c.pageSizes.some(size => !Array.isArray(size) || size.length !== 2 || size.some(n => !Number.isFinite(n) || n <= 0))) throw Error();
    if(c.pageOrigins!==undefined && (!c.pageCount || c.layout==='original-pdf'
      || !Array.isArray(c.pageOrigins) || c.pageOrigins.length!==c.pageCount
      || c.pageOrigins.some((origin,i)=>!Array.isArray(origin) || origin.length!==2
        || origin.some((n,axis)=>!Number.isFinite(n) || !Number.isFinite(n+c.pageSizes[i][axis])))))throw Error();
    const id = 'sha256:' + digest(JSON.stringify(sorted({book_fingerprint:fingerprint,content:c.document},true)));
    const units: ContentUnit[] = [];
    const imageRefs = new Set<string>();
    let section = 0;
    for (const [index,node] of c.document.children.entries()) {
      if (!['title','heading','paragraph','list','table','image'].includes(node.type)) throw Error();
      if ('pdfPoint' in node && (c.layout !== 'original-pdf' || !Array.isArray(node.pdfPoint) || node.pdfPoint.length !== 2 || node.pdfPoint.some(v=>!Number.isFinite(v)))) throw Error();
      if (c.layout==='original-pdf' && node.type!=='paragraph') throw Error();
      if (node.type === 'heading') {
        if (!Number.isInteger(node.level) || node.level! < 1 || node.level! > 9) throw Error();
        if (node.level === 1) section++;
      }
      if (node.source_map) {
        const {page,bbox} = node.source_map;
        if (!c.pageCount || !Number.isInteger(page) || page < 1 || page > c.pageCount) throw Error();
        const [x,top]=c.pageOrigins?.[page-1]??[0,0], [width,height]=c.pageSizes[page-1];
        if (!Array.isArray(bbox) || bbox.length!==4 || bbox.some(n=>!Number.isFinite(n))
          || bbox[0]<x || bbox[1]<top || bbox[0]>bbox[2] || bbox[1]>bbox[3]
          || bbox[2]>x+width || bbox[3]>top+height) throw Error();
      } else if (c.pageCount !== null) throw Error();
      const add = (kind: string, fields: Partial<ContentUnit>) => units.push({id:`${id}:u${String(units.length).padStart(8,'0')}`,
        section_id:`${id}:s${String(section).padStart(6,'0')}`,kind,node_index:index,...fields,...node.source_map ? {source_map:node.source_map} : {}});
      if (node.type === 'list') {
        if (!Array.isArray(node.items) || node.items.some(t => typeof t !== 'string') || typeof node.ordered !== 'boolean') throw Error();
        node.items.forEach((text,item_index) => add('list_item',{text,item_index,ordered:node.ordered}));
      } else if (node.type === 'table') {
        if (!Array.isArray(node.rows) || node.rows.some(row => !Array.isArray(row) || row.some(cell => {
          if (typeof cell === 'string') return false;
          if (c.version !== 2 || !Array.isArray(cell) || !cell.length) return true;
          return cell.some(part => {
            if (typeof part === 'string') return false;
            if (!part || typeof part.ref !== 'string' || !part.ref || Object.keys(part).length !== 1) return true;
            imageRefs.add(part.ref);
            return false;
          });
        }))) throw Error();
        add('table',{rows:node.rows});
      } else if (node.type === 'image') {
        if (typeof node.ref !== 'string' || !node.ref) throw Error();
        imageRefs.add(node.ref);
        add('image',{ref:node.ref});
      } else {
        if (typeof node.text !== 'string') throw Error();
        add(node.type,{text:node.text});
      }
    }
    const identity = {type:'stable_content',book_fingerprint:fingerprint,content_id:id,units};
    if (!isDeepStrictEqual(c.identity,identity) && canonical(c.identity) !== canonical(identity)) throw Error();
    if (c.resources.length !== imageRefs.size || new Set(c.resources.map(r => r.ref)).size !== imageRefs.size) throw Error();
    for (const r of c.resources) if (!imageRefs.has(r.ref) || typeof r.path !== 'string' || !/^[0-9a-f]{64}$/.test(r.sha256)
      || !(['image/png','image/jpeg','image/gif','image/bmp','image/tiff'].includes(r.mime) || c.version===2 && r.mime==='image/svg+xml') || !Number.isSafeInteger(r.size) || r.size <= 0) throw Error();
    if(c.layout==='original-pdf'){
      const pages=new Set(units.map(unit=>unit.source_map?.page));
      if(pages.size!==c.pageCount || units.some(unit=>!unit.text))throw Error();
    }
    const byId=new Map(units.map(unit=>[unit.id,unit]));
    for (const item of c.outline) {
      const target=byId.get(item.unitId);
      if(!target || typeof item.title!=='string' || !Number.isSafeInteger(item.level) || item.level<1)throw Error();
      if(item.offset!==undefined && (c.version!==2 || !Number.isSafeInteger(item.offset) || item.offset<0 || item.offset>Array.from(target.text??'').length))throw Error();
    }
  } catch { throw new LibraryError('invalid-content'); }
}
