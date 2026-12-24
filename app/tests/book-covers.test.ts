import {expect,test} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,renameSync,symlinkSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {bookCoverPath,prepareBookCover,readBookCover,validateBookCover,type BookCover} from '../main/library/book-covers.js';
import {digest} from '../main/library/content.js';

const python=process.platform==='win32'?path.resolve('../il_env/Scripts/python.exe'):'/workspace/il_env/bin/python';
function fixture() {
 mkdirSync('artifacts',{recursive:true});
 const root=mkdtempSync(path.resolve('artifacts/cover-'));
 mkdirSync(path.join(root,'resources'));
 return root;
}
function writeImage(file:string,width:number,height:number) {
 execFileSync(python,['-c', 'from PIL import Image; import sys; Image.new("RGB",(int(sys.argv[2]),int(sys.argv[3])),"navy").save(sys.argv[1])',
  file,String(width),String(height)]);
}

test('publishes and reuses unchanged originals; thumbnails preserve aspect and survive source relocation',async()=>{
 const root=fixture();
 for(const [name,mediaType] of [['原图.png','image/png'],['photo.jpg','image/jpeg']] as const) {
  const source=path.join(root,name);
  writeImage(source,2048,512);
  const bytes=readFileSync(source);
  const cover=await prepareBookCover(root,source);
  expect(cover).toEqual({mediaType,bytes:bytes.length,sha256:digest(bytes)});
  const staged=readdirSync(path.join(root,'.pending'));
  expect(await prepareBookCover(root,source)).toEqual(cover);
  expect(readdirSync(path.join(root,'.pending'))).toEqual(staged);
  expect(bookCoverPath(cover)).toBe('covers/'+digest(bytes)+(mediaType==='image/png'?'.png':'.jpg'));
  renameSync(source,source+'.moved');
  expect(readFileSync(path.join(root,'resources',bookCoverPath(cover)))).toEqual(bytes);
  const thumbnail=await readBookCover(root,cover);
  expect(thumbnail.startsWith('data:image/png;base64,')).toBe(true);
  const png=Buffer.from(thumbnail.slice('data:image/png;base64,'.length),'base64');
  expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([320,80]);
  expect(png.length).toBeLessThanOrEqual(512*1024);
 }
 expect(readdirSync(path.join(root,'resources/covers'))).toHaveLength(2);
},30000);

test('restore rejects invalid data even when manifest, digest and size agree',async()=>{
 const root=fixture(),bytes=Buffer.from('not a static image'),source=path.join(root,'bad.png');
 writeFileSync(source,bytes);
 const pending=path.join(root,'.pending');
 mkdirSync(pending);
 const historical=path.join(pending,'cover-old');
 writeFileSync(historical,'historical pending item');
 for(let attempt=0;attempt<2;attempt++)await expect(prepareBookCover(root,source)).rejects.toThrow('invalid-page-image');
 expect(readdirSync(pending)).toEqual(['cover-old']);
 expect(readFileSync(historical,'utf8')).toBe('historical pending item');
 expect(readFileSync(source)).toEqual(bytes);
 const cover:BookCover={mediaType:'image/png',bytes:bytes.length,sha256:digest(bytes)};
 mkdirSync(path.join(root,'resources/covers'));
 writeFileSync(path.join(root,'resources',bookCoverPath(cover)),bytes);
 expect(()=>validateBookCover(root,cover)).toThrow('corrupt');
 await expect(readBookCover(root,cover)).rejects.toThrow('corrupt');
 expect(()=>bookCoverPath({...cover,sha256:'../bad'})).toThrow('corrupt');
 const jpeg=path.join(root,'wrong.jpg');writeImage(jpeg,48,24);
 const jpegBytes=readFileSync(jpeg),mismatch={...cover,bytes:jpegBytes.length,sha256:digest(jpegBytes)};
 writeFileSync(path.join(root,'resources',bookCoverPath(mismatch)),jpegBytes);
 expect(()=>validateBookCover(root,mismatch)).toThrow('corrupt');
},30000);

test('rejects animated and over-pixel-limit images and keeps conflicting destination bytes',async()=>{
 const root=fixture();
 if(process.platform==='win32')await expect(prepareBookCover(root,'//unopened.invalid/share/not-read.png')).rejects.toThrow('non-local');
 const animated=path.join(root,'animated.png'),large=path.join(root,'large.png');
 execFileSync(python,['-c','from PIL import Image; import sys; a=Image.new("RGB",(2,2)); a.save(sys.argv[1],save_all=True,append_images=[Image.new("RGB",(2,2),"red")]); Image.new("1",(4001,10000)).save(sys.argv[2])',animated,large]);
 for(const file of [animated,large])await expect(prepareBookCover(root,file)).rejects.toThrow('invalid-page-image');
 const source=path.join(root,'valid.png');writeImage(source,48,24);
 const actual=readFileSync(source),cover:BookCover={sha256:digest(actual),bytes:actual.length,mediaType:'image/png'};
 mkdirSync(path.join(root,'resources/covers'));
 const target=path.join(root,'resources',bookCoverPath(cover));
 const different=Buffer.alloc(actual.length,1);
 writeFileSync(target,different);
 await expect(prepareBookCover(root,source)).rejects.toThrow('corrupt');
 expect(readFileSync(target)).toEqual(different);
 expect(()=>validateBookCover(root,cover)).toThrow('corrupt');
},30000);

test('never follows a replacement covers directory outside the library',async()=>{
 const root=fixture(),outside=mkdtempSync(path.resolve('artifacts/cover-external-'));
 symlinkSync(outside,path.join(root,'resources/covers'),process.platform==='win32'?'junction':'dir');
 const source=path.join(root,'valid.png');writeImage(source,24,16);
 await expect(prepareBookCover(root,source)).rejects.toThrow('unsafe-path');
 expect(readdirSync(outside)).toEqual([]);
},30000);
