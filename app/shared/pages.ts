import type {Ready,Result} from './bridge.js';
import type {PageCursor,PageData} from './notes.js';
export type TextField={id:string;text:string};
export type MapNode=TextField&{expanded:boolean;children:MapNode[]};
export type Block=
 | {id:string;type:'paragraph'|'quote';text:string}
 | {id:string;type:'heading';level:1|2|3;text:string}
 | {id:string;type:'divider'}
 | {id:string;type:'list';style:'bullet'|'ordered'|'task';items:(TextField&{checked?:boolean})[]}
 | {id:string;type:'table';columns:TextField[];rows:{id:string;cells:TextField[]}[]}
 | {id:string;type:'image';resourceId:string;alt:string}
 | {id:string;type:'toggle';title:string;expanded:boolean;children:Block[]}
 | {id:string;type:'mindmap';root:MapNode};
export type PageDocument={format:1;blocks:Block[]};
export type PageSummary={pageId:string;title:string;createdAt:string;updatedAt:string};
export type PageState={workspace:Ready;page:PageSummary;document:PageDocument;documentRevision:number;lastSaveId:string|null;sourceCount:number};
export type PageSource={kind:'free'}|{kind:'from-note';noteId:string};
export type PageTarget={title:string;document:PageDocument;imageTokens:string[]};
export type PageWrite={kind:'saved'|'unchanged'|'confirmed';state:PageState};
export type PageCreation={kind:'created'|'existing';state:PageState};
export type PageInspection={kind:'creation';workspace:Ready;pageId:string;creation:{kind:'free'|'from-note';noteId:string|null}|null;matches:boolean|null}|{kind:'link';workspace:Ready;noteId:string;pageId:string;noteExists:boolean;pageExists:boolean;linked:boolean};
export type PageListQuery={titleQuery:string;excludeLinkedNoteId:string|null};
export type PageLinkQuery={kind:'note';noteId:string}|{kind:'page';pageId:string};
export type PageLink={pageId:string;title:string}|{noteId:string;bookId:string;bookTitle:string;chapterTitle:string|null;quote:string;range:import('./notes.js').NoteRange};
export type PageLinkWrite={kind:'changed'|'unchanged';workspace:Ready;linked:boolean;noteExists:boolean;notePageCount:number;pageSourceCount:number};
export type StagedPageImage={token:string;resourceId:string;preview:string;mediaType:'image/png'|'image/jpeg';byteLength:number;width:number;height:number};
export type PagesBridge={
 listPages(session:string,query:PageListQuery,cursor:PageCursor|null):Promise<Result<PageData<PageSummary>&{workspace:Ready}>>;
 getPage(session:string,pageId:string):Promise<Result<PageState>>;
 createPage(session:string,revision:number,pageId:string,source:PageSource):Promise<Result<PageCreation>>;
 savePage(session:string,revision:number,pageId:string,expectedDocumentRevision:number,saveId:string,target:PageTarget):Promise<Result<PageWrite>>;
 inspectPageWrite(session:string,query:{kind:'creation';pageId:string;source:PageSource}|{kind:'link';noteId:string;pageId:string}):Promise<Result<PageInspection>>;
 setPageLink(session:string,revision:number,noteId:string,pageId:string,linked:boolean):Promise<Result<PageLinkWrite>>;
 listPageLinks(session:string,query:PageLinkQuery,cursor:PageCursor|null):Promise<Result<PageData<PageLink>&{workspace:Ready}>>;
 stagePageImage(session:string,pageId:string):Promise<Result<StagedPageImage|null>>;
 readPageImage(session:string,pageId:string,resourceId:string):Promise<Result<string>>;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function validPageId(value:unknown):value is string{return typeof value==='string'&&uuid.test(value);}
export function pageFields(value:unknown,keys:string[]):value is Record<string,any>{return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));}
export function validatePageTitle(value:unknown):asserts value is string{if(typeof value!=='string'||value.length>1024||new TextEncoder().encode(value).length>1024||/[\r\n\u2028\u2029]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value))throw Error('invalid-page-title');}
/** Count compact JSON without creating a whole-document serialization before admission. */
export function compactBytes(value:unknown,limit:number):number{
 let used=0;const active=new Set<object>();const add=(n:number)=>{used+=n;if(used>limit)throw Error('page-budget');};
 const string=(v:string)=>{if(v.length>limit)throw Error('page-budget');add(new TextEncoder().encode(JSON.stringify(v)).length);};
 const walk=(v:unknown,depth:number)=>{if(depth>256)throw Error('invalid-page');if(v===null){add(4);return;}if(typeof v==='string'){string(v);return;}if(typeof v==='boolean'){add(v?4:5);return;}if(typeof v==='number'&&Number.isFinite(v)){add(String(v).length);return;}if(!v||typeof v!=='object'||active.has(v))throw Error('invalid-page');active.add(v);add(2);if(Array.isArray(v)){v.forEach((x,i)=>{if(i)add(1);walk(x,depth+1);});}else{Object.entries(v).forEach(([k,x],i)=>{if(i)add(1);string(k);add(1);walk(x,depth+1);});}active.delete(v);};walk(value,0);return used;
}
export function validatePageDocument(value:unknown,resources?:Set<string>):asserts value is PageDocument{
 const ids=new Set<string>();let nodes=0;
 const fail=():never=>{throw Error('invalid-page-document');};
 const shape=(v:unknown,k:string[]):Record<string,any>=>{if(!pageFields(v,k))fail();return v as Record<string,any>;};
 const identity=(v:any,depth:number)=>{if(depth>64||++nodes>5000||!validPageId(v.id)||ids.has(v.id))fail();ids.add(v.id);};
 const text=(v:unknown)=>{if(typeof v!=='string'||v.length>262144||new TextEncoder().encode(v).length>262144||/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v))fail();};
 const array=(v:unknown,min=0):any[]=>{if(!Array.isArray(v)||v.length<min||v.length>5000)fail();return v as any[];};
 const bool=(v:unknown)=>{if(typeof v!=='boolean')fail();};
 const field=(v:unknown,d:number)=>{const f=shape(v,['id','text']);identity(f,d);text(f.text);};
 const tree=(v:unknown,d:number)=>{const n=shape(v,['id','text','expanded','children']);identity(n,d);text(n.text);bool(n.expanded);array(n.children).forEach(c=>tree(c,d+1));};
 const block=(v:unknown,d:number,nested=false)=>{
  if(!v||typeof v!=='object')fail();const b=v as any;
  const extras:Record<string,string[]>={paragraph:['text'],quote:['text'],heading:['level','text'],divider:[],list:['style','items'],table:['columns','rows'],image:['resourceId','alt'],toggle:['title','expanded','children'],mindmap:['root']};
  if(!Object.hasOwn(extras,b.type)||nested&&['toggle','mindmap'].includes(b.type))fail();shape(b,['id','type',...extras[b.type]]);identity(b,d);
  if(['paragraph','quote','heading'].includes(b.type))text(b.text);if(b.type==='heading'&&![1,2,3].includes(b.level))fail();
  if(b.type==='list'){if(!['bullet','ordered','task'].includes(b.style))fail();array(b.items,1).forEach(i=>{shape(i,b.style==='task'?['id','text','checked']:['id','text']);identity(i,d+1);text(i.text);if(b.style==='task')bool(i.checked);});}
  if(b.type==='table'){const columns=array(b.columns,1),rows=array(b.rows,1);if(columns.length>50||rows.length>100)fail();columns.forEach(c=>field(c,d+1));rows.forEach(r=>{shape(r,['id','cells']);identity(r,d+1);const cells=array(r.cells,1);if(cells.length!==columns.length)fail();cells.forEach(c=>field(c,d+2));});}
  if(b.type==='image'){if(!validPageId(b.resourceId)||resources&&!resources.has(b.resourceId))fail();text(b.alt);}
  if(b.type==='toggle'){text(b.title);bool(b.expanded);array(b.children).forEach(c=>block(c,d+1,true));}
  if(b.type==='mindmap')tree(b.root,d+1);
 };
 const doc=shape(value,['format','blocks']);if(doc.format!==1)fail();array(doc.blocks).forEach(b=>block(b,1));compactBytes(value,2097152);
}
export function pageResourceIds(document:PageDocument):string[]{const ids=new Set<string>();const visit=(b:Block)=>{if(b.type==='image')ids.add(b.resourceId);if(b.type==='toggle')b.children.forEach(visit);};document.blocks.forEach(visit);return [...ids];}
export function samePageTarget(a:unknown,b:unknown):boolean{
 const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 return JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
}
