// The WOFF2 encoder as the page has it: in a worker of its own (src/export/woff2Worker.js, #1323). In a file of its own, since the
// encoder starts once in a process. Here the worker is a thread of Node with a worker's globals.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker as Thread } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { isWoff2, packWoff2, unpackWoff2 } from '../src/export/woff2.js';

test('on the page a font is packed and read in a worker, a fault keeps its words, and one that crashed is started anew', { timeout: 60_000 }, async (t) => {
  const made = /** @type {{ url: string, thread: Thread, page: any }[]} */ ([]), scope = /** @type {any} */ (globalThis);
  scope.Worker = class {
    /** @param {URL} url */
    constructor(url) {
      const code = `import { parentPort } from 'node:worker_threads'; globalThis.WorkerGlobalScope = Object; globalThis.Worker = class { constructor() { throw new Error('a worker in the worker'); } }; globalThis.postMessage = (d) => parentPort.postMessage(d);
        const held = []; parentPort.on('message', (data) => globalThis.onmessage ? globalThis.onmessage({ data }) : held.push(data)); await import('${url}'); for (const data of held) globalThis.onmessage({ data });`;
      const thread = new Thread(new URL(`data:text/javascript,${encodeURIComponent(code)}`));
      thread.on('message', (data) => /** @type {any} */ (this).onmessage({ data }));
      made.push({ url: url.pathname, thread, page: this });
    }
    postMessage(/** @type {unknown} */ data) { made.find((m) => m.page === this)?.thread.postMessage(data); }
    terminate() { void made.find((m) => m.page === this)?.thread.terminate(); }
  };
  t.after(async () => { delete scope.Worker; for (const m of made) await m.thread.terminate(); });
  const web = new Uint8Array(await readFile(new URL('../src/vendor/paper-mono/PaperMono-wght.woff2', import.meta.url)));
  const font = await unpackWoff2(web);
  assert.equal(isWoff2(font), false);
  assert.equal(isWoff2(await packWoff2(font)), true);
  assert.equal(made.length, 1, 'one worker for both');
  assert.match(made[0].url, /\/src\/export\/woff2Worker\.js$/);
  await assert.rejects(unpackWoff2(new TextEncoder().encode('wOF2 and no more')), /^Error: This \.woff2 file cannot be unpacked/);
  const cut = packWoff2(font);
  await new Promise((done) => setImmediate(done));
  made[0].page.onerror({ message: 'out of memory.' });
  await assert.rejects(cut, /could not pack it/);
  assert.equal(isWoff2(await packWoff2(font)), true);
  assert.equal(made.length, 2, 'the next font starts another');
});

test('a worker that does not load is refused as an encoder that did not start', async (t) => {
  const scope = /** @type {any} */ (globalThis);
  scope.Worker = class { constructor() { setImmediate(() => /** @type {any} */ (this).onerror({ message: 'no such file.' })); } postMessage() {} terminate() {} };
  t.after(() => { delete scope.Worker; });
  const { packWoff2: pack } = await import(`../src/export/woff2.js?${'unloaded'}`);
  await assert.rejects(pack(new Uint8Array(4)), /^Error: The WOFF2 encoder did not start \(no such file\), so no web font can be packed or read\. Open Stemma again/);
  scope.Worker = class { constructor() { throw new Error('no workers here'); } };
  await assert.rejects(pack(new Uint8Array(4)), /^Error: The WOFF2 encoder did not start \(no workers here\), so no web font/);
});
