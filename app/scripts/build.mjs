import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {build} from 'vite';

const root=path.resolve(process.argv[2]??'.');
const run=(script,...args)=>execFileSync(process.execPath,[script,...args],{stdio:'inherit',windowsHide:true});
run('node_modules/typescript/bin/tsc','-p','tsconfig.main.json','--outDir',path.join(root,'dist-main'));
await build({build:{outDir:path.join(root,'dist')}});
run('scripts/copy-assets.mjs',root);
run('scripts/extract-splitter-style.mjs',root);
