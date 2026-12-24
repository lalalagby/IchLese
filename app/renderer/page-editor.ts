import {Node,getSchema,type JSONContent} from '@tiptap/core';
import {EditorState,Plugin,TextSelection,NodeSelection,type Transaction} from '@tiptap/pm/state';
import type {Node as PMNode} from '@tiptap/pm/model';
import {history,undo,redo,undoDepth,redoDepth,closeHistory,isHistoryTransaction} from '@tiptap/pm/history';
import {validatePageDocument,validatePageTitle,type Block,type MapNode,type TextField,type PageDocument} from '../shared/pages.js';
const node=(name:string,content?:string,group?:string,keys:string[]=[])=>Node.create({name,content,group,isolating:true,defining:true,whitespace:'pre',marks:'',addAttributes:()=>Object.fromEntries(keys.map(k=>[k,{default:null}]))});
const schema=getSchema([Node.create({name:'doc',topNode:true,content:'block*',addAttributes:()=>({title:{default:''}})}),Node.create({name:'text',group:'inline'}),
 ...['paragraph','quote'].map(n=>node(n,'text*','block fold',['id'])),node('heading','text*','block fold',['id','level']),node('divider',undefined,'block fold',['id']),
 node('list','item+','block fold',['id','style']),node('item','text*',undefined,['id','checked']),node('table','headers row+','block fold',['id']),node('headers','column+'),node('column','text*',undefined,['id']),node('row','cell+',undefined,['id']),node('cell','text*',undefined,['id']),
 node('image',undefined,'block fold',['id','resourceId','alt']),node('toggle','label fold*','block',['id','expanded']),node('label','text*'),node('mindmap','branch','block',['id']),node('branch','label branch*',undefined,['id','expanded'])]);
