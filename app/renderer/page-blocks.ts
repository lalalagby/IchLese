import type {Block,MapNode,TextField} from '../shared/pages.js';
export const newId=()=>crypto.randomUUID();
const field=():TextField=>({id:newId(),text:''});
export function makeBlock(type:Exclude<Block['type'],'image'>,variant?:string|number):Block{
 const id=newId();switch(type){
 case 'paragraph':case 'quote':return {id,type,text:''};case 'heading':return {id,type,level:variant===2?2:variant===3?3:1,text:''};case 'divider':return {id,type};
 case 'list':{const style=variant==='ordered'?'ordered':variant==='task'?'task':'bullet';return {id,type,style,items:[{...field(),...style==='task'?{checked:false}:{}}]};}
 case 'table':return {id,type,columns:[field(),field()],rows:[0,1].map(()=>({id:newId(),cells:[field(),field()]}))};
 case 'toggle':return {id,type,title:'',expanded:true,children:[]};case 'mindmap':return {id,type,root:{id:newId(),text:'',expanded:true,children:[]}};
 }
}
export function findBlock(blocks:Block[],id:string):Block|undefined{for(const b of blocks){if(b.id===id)return b;if(b.type==='toggle'){const found=findBlock(b.children,id);if(found)return found;}}}
export function editBlocks(blocks:Block[],id:string,change:(b:Block)=>Block|null):Block[]{return blocks.flatMap(b=>{if(b.id===id){const next=change(structuredClone(b));return next?[next]:[];}return [b.type==='toggle'?{...b,children:editBlocks(b.children,id,change)}:b];});}
export function moveBlock(blocks:Block[],id:string,delta:number):Block[]{const i=blocks.findIndex(b=>b.id===id);if(i>=0){const next=[...blocks],j=i+delta;if(j>=0&&j<next.length)[next[i],next[j]]=[next[j],next[i]];return next;}return blocks.map(b=>b.type==='toggle'?{...b,children:moveBlock(b.children,id,delta)}:b);}
export function mapNodes(root:MapNode,parent:string|null=null,path:string[]=[]):{node:MapNode;parent:string|null;path:string[]}[]{return [{node:root,parent,path:[...path,root.text||'未命名节点']},...root.children.flatMap(n=>mapNodes(n,root.id,[...path,root.text||'未命名节点']))];}
export function reparent(root:MapNode,id:string,parentId:string){const copy=structuredClone(root),flat=mapNodes(copy),source=flat.find(x=>x.node.id===id),target=flat.find(x=>x.node.id===parentId);if(!source?.parent||!target||source.parent===parentId||mapNodes(source.node).some(x=>x.node.id===parentId))throw Error('invalid-parent');const old=flat.find(x=>x.node.id===source.parent)!;old.node.children=old.node.children.filter(n=>n.id!==id);target.node.children.push(source.node);return copy;}
export function splitItem(block:Extract<Block,{type:'list'}>,id:string,start:number,end:number){const next=structuredClone(block),i=next.items.findIndex(x=>x.id===id);if(i<0)throw Error('missing-item');const item=next.items[i],text=item.text;item.text=text.slice(0,start);next.items.splice(i+1,0,{id:newId(),text:text.slice(end),...block.style==='task'?{checked:false}:{}});return next;}
