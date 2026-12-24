import { test, expect } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { LibraryStore } from '../main/library/store.js';

test('new library reopens with the same identity and committed workspace', () => {
  mkdirSync('artifacts', { recursive: true });
  const root = mkdtempSync(path.resolve('artifacts/library-'));
  const created = LibraryStore.create(root);
  const first = created.read();
  expect(first.revision).toBe(0);
  expect(first.snapshot.tabs).toEqual([{ kind: 'library' }]);
  created.close();
  const reopened = LibraryStore.open(root);
  expect(reopened.read()).toEqual(first);
  reopened.close();
});

test('committed revision rejects stale saves without changing durable state', () => {
  const root = mkdtempSync(path.resolve('artifacts/revision-'));
  const store = LibraryStore.create(root);
  const initial = store.read();
  const changed = structuredClone(initial.snapshot);
  changed.readerPanels.outlineWidth = 320;
  expect(store.save(initial.libraryId, 0, changed)).toBe(1);
  expect(() => store.save(initial.libraryId, 0, initial.snapshot)).toThrow('stale-revision');
  expect(() => store.save('wrong-library', 1, changed)).toThrow('identity-mismatch');
  expect(store.read().snapshot).toEqual(changed);
  store.close();
  const reopened = LibraryStore.open(root);
  expect(reopened.read().revision).toBe(1);
  reopened.close();
});