const text=(s:string):JSONContent[]=>s?[{type:'text',text:s}]:[];
const field=(type:string,f:TextField):JSONContent=>({type,attrs:{id:f.id},content:text(f.text)});
const branch=(n:MapNode):JSONContent=>({type:'branch',attrs:{id:n.id,expanded:n.expanded},content:[{type:'label',content:text(n.text)},...n.children.map(branch)]});
function encode(b:Block):JSONContent{
 const attrs:Record<string,unknown>={id:b.id};let content:JSONContent[]|undefined;
 switch(b.type){
 case 'paragraph':case 'quote':case 'heading':content=text(b.text);if(b.type==='heading')attrs.level=b.level;break;
 case 'divider':break;
 case 'list':attrs.style=b.style;content=b.items.map(i=>({...field('item',i),attrs:{id:i.id,checked:b.style==='task'?i.checked:null}}));break;
 case 'table':content=[{type:'headers',content:b.columns.map(c=>field('column',c))},...b.rows.map(r=>({type:'row',attrs:{id:r.id},content:r.cells.map(c=>field('cell',c))}))];break;
 case 'image':attrs.resourceId=b.resourceId;attrs.alt=b.alt;break;
 case 'toggle':attrs.expanded=b.expanded;content=[{type:'label',content:text(b.title)},...b.children.map(encode)];break;
 case 'mindmap':content=[branch(b.root)];break;
 }return {type:b.type,attrs,...content?{content}:{}};
}
const children=(n:PMNode)=>{const result:PMNode[]=[];n.forEach(c=>result.push(c));return result;};
const decodeField=(n:PMNode)=>({id:n.attrs.id,text:n.textContent});
const decodeBranch=(n:PMNode):MapNode=>({id:n.attrs.id,text:n.firstChild!.textContent,expanded:n.attrs.expanded,children:children(n).slice(1).map(decodeBranch)});
function decode(n:PMNode):Record<string,unknown>{
 const b:Record<string,unknown>={id:n.attrs.id,type:n.type.name},c=children(n);
 switch(n.type.name){
 case 'paragraph':case 'quote':case 'heading':b.text=n.textContent;if(n.type.name==='heading')b.level=n.attrs.level;break;
 case 'divider':break;
 case 'list':b.style=n.attrs.style;b.items=c.map(i=>({...decodeField(i),...n.attrs.style==='task'?{checked:i.attrs.checked}:{}}));break;
 case 'table':b.columns=children(c[0]).map(decodeField);b.rows=c.slice(1).map(r=>({id:r.attrs.id,cells:children(r).map(decodeField)}));break;
 case 'image':b.resourceId=n.attrs.resourceId;b.alt=n.attrs.alt;break;
 case 'toggle':b.title=c[0].textContent;b.expanded=n.attrs.expanded;b.children=c.slice(1).map(decode);break;
 case 'mindmap':b.root=decodeBranch(c[0]);break;
 default:throw Error('invalid-page-document');
 }return b;
}
function documentOf(node:PMNode):PageDocument{node.check();const value:unknown={format:1,blocks:children(node).map(decode)};validatePageDocument(value);return value;}
type EventBill={credits:number;docMax:number;ids:Set<string>;dirty:boolean};
function ensure(v:unknown):asserts v{if(!v)throw Error('unsupported-editor-transaction');}
/** A3 calibrated metadata only. ProseMirror owns the sole undo content/history. */
class HistoryBill {
 done:EventBill[]=[];undone:EventBill[]=[];memo=new WeakMap<PMNode,number>();
 clone(){const m=new HistoryBill();m.done=this.done.map(e=>({...e}));m.undone=this.undone.map(e=>({...e}));m.memo=this.memo;return m;}
 docCost(n:PMNode):number{const old=this.memo.get(n);if(old!==undefined)return old;let cost=n.isText?64+2*n.text!.length:320+2*JSON.stringify(n.attrs).length+8*n.childCount;n.forEach(c=>cost+=this.docCost(c));this.memo.set(n,cost);return cost;}
 price(tr:Transaction):EventBill{let credits=256,docMax=this.docCost(tr.before);const ids=new Set<string>();const refs=(v:unknown)=>{if(!v||typeof v!=='object')return;for(const [key,child]of Object.entries(v)){if(key==='resourceId'&&typeof child==='string')ids.add(child);else refs(child);}};
  tr.steps.forEach((step,i)=>{const forward=step.toJSON(),inverse=step.invert(tr.docs[i]).toJSON();ensure(['replace','replaceAround','attr','docAttr'].includes(forward.stepType));let ranges=0;step.getMap().forEach(()=>ranges+=3);credits+=2*Math.max(JSON.stringify(forward).length,JSON.stringify(inverse).length)+512+8*ranges;refs(forward);refs(inverse);docMax=Math.max(docMax,this.docCost(tr.docs[i]));});
  return {credits,docMax:Math.max(docMax,this.docCost(tr.doc)),ids,dirty:true};
 }
 metrics(state:EditorState){const current=this.docCost(state.doc),events=[...this.done,...this.undone],history=events.reduce((n,e)=>n+e.credits,0),envelope=Math.max(current,...events.map(e=>e.docMax));return {current,history,restoreReserve:envelope-current,total:envelope+history};}
 refreshTop(state:EditorState){if(!this.done.at(-1)?.dirty)return;let captured:Transaction|undefined;ensure(undo(state,tr=>{captured=tr;}));ensure(captured);const event=this.price(captured);event.dirty=false;this.done[this.done.length-1]=event;}
 proposal(state:EditorState,tr:Transaction):{state:EditorState;book:HistoryBill;filtered?:boolean}{
  ensure(this.done.length===undoDepth(state)&&this.undone.length===redoDepth(state));
  if(tr.steps.length&&(tr.getMeta('addToHistory')===false||tr.getMeta('appendedTransaction')||tr.getMeta('rebased')))throw Error('unsupported-editor-transaction');
  const applied=state.applyTransaction(tr);if(!applied.transactions.length)return {state,book:this,filtered:true};ensure(applied.transactions.length===1);
  const next=applied.state,m=this.clone(),beforeU=undoDepth(state),beforeR=redoDepth(state),afterU=undoDepth(next),afterR=redoDepth(next);
  if(!tr.steps.length)return {state:next,book:m};
  if(isHistoryTransaction(tr)){const event=m.price(tr);event.dirty=false;if(afterU===beforeU-1&&afterR===beforeR+1){ensure(m.done.pop());m.undone.push(event);}else if(afterU===beforeU+1&&afterR===beforeR-1){ensure(m.undone.pop());m.done.push(event);}else throw Error('unsupported-editor-transaction');}
  else{ensure(afterR===0);m.undone=[];const event=m.price(tr);if(afterU===beforeU){ensure(m.done.length);const previous=m.done.at(-1)!;m.done[m.done.length-1]={credits:previous.credits+event.credits-256,docMax:Math.max(previous.docMax,event.docMax),ids:new Set([...previous.ids,...event.ids]),dirty:true};}
   else{ensure(afterU>0&&afterU<=beforeU+1);m.refreshTop(state);m.done.push(event);const dropped=m.done.length-afterU;ensure(dropped>=0&&dropped<=beforeU);m.done.splice(0,dropped);}}
  ensure(m.done.length===afterU&&m.undone.length===afterR);return {state:next,book:m};
 }
}
export class PageEditorModel {
 state:EditorState;private book=new HistoryBill();
 constructor(title:string,document:PageDocument,private peers:()=>PageEditorModel[]=()=>[]){validatePageTitle(title);validatePageDocument(document);this.state=EditorState.create({schema,doc:schema.nodeFromJSON({type:'doc',attrs:{title},content:document.blocks.map(encode)}),plugins:[history({depth:100}),new Plugin({filterTransaction(tr){try{validatePageTitle(tr.doc.attrs.title);documentOf(tr.doc);return true;}catch{return false;}}})]});if(this.metrics.total>64*1048576||this.metrics.total+this.peers().reduce((n,p)=>n+p.metrics.total,0)>128*1048576)throw Error('page-history-budget');}
 get title():string{return this.state.doc.attrs.title;}
 get document(){return documentOf(this.state.doc);}
 selectField(id:string,start:number,end:number,direction:string|null='forward'){
  let field:{pos:number;length:number;nodeSelection?:boolean}|undefined;this.state.doc.descendants((node,pos)=>{if(field)return false;if(node.attrs.id===id){if(node.isTextblock)field={pos:pos+1,length:node.content.size};else if(node.firstChild?.type.name==='label')field={pos:pos+2,length:node.firstChild.content.size};else if(node.type.name==='image')field={pos,length:0,nodeSelection:true};}return !field;});
  if(!field)return;const a=field.pos+Math.min(field.length,start),b=field.pos+Math.min(field.length,end),selection=field.nodeSelection?NodeSelection.create(this.state.doc,field.pos):TextSelection.create(this.state.doc,direction==='backward'?b:a,direction==='backward'?a:b);if(!selection.eq(this.state.selection))this.dispatch(this.state.tr.setSelection(selection).setMeta('addToHistory',false));
 }
 // An image attribute has no text position; its node bookmark must not focus its parent.
 get fieldSelection(){if(this.state.selection instanceof NodeSelection)return;const {$anchor,$head,anchor,head}=this.state.selection;if($anchor.parent!==$head.parent)return;const id=$anchor.parent.attrs.id??($anchor.parent.type.name==='label'&&$anchor.depth>0?$anchor.node(-1).attrs.id:undefined);if(typeof id!=='string')return;return {id,start:Math.min($anchor.parentOffset,$head.parentOffset),end:Math.max($anchor.parentOffset,$head.parentOffset),direction:anchor>head?'backward' as const:'forward' as const};}
 get canUndo(){return undoDepth(this.state)>0;}
 get canRedo(){return redoDepth(this.state)>0;}
 get metrics(){return this.book.metrics(this.state);}
 get resourceIds(){const ids=new Set<string>();this.state.doc.descendants(n=>{if(n.type.name==='image')ids.add(n.attrs.resourceId);});for(const event of [...this.book.done,...this.book.undone])event.ids.forEach(id=>ids.add(id));return ids;}
 private dispatch(tr:Transaction){
  const candidate=this.book.proposal(this.state,tr);if(candidate.filtered)throw Error('invalid-page-document');
  const used=()=>candidate.book.metrics(candidate.state).total,global=()=>used()+this.peers().filter(p=>p!==this).reduce((n,p)=>n+p.metrics.total,0);
  if(used()>64*1048576||global()>128*1048576){candidate.book.refreshTop(candidate.state);for(const peer of this.peers()){if(global()<=128*1048576)break;if(peer!==this){const next=peer.book.clone();next.refreshTop(peer.state);peer.book=next;}}}
  if(used()>64*1048576||global()>128*1048576)throw Error('page-history-budget');this.state=candidate.state;this.book=candidate.book;
 }
 change(title:string,document:PageDocument,structural=false){
  validatePageTitle(title);validatePageDocument(document);const next=schema.nodeFromJSON({type:'doc',attrs:{title},content:document.blocks.map(encode)});let tr=this.state.tr;if(structural)tr=closeHistory(tr);
  if(title!==this.title)tr=tr.setDocAttribute('title',title);
  const start=this.state.doc.content.findDiffStart(next.content);
  if(start!==null){const end=this.state.doc.content.findDiffEnd(next.content)!;let a=end.a,b=end.b;const overlap=start-Math.min(a,b);if(overlap>0){a+=overlap;b+=overlap;}tr=tr.replace(start,a,next.slice(start,b));}
  if(!tr.steps.length)return false;this.dispatch(tr);if(structural)this.dispatch(closeHistory(this.state.tr));return true;
 }
 boundary(){this.dispatch(closeHistory(this.state.tr));}
 undo(){return undo(this.state,tr=>this.dispatch(tr));}
 redo(){return redo(this.state,tr=>this.dispatch(tr));}
}
