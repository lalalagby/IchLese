import {test,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {PageEditorModel} from '../renderer/page-editor.js';
test('real editor schema keeps empty fields/identities and independent undo including title',()=>{
 const id=randomUUID(),a=new PageEditorModel('未命名页面',{format:1,blocks:[]}),b=new PageEditorModel('B',{format:1,blocks:[]});
 a.change('新标题',{format:1,blocks:[{id,type:'paragraph',text:''}]},true);a.change('新标题',{format:1,blocks:[{id,type:'paragraph',text:'甲😀乙'}]});
 expect(a.document.blocks).toEqual([{id,type:'paragraph',text:'甲😀乙'}]);expect(a.undo()).toBe(true);expect(a.document.blocks).toEqual([{id,type:'paragraph',text:''}]);expect(a.undo()).toBe(true);expect(a.title).toBe('未命名页面');expect(a.document.blocks).toEqual([]);expect(b.undo()).toBe(false);expect(a.redo()).toBe(true);
});
test('rejecting one field budget preserves actual history and document',()=>{
 const id=randomUUID(),model=new PageEditorModel('',{format:1,blocks:[{id,type:'paragraph',text:''}]});model.change('',{format:1,blocks:[{id,type:'paragraph',text:'accepted'}]});const before=model.document;
 expect(()=>model.change('',{format:1,blocks:[{id,type:'paragraph',text:'x'.repeat(262145)}]})).toThrow();expect(model.document).toEqual(before);expect(model.undo()).toBe(true);expect(model.document.blocks).toEqual([{id,type:'paragraph',text:''}]);
});

test('normal history trimming refunds retained event fees rather than charging the whole session forever',()=>{
 const model=new PageEditorModel('',{format:1,blocks:[]});let previous=0,creditsRefunded=false;for(let i=0;i<150;i++){model.change('x'.repeat(800)+i,{format:1,blocks:[]},true);if(model.metrics.history<previous)creditsRefunded=true;previous=model.metrics.history;}
 expect(creditsRefunded).toBe(true);expect(model.metrics.total).toBeLessThan(64*1048576);let undone=0;while(model.undo())undone++;expect(undone).toBeGreaterThan(0);expect(undone).toBeLessThan(150);
});


test('image attribute undo does not expose an old paragraph or enclosing toggle text selection',()=>{
 const paragraph=randomUUID(),image=randomUUID(),toggle=randomUUID(),resourceId=randomUUID();const document={format:1 as const,blocks:[{id:paragraph,type:'paragraph' as const,text:'正文保持不变'},{id:toggle,type:'toggle' as const,title:'折叠标题',expanded:true,children:[{id:image,type:'image' as const,resourceId,alt:''}]}]};const model=new PageEditorModel('',document);model.selectField(paragraph,1,3);model.boundary();model.selectField(image,0,0);const next=structuredClone(document);next.blocks[1].type==='toggle'&&(next.blocks[1].children[0].alt='图片说明');model.change('',next);
 expect(model.undo()).toBe(true);expect(model.fieldSelection).toBeUndefined();expect(model.document).toEqual(document);expect(model.redo()).toBe(true);expect(model.fieldSelection).toBeUndefined();expect(model.document).toEqual(next);
});
