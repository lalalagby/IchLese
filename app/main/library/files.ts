import { readFileSync, writeFileSync, renameSync, openSync, fsyncSync, closeSync, mkdirSync, lstatSync, realpathSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { queryWindowsStorage } from './storage-probe.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { LibraryError } from './errors.js';
const inside = (root: string, target: string) => {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
};
export function noLinks(target: string) {
  let current = path.resolve(target);
  while (true) {
    if (lstatSync(current).isSymbolicLink()) throw new LibraryError('unsafe-path');
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}
export async function inspectStorageDirectory(directory: string, allowExternal=false, syncRoots = [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].filter((v): v is string => !!v)) {
  if (!path.isAbsolute(directory) || directory.startsWith('\\\\')) throw new LibraryError('non-local');
  noLinks(directory);
  const actual = realpathSync(directory);
  if (!lstatSync(actual).isDirectory()) throw new LibraryError('inaccessible');
  if (syncRoots.some(root => inside(path.resolve(root), actual))) throw new LibraryError('synced');
  const query = () => queryWindowsStorage(actual,allowExternal);
  // A transient timeout of the read-only Windows query must not retry library creation or publication.
  const result = await query().catch(error => {
    if (error.killed !== true || error.signal !== 'SIGTERM') throw error;
    return query();
  });
  const verdict = result.stdout.trim();
  if (verdict !== 'ok') throw new LibraryError(verdict === 'synced' ? 'synced' : 'non-local');
  return actual;
}
export async function inspectDirectory(directory:string,syncRoots?:string[]){
  const actual=await inspectStorageDirectory(directory,false,syncRoots);
  const entries = readdirSync(actual);
  if (!entries.length) return { directory: actual, kind: 'new-empty' as const };
  if (entries.includes('library.sqlite')) return { directory: actual, kind: 'existing' as const };
  throw new LibraryError('unrelated-content');
}
export function publishDatabase(source: string, target: string) {
  // File.Move refuses existing destinations, unlike fs.rename on Windows.
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; [IO.File]::Move($env:ICHLESE_SOURCE,$env:ICHLESE_TARGET)"], {
    windowsHide: true, env: { ...process.env, ICHLESE_SOURCE: source, ICHLESE_TARGET: target },
  });
}
export type LibraryPointer = { libraryId: string; directory: string };
export class ActivePointer {
  private file: string;
  constructor(private profile: string) { this.file = path.join(profile, 'active-library.json'); }
  read(): LibraryPointer | null {
    let text: string;
    try { text = readFileSync(this.file, 'utf8'); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
    try {
      const value = JSON.parse(text);
      if (Object.keys(value).sort().join(',') !== 'directory,libraryId'
        || typeof value.libraryId !== 'string' || typeof value.directory !== 'string'
        || !path.isAbsolute(value.directory)) throw new Error();
      return value;
    } catch { throw new LibraryError('corrupt-pointer'); }
  }
  write(pointer: LibraryPointer) {
    mkdirSync(this.profile, { recursive: true });
    // Resolve Windows package redirection before renaming; both paths must name the actual volume.
    const file = path.join(realpathSync.native(this.profile), 'active-library.json');
    const temporary = file + '.' + randomUUID() + '.tmp';
    writeFileSync(temporary, JSON.stringify(pointer), { flag: 'wx' });
    const fd = openSync(temporary, 'r+');
    try { fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temporary, file);
  }
}
export function resourcePath(root: string, reference: string): string {
  if (typeof reference !== 'string' || !reference || /[\\:\x00-\x1f]/.test(reference) || path.isAbsolute(reference)
    || reference.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part)
      || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) throw new LibraryError('unsafe-path');
  const target = path.join(root, 'resources', reference);
  noLinks(target);
  return target;
}
