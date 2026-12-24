import { test, expect } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, symlinkSync, existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { LibraryStore } from '../main/library/store.js';
import { LibraryService } from '../main/library/service.js';
import { ActivePointer, inspectDirectory, resourcePath } from '../main/library/files.js';
mkdirSync('artifacts', { recursive: true });
const temp = () => mkdtempSync(path.resolve('artifacts/files-'));
test('pointer writes and replaces through the Windows redirected profile path', () => {
  const profile = mkdtempSync(path.join(process.env.APPDATA!, 'ichlese-pointer-test-'));
  const pointer = new ActivePointer(profile);
  const first = { libraryId: 'first', directory: temp() };
  const second = { libraryId: 'second', directory: temp() };
  // Every three-step choice sequence ends at its last acknowledged directory.
  for(const a of [first,second])for(const b of [first,second])for(const c of [first,second]){
    for(const selected of [a,b,c]){
      pointer.write(selected);
      expect(new ActivePointer(profile).read()).toEqual(selected);
      expect(JSON.parse(readFileSync(path.join(realpathSync.native(profile),'active-library.json'),'utf8'))).toEqual(selected);
    }
  }
});
test('pointer replacement is durable and rejects missing remembered roots', async () => {
  const profile = temp(), root = temp();
  const pointer = new ActivePointer(profile);
  expect(pointer.read()).toBeNull();
  pointer.write({ libraryId: 'sample', directory: root });
  expect(new ActivePointer(profile).read()).toEqual({ libraryId: 'sample', directory: root });
  await expect(inspectDirectory(path.join(root, 'missing'))).rejects.toThrow();
  expect(existsSync(path.join(root, 'missing'))).toBe(false);
});
test('unrelated files and junction targets are preserved and rejected', async () => {
  const root = temp();
  writeFileSync(path.join(root, 'keep.txt'), 'unchanged');
  await expect(inspectDirectory(root)).rejects.toThrow('unrelated-content');
  expect(readFileSync(path.join(root, 'keep.txt'), 'utf8')).toBe('unchanged');
  const holder = temp(), link = path.join(holder, 'redirect');
  symlinkSync(root, link, 'junction');
  await expect(inspectDirectory(link)).rejects.toThrow('unsafe-path');
}, 20000);
test.each(['../secret', 'a/../secret', 'C:/secret', 'x:stream', '/secret', 'a\\..\\b', 'CON', 'a./b', 'a//b'])('rejects unsafe resource %s', value => {
  expect(() => resourcePath(temp(), value)).toThrow();
});
test('known sync directories are refused', async () => {
  const root = temp();
  await expect(inspectDirectory(root, [root])).rejects.toThrow('synced');
});

test('valid managed resource resolves within library',()=>{
  const root=temp();mkdirSync(path.join(root,'resources'));
  writeFileSync(path.join(root,'resources','book.png'),'image');
  expect(resourcePath(root,'book.png')).toBe(path.join(root,'resources','book.png'));
});
test('actual Windows share lock preserves previous active pointer',async()=>{
  const profile=temp(),pointer=new ActivePointer(profile),service=new LibraryService(profile);
  const first=await service.activate(temp(),'create'),old=pointer.read(),file=path.join(profile,'active-library.json'),bytes=readFileSync(file);
  expect(first.startupLocationSaved).toBe(true);
  const next=temp();
  const script="$f=[IO.File]::Open($env:ICHLESE_LOCK_FILE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read); [Console]::WriteLine('locked'); [Console]::ReadLine() | Out-Null; $f.Dispose()";
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,env:{...process.env,ICHLESE_LOCK_FILE:path.join(profile,'active-library.json')}});
  try {
    await new Promise<void>((resolve,reject)=>{child.stdout.once('data',()=>resolve());child.once('error',reject);child.once('exit',()=>reject(new Error('lock process exited')));});
    const ready=await service.activate(next,'create');
    expect(ready.startupLocationSaved).toBe(false);
    expect(ready.libraryId).not.toBe(first.libraryId);
    expect(()=>service.get(first.session)).toThrow('stale-session');
    expect(pointer.read()).toEqual(old);
    expect(readFileSync(file)).toEqual(bytes);
  } finally {
    const exited=new Promise(resolve=>child.once('exit',resolve));child.stdin.end('\n');await exited;
    service.close();
  }
  try {
    const ready=await service.activate(next,'open');
    expect(ready.startupLocationSaved).toBe(true);
    expect(pointer.read()?.libraryId).toBe(ready.libraryId);
  } finally {service.close();}
},30000);

test('store rechecks junctions even after directory inspection',()=>{
  const root=temp();const original=LibraryStore.create(root);original.close();
  const holder=temp(),link=path.join(holder,'changed');symlinkSync(root,link,'junction');
  expect(()=>LibraryStore.open(link)).toThrow('unsafe-path');
});
