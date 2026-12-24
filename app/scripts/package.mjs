import {execFileSync} from 'node:child_process';
import { packager } from '@electron/packager';
import { mkdir, cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
await import('./build-converter.mjs');
const converter = JSON.parse(await readFile('artifacts/latest-converter.json', 'utf8'));
const run = new Date().toISOString().replace(/[:.]/g, '-');
const stage = path.resolve('build', run, 'app');
await mkdir(path.dirname(stage),{recursive:true});
await mkdir(stage);
execFileSync(process.execPath,['scripts/build.mjs',stage],{stdio:'inherit',windowsHide:true});
await cp(converter.path, path.join(stage, 'converter-runtime'), { recursive: true });
const source = JSON.parse(await readFile('package.json', 'utf8'));
await writeFile(path.join(stage, 'package.json'), JSON.stringify({
  name: source.name, version: source.version, type: 'module', main: source.main,
  dependencies: Object.fromEntries(['better-sqlite3','yauzl','yazl'].map(name=>[name,source.dependencies[name]])),
}, null, 2));
const sqliteDir = path.join('node_modules','better-sqlite3');
for (const file of ['package.json','LICENSE','lib','prebuilds/win32-x64.node']) {
  await cp(path.join(sqliteDir,file),path.join(stage,sqliteDir,file),{recursive:true});
}
for (const name of ['node-addon-api', 'yauzl', 'yazl', 'pend', 'buffer-crc32']) {
  await cp(path.join('node_modules', name), path.join(stage, 'node_modules', name), { recursive: true });
}
const output = await packager({
  dir: stage, out: path.resolve('artifacts', run), name: 'IchLese', platform: 'win32', arch: 'x64',
  electronVersion: source.devDependencies.electron, asar: false, prune: false,
  ...(process.env.ICHLESE_ELECTRON_ZIP_DIR ? { electronZipDir: path.resolve(process.env.ICHLESE_ELECTRON_ZIP_DIR) } : {}),
});
await writeFile('artifacts/latest-package.json', JSON.stringify({ run, path: output[0] }, null, 2));
console.log(JSON.stringify({ package: output[0] }));
