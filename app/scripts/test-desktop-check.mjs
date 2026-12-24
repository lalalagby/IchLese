import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runDesktopCheck } from './desktop-check.mjs';

test('daily checks rotate only completed records of the same outcome', async () => {
  const original = process.cwd();
  const initialRc = process.env.ICHLESE_VERIFY_RC;
  const temp = await mkdtemp(path.join(tmpdir(), 'ichlese-check-'));
  const suite = path.join(temp, 'artifacts/checks/ui');
  const run = async (fails = false) => {
    let location;
    const check = runDesktopCheck('ui', async (out, work) => {
      location = out;
      await writeFile(path.join(work, 'fixture'), 'isolated');
      if (fails) throw new Error('test failure');
      await writeFile(path.join(out, 'results.json'), '{}');
    });
    if (fails) await assert.rejects(check, /test failure/);
    else await check;
    return location;
  };
  try {
    process.chdir(temp);
    delete process.env.ICHLESE_VERIFY_RC;
    await mkdir(path.join(suite, 'run-AAAAAA'), { recursive: true });
    const first = await run();
    const failure = await run(true);
    const success = await run();
    const lastFailure = await run(true);
    await assert.rejects(stat(first), { code: 'ENOENT' });
    await assert.rejects(stat(failure), { code: 'ENOENT' });
    await assert.rejects(stat(path.join(success, 'work')), { code: 'ENOENT' });
    assert.equal(await readFile(path.join(lastFailure, 'work/fixture'), 'utf8'), 'isolated');
    await Promise.all([run(), run(), run()]);
    assert.equal((await readdir(suite)).length, 3);
    process.env.ICHLESE_VERIFY_RC = 'RC99';
    const pinned = await run();
    const pinnedFailure = await run(true);
    await run(true);
    delete process.env.ICHLESE_VERIFY_RC;
    await run();
    assert.equal(await readFile(path.join(pinned, 'results.json'), 'utf8'), '{}');
    assert.equal(await readFile(path.join(pinnedFailure, 'work/fixture'), 'utf8'), 'isolated');
  } finally {
    if (initialRc === undefined) delete process.env.ICHLESE_VERIFY_RC;
    else process.env.ICHLESE_VERIFY_RC = initialRc;
    process.chdir(original);
    await rm(temp, { recursive: true, force: true });
  }
});
