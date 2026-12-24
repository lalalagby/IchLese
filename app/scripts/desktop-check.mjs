import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const retry = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };
const runName = /^run-[A-Za-z0-9]{6}$/;

// Only completed runs in this private suite directory participate in rotation.
// A deterministic ordering lets simultaneous finishers prune the same older runs.
async function rotate(directory, status) {
  const finished = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || !runName.test(entry.name)) continue;
    const run = path.join(directory, entry.name);
    let result;
    try {
      result = JSON.parse(await readFile(path.join(run, 'completion.json'), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) continue;
      throw error;
    }
    if (result.status === status && Number.isFinite(result.finished)) {
      finished.push({ run, time: result.finished });
    }
  }
  finished.sort((a, b) => b.time - a.time || b.run.localeCompare(a.run));
  for (const { run } of finished.slice(1)) await rm(run, retry);
}

export async function runDesktopCheck(suite, verify) {
  if (!/^[a-z0-9-]+$/.test(suite)) throw new Error('Invalid verification suite');
  const rc = process.env.ICHLESE_VERIFY_RC;
  if (rc && !/^RC[1-9]\d*$/.test(rc)) throw new Error('Invalid release number');
  const directory = path.resolve('artifacts', ...(rc ? ['releases', rc, 'checks'] : ['checks']), suite);
  await mkdir(directory, { recursive: true });
  if (await realpath(directory) !== directory) throw new Error('Verification directory is redirected');
  const out = await mkdtemp(path.join(directory, 'run-'));
  const work = path.join(out, 'work');
  await mkdir(work);
  try {
    await verify(out, work);
    if (process.exitCode) throw new Error('Desktop verification failed');
    await rm(work, retry);
  } catch (error) {
    await writeFile(path.join(out, 'completion.json'), JSON.stringify({
      status: 'failed', finished: Date.now(), error: String(error),
    }));
    if (!rc) await rotate(directory, 'failed');
    console.error('Failure evidence:', out);
    throw error;
  }
  await writeFile(path.join(out, 'completion.json'), JSON.stringify({
    status: 'passed', finished: Date.now(),
  }));
  if (!rc) await rotate(directory, 'passed');
  if (rc) console.log('RC_EVIDENCE=' + out);
}
