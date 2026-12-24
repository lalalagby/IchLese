import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {LibraryService} from '../main/library/service.js';
import type {Content, TableCell} from '../shared/content.js';
import type {Position} from '../shared/reader.js';

const imageQuota=vi.hoisted(()=>({value:64*1024*1024}));
vi.mock('../shared/content.js',async original=>({
  ...await original<typeof import('../shared/content.js')>(),
  get bookImageByteLimit(){return imageQuota.value;},
}));

describe.skipIf(process.platform !== 'win32')('expanded local import through the Windows library service', () => {
  let root:string, samples:string, service:LibraryService, session:string;

  beforeEach(async () => {
    root = mkdtempSync(path.join(os.tmpdir(),'ichlese-import-acceptance-'));
    samples = path.join(root,'originals');
    execFileSync(path.resolve('../il_env/Scripts/python.exe'),['tests/helpers/make_import_expansion_samples.py',samples]);
    const directory=path.join(root,'library');
    mkdirSync(directory);
    service=new LibraryService(path.join(root,'profile'));
    session=(await service.activate(directory,'create')).session;
  },60000);
  afterEach(() => service?.close());

  function picture(color:'red'|'blue'){
    return 'data:image/png;base64,'+readFileSync(path.join(samples,color+'.png')).toString('base64');
  }
  async function prepare(filename:string) {
    const result=await service.prepareImport(session,path.join(samples,filename));
    if(result.kind!=='preview')throw Error(filename+': expected preview, got '+JSON.stringify(result));
    return result;
  }
  function outlineNode(content:Content,index:number){
    const target=content.identity.units.find(unit=>unit.id===content.outline[index].unitId);
    if(!target)throw Error('outline target missing');
    return content.document.children[target.node_index];
  }
  function tableCells(content:Content,read:(ref:string)=>string){
    const rows=content.document.children.filter(node=>node.type==='table').map(node=>node.rows);
    const resolve=(cell:TableCell)=>typeof cell==='string'?cell:cell.map(part=>typeof part==='string'?part:read(part.ref));
    return rows.map(table=>table.map(row=>row.map(resolve)));
  }

  test('DOCX cells retain text/image order, reuse the same bytes in distinct cells and preserve plain cells',async()=>{
    const filename='cell-images.docx',preview=await prepare(filename);
    const expected=[[[['Left before',picture('red'),'left after'],[picture('red'),'Right middle',picture('blue')]]],[['Plain cell']]];
    expect(tableCells(preview.content,ref=>service.image(session,preview.token,ref,true))).toEqual(expected);
    expect(preview.content.outline.map(item=>item.title)).toEqual(['Table fixture']);
    const book=service.confirmImport(session,preview.token);
    expect(service.confirmImport(session,preview.token)).toEqual(book);
    expect(tableCells(preview.content,ref=>service.image(session,preview.token,ref,true))).toEqual(expected);
    expect(tableCells(service.getBook(session,book.book_id).content,ref=>service.image(session,book.book_id,ref,false))).toEqual(expected);
    const vector=await prepare('cell-vector.docx');
    expect(vector.warnings.join(' ')).toMatch(/表\s*1.*第\s*1\s*行.*第\s*2\s*列/);
    service.cancelImport(session,vector.token);
  },30000);

  test('single-image quota applies in preview and reading without preventing import',async()=>{
    const preview=await prepare('cell-images.docx'),image=preview.content.resources[0];
    const read=()=>service.image(session,preview.token,image.ref,true);
    try {
      imageQuota.value=image.size;
      const expected=read();
      imageQuota.value=image.size-1;
      expect(read).toThrow('book-image-size-limit');
      const book=service.confirmImport(session,preview.token);
      expect(()=>service.image(session,book.book_id,image.ref,false)).toThrow('book-image-size-limit');
      imageQuota.value=image.size;
      expect(service.image(session,book.book_id,image.ref,false)).toBe(expected);
    }finally{imageQuota.value=64*1024*1024;}
  },30000);

  test('cached book images verify the requested bytes and full book reads still verify every file',async()=>{
    const preview=await prepare('cell-images.docx'),book=service.confirmImport(session,preview.token);
    const [first,second]=preview.content.resources;
    const image=(ref:string)=>service.image(session,book.book_id,ref,false);
    const expected=image(first.ref);
    expect(()=>image('unknown')).toThrow();
    const file=path.join(root,'library','resources',second.path);
    const bytes=readFileSync(file);
    bytes[bytes.length-1]^=1;
    writeFileSync(file,bytes);
    expect(image(first.ref)).toBe(expected);
    expect(()=>image(second.ref)).toThrow('corrupt');
    expect(()=>service.getBook(session,book.book_id)).toThrow('corrupt');
  },30000);

  test('illustrated PDF carries two distinct original-page XYZ destinations, exact original bytes and a restorable second target',async()=>{
    const filename='illustrated.pdf',preview=await prepare(filename);
    expect(preview.content.layout).toBe('original-pdf');
    expect(preview.content.pageSizes).toEqual([[600,800],[600,800]]);
    expect(preview.content.outline.map(entry=>[entry.title,entry.level])).toEqual([['First section',1],['Second section',1]]);
    expect(outlineNode(preview.content,0)).toMatchObject({source_map:{page:1},pdfPoint:[72,710]});
    expect(outlineNode(preview.content,1)).toMatchObject({source_map:{page:1},pdfPoint:[72,360]});
    expect(preview.content.outline[0].unitId).not.toBe(preview.content.outline[1].unitId);
    expect(preview.warnings.join('')).toMatch(/原页|原版/);
    const book=service.confirmImport(session,preview.token);
    expect(Buffer.from(service.getOriginalPdf(session,book.book_id))).toEqual(readFileSync(path.join(samples,filename)));
    const secondDestination:Position={contentId:preview.content.identity.content_id,unitId:preview.content.outline[1].unitId,offset:0};
    service.saveReader(session,book.book_id,service.get(session).revision,{position:secondDestination});
    const noOutline=await prepare('illustrated-no-outline.pdf');
    expect(noOutline.content.outline).toEqual([]);
    expect(noOutline.content.identity.units.map(unit=>unit.source_map?.page)).toEqual([1,2]);
    service.cancelImport(session,noOutline.token);
  },30000);

  test.each([2,3])('EPUB %i uses spine order, distinct nested targets and chapter-local offline images',async version=>{
    const filename='edition-'+version+'.epub',preview=await prepare(filename);
    expect(preview.title).toBe('Inside edition '+version);
    const nodes=preview.content.document.children;
    expect(nodes.map(node=>node.type==='image'?service.image(session,preview.token,node.ref,true):'text' in node?node.text:node.type)).toEqual([
      'B lead','Shared heading','B before',picture('blue'),'B after',
      'A lead','Shared heading','A before',picture('red'),'A after',
    ]);
    expect(preview.content.outline.map(item=>[item.title,item.level])).toEqual([['Shared heading',1],['Shared heading',2]]);
    expect(outlineNode(preview.content,0)).toBe(nodes[1]);
    expect(outlineNode(preview.content,1)).toBe(nodes[6]);
    expect(service.confirmImport(session,preview.token).title).toBe(preview.title);
  },30000);

  test('two EPUB fragments within one paragraph keep independent Unicode code-point offsets',async()=>{
    const preview=await prepare('inline-fragments.epub');
    const [first,second]=preview.content.outline;
    expect(first.unitId).toBe(second.unitId);
    expect([first.offset,second.offset]).toEqual([2,6]);
    expect(outlineNode(preview.content,0)).toMatchObject({type:'paragraph',text:'😀 X / Y'});
    service.cancelImport(session,preview.token);
  },30000);

  test('EPUB without metadata uses its filename and discloses missing navigation; unsupported books remain absent',async()=>{
    const preview=await prepare('fallback.epub');
    expect(preview.title).toBe('fallback');
    expect(preview.content.outline).toEqual([]);
    expect(preview.warnings.join('')).toContain('目录');
    service.cancelImport(session,preview.token);
    const before=service.listBooks(session);
    for(const [name,reason] of [['rights.epub',/DRM|加密/],['fixed.epub',/固定版式/]] as const){
      const result=await service.prepareImport(session,path.join(samples,name));
      expect(result).toMatchObject({kind:'rejected',reason:expect.stringMatching(reason)});
    }
    expect(service.listBooks(session)).toEqual(before);
  },30000);

  test('after moving the originals, restart and restored backup preserve frozen content, target, original pages and all images',async()=>{
    const books=[];
    for(const filename of ['cell-images.docx','edition-2.epub','edition-3.epub','illustrated.pdf']){
      const preview=await prepare(filename);
      books.push(service.confirmImport(session,preview.token));
    }
    const pdfBook=books.find(book=>book.format==='pdf')!;
    const pdf=service.getBook(session,pdfBook.book_id).content;
    const secondDestination={contentId:pdf.identity.content_id,unitId:pdf.outline[1].unitId,offset:0};
    service.saveReader(session,pdfBook.book_id,service.get(session).revision,{position:secondDestination});
    const expectedPdf=readFileSync(path.join(samples,'illustrated.pdf'));
    const baseline=books.map(book=>{
      const content=service.getBook(session,book.book_id).content;
      return {book,content,images:content.resources.map(resource=>service.image(session,book.book_id,resource.ref,false))};
    });
    const verify=()=>{
      for(const {book,content,images} of baseline){
        expect(service.getBook(session,book.book_id)).toMatchObject({book,content});
        expect(content.resources.map(resource=>service.image(session,book.book_id,resource.ref,false))).toEqual(images);
      }
      expect(Buffer.from(service.getOriginalPdf(session,pdfBook.book_id))).toEqual(expectedPdf);
      expect(service.getReader(session,pdfBook.book_id).position).toEqual(secondDestination);
    };
    // Move only this test run's newly generated inputs.
    renameSync(samples,path.join(root,'originals-moved'));
    service.close();
    service=new LibraryService(path.join(root,'profile'));
    const restarted=await service.start();
    if(restarted.kind!=='ready')throw Error('unexpected restart state '+restarted.kind);
    session=restarted.session;
    verify();
    const file=path.join(root,'backup.zip'),directory=path.join(root,'restored');
    mkdirSync(directory);
    for(const kind of ['backup','restore'] as const){
      const choice=await service.chooseTransfer(kind,kind==='backup'?{file}:{file,directory});
      const id=randomUUID();
      await service.startTransfer(id,choice.selectionId,{session,revision:service.get(session).revision});
      const end=Date.now()+30000;
      let state=service.getTransfer(id);
      while(state.phase==='running'&&Date.now()<end){await delay(20);state=service.getTransfer(id);}
      expect(state).toMatchObject({phase:'succeeded',result:{kind}});
    }
    const restored=await service.activate(directory,'open');
    expect(restored.libraryId).not.toBe(restarted.libraryId);
    session=restored.session;
    verify();
  },120000);
});
