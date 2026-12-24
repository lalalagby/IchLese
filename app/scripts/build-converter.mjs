import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const run=new Date().toISOString().replace(/[:.]/g,'-');
const base=path.resolve('build','converter',run);
await mkdir(base,{recursive:true});
execFileSync(path.resolve('../il_env/Scripts/python.exe'),['-m','PyInstaller','--onedir','--name','ichlese-converter','--distpath',path.join(base,'dist'),'--workpath',path.join(base,'work'),'--specpath',base,path.resolve('converter/main.py')],{stdio:'inherit',windowsHide:true});
await mkdir('artifacts',{recursive:true});
await writeFile('artifacts/latest-converter.json',JSON.stringify({run,path:path.join(base,'dist','ichlese-converter')},null,2));
