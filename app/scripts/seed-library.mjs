import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {mkdirSync, readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {initialWorkspace} from '../dist-main/shared/workspace.js';

// Synthetic Linux fixtures use the schema shipped with the version under test.
export function seedLibrary(root) {
  if (readdirSync(root).length) throw Error('fixture must be empty');
  const directory = new URL('../dist-main/main/library/migrations/', import.meta.url);
  const [first, ...rest] = readdirSync(directory).filter(name=>/^\d{4}-[a-z-]+\.sql$/.test(name)).sort();
  if (first !== '0001-initialize-library.sql') throw Error('missing initial library schema');
  const sql = name => readFileSync(new URL(name, directory), 'utf8');
  const db = new Database(path.join(root, 'library.sqlite'));
  const libraryId = randomUUID();
  try {
    db.transaction(()=>{
      db.exec(sql(first));
      db.prepare('INSERT INTO library_meta VALUES(1,?)').run(libraryId);
      db.prepare('INSERT INTO workspace_state VALUES(1,0,?)').run(JSON.stringify(initialWorkspace()));
      for (const name of rest) db.exec(sql(name));
    })();
    mkdirSync(path.join(root, 'resources'));
    return {db, libraryId};
  } catch (error) {db.close(); throw error;}
}
