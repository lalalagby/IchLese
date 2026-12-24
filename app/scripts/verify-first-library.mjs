import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
const app = path.join(repository, 'app');
const artifacts = path.join(app, 'artifacts');
const output = path.join(artifacts, 'verify-ichlese');
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== '' && !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..';
}

assert.equal(process.platform, 'win32', 'The first-library path requires a Windows candidate');
assert.equal(await realpath(artifacts), artifacts, 'Artifact directory is redirected');
const candidate = await readJson(path.join(artifacts, 'latest-package.json'));
const executable = await realpath(path.join(candidate.path, 'IchLese.exe'));
assert.ok(inside(artifacts, executable) && (await stat(executable)).isFile(), 'Candidate is outside app/artifacts');
const driver = path.join(app, 'scripts', 'verify-desktop.mjs');
await access(driver);

await mkdir(output, { recursive: true });
assert.equal(await realpath(output), output, 'Verification output directory is redirected');
// The existing driver rotates evidence relative to its cwd. Give it a fresh root.
const run = await mkdtemp(path.join(output, 'desktop-'));
assert.equal(await realpath(run), run, 'Run directory is redirected');
console.log('ICHLESE_VERIFY_RUN=' + run);

const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: repository, encoding: 'utf8' });
const receipt = {
  feature: 'first-library',
  status: 'failed',
  candidate: { executable, run: candidate.run },
  driver: path.relative(repository, driver),
  source: git('rev-parse', 'HEAD').trim(),
  harnessChanges: git('status', '--porcelain=v1', '--', 'app/scripts/verify-desktop.mjs', 'app/scripts/desktop-check.mjs').trimEnd(),
};
try {
  const env = { ...process.env, ICHLESE_EXECUTABLE: executable };
  delete env.ICHLESE_VERIFY_RC;
  const child = spawnSync(process.execPath, [driver], { cwd: run, env, stdio: 'inherit', windowsHide: true });
  if (child.error) throw child.error;
  receipt.driverExit = child.status;
  assert.equal(child.status, 0, 'Existing desktop verification failed');

  const suite = path.join(run, 'artifacts', 'checks', 'desktop');
  const entries = await readdir(suite, { withFileTypes: true });
  assert.equal(entries.length, 1, 'Expected one private desktop run');
  const [entry] = entries;
  assert.ok(entry.isDirectory() && /^run-[A-Za-z0-9]{6}$/.test(entry.name));
  const proof = path.join(suite, entry.name);
  assert.equal(await realpath(proof), proof);
  const work = path.join(proof, 'work');
  receipt.evidenceDirectory = proof;
  const completion = await readJson(path.join(proof, 'completion.json'));
  const result = await readJson(path.join(proof, 'results.json'));
  assert.equal(completion.status, 'passed');
  assert.deepEqual(result.errors, []);
  assert.ok(inside(work, result.profile) && inside(work, result.library), 'Profile or library was outside this run');
  for (const step of ['first launch and dialog cancellation', 'SQLite creation and real empty library', 'restart restores identity and layout']) {
    assert.ok(result.evidence.includes(step), 'Missing assertion: ' + step);
  }
  for (const file of ['first-run.png', 'empty-library.png']) {
    assert.ok((await stat(path.join(proof, file))).size > 0, 'Missing screenshot: ' + file);
  }
  await assert.rejects(stat(work), { code: 'ENOENT' });
  receipt.cleanup = { workRemoved: true, evidenceRetained: true };
  receipt.coverage = result.evidence;
  receipt.status = 'passed';
} catch (error) {
  receipt.error = String(error);
  throw error;
} finally {
  const file = path.join(run, 'receipt.json');
  await writeFile(file, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log('ICHLESE_VERIFY_RECEIPT=' + file);
}
