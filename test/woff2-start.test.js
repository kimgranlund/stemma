// An encoder that does not start (src/export/woff2.js, issue #1197). In a file of its own, since the encoder starts once in a
// process. The published encoder leaves each of these waiting for ever, on the queue that the saves wait on.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createStoreClient } from '../src/store/client.js';
import { saveProject } from '../src/store/project.js';
import { createNodeFS } from '../bin/host.mjs';
import { dirHandle } from './fixtures/dirHandle.js';
import { tempDir } from './support/tempDirs.js';

const BIN = new URL('../bin/stemma.mjs', import.meta.url).pathname;
const WHY = /^The WOFF2 encoder did not start \(.*no room for it.*\), so no web font can be packed or read\. Open Stemma again/;

test('packing and unpacking are refused in the store\'s worker, and the saves behind them go on', { timeout: 30_000 }, async (t) => {
  t.mock.method(WebAssembly, 'instantiate', async () => { throw new Error('no room for it'); });
  t.mock.method(console, 'error', () => {}); // the encoder's own line
  const stray = /** @type {unknown[]} */ ([]), hear = (/** @type {unknown} */ err) => stray.push(err);
  process.on('unhandledRejection', hear);
  t.after(() => process.off('unhandledRejection', hear));
  const root = dirHandle(), scope = /** @type {any} */ (globalThis), worker = /** @type {any} */ ({ onmessage: null, onerror: null });
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { storage: { getDirectory: async () => root } } });
  scope.self = { location: { href: 'https://stemma.test/src/store/storeWorker.js' }, onmessage: null, postMessage: (/** @type {any} */ data) => worker.onmessage({ data: structuredClone(data) }) };
  t.after(() => { delete scope.self; if (before) Object.defineProperty(globalThis, 'navigator', before); });
  await import('../src/store/storeWorker.js');
  worker.postMessage = (/** @type {any} */ data) => scope.self.onmessage({ data: structuredClone(data) });
  const client = createStoreClient({ factory: () => worker });
  const { projectId } = await client.save({ font: createSampleFont() });
  const { font } = await client.load({ projectId });
  const woff2 = new TextEncoder().encode('wOF2 as a file the person picked');
  for (const [what, ask] of /** @type {[string, () => Promise<any>][]} */ ([
    ['an export', () => client.exportFile({ projectId, format: 'variable', options: { woff2: true } })],
    ['a compare', () => client.compareSample({ projectId, text: 'n', bytes: woff2 })],
    ['a later export', () => client.exportFile({ projectId, format: 'ttf', options: { woff2: true } })],
  ])) {
    const asked = ask(), saved = client.save({ font });
    await assert.rejects(asked, (/** @type {Error} */ e) => WHY.test(e.message), what);
    assert.equal((await saved).projectId, projectId, `the save behind ${what}`);
  }
  assert.ok((await client.exportFile({ projectId, format: 'variable' })).bytes.length, 'without --woff2 it works');
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(stray, [], 'no rejection is left over');
});

test('the stemma binary says so and ends as for any refused export', async () => {
  const repo = await tempDir('stemma-woff2-start-');
  await saveProject(createNodeFS(repo), createSampleFont());
  const broken = ['--import', 'data:text/javascript,WebAssembly.instantiate=async()=>{throw new Error("no room for it")}'];
  const r = spawnSync(process.execPath, [...broken, BIN, join(repo, 'StemmaTest.stemma'), '--ci', '--json', '--out', join(repo, 'dist'), '-e', 'export variable --woff2'], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(JSON.parse(r.stdout.trim()).error, WHY);
});

test('a runtime with no WebAssembly is told the same', async () => {
  const none = 'delete globalThis.WebAssembly;const { packWoff2 } = await import(process.argv[1]);await packWoff2(new Uint8Array(4)).catch((e) => console.log(e.message));';
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', none, new URL('../src/export/woff2.js', import.meta.url).href], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^The WOFF2 encoder did not start \(/);
});

test('the encoder that does not start stops no process that has only imported it', async () => {
  const only = 'WebAssembly.instantiate=async()=>{throw new Error("no room for it")};await import(process.argv[1]);await new Promise((done)=>setTimeout(done,50));console.log("still here")';
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', only, new URL('../src/vendor/woff2-encoder/index.js', import.meta.url).href], { encoding: 'utf8', timeout: 30_000 });
  assert.deepEqual([r.status, r.stdout.trim()], [0, 'still here'], r.stderr);
});
