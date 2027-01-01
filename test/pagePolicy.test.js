// What a published page may run (scripts/page-policy.mjs, #1323). That a browser keeps to it is scripts/page-policy-smoke.cjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { policyOf, withPolicy } from '../scripts/page-policy.mjs';
import { MADE } from '../scripts/build-texts.mjs';
import { buildPreview } from '../scripts/build-preview.mjs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tempDir } from './support/tempDirs.js';
import { runtime } from '../design-system/published.mjs';

const read = (/** @type {string} */ file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
const rules = (/** @type {string} */ html) => {
  const found = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g)];
  assert.equal(found.length, 1);
  return new Map(found[0][1].split('; ').map((r) => { const [name, ...from] = r.split(' '); return [name, from]; }));
};

test('every published page has one policy, before anything it loads, and it allows no script but the page\'s own', async () => {
  const product = JSON.parse(await read('src/ui/product.json'));
  for (const file of ['index.html', ...runtime.filter((name) => name.endsWith('.html')).map((name) => `design-system/${name}`)]) {
    const html = await read(file), policy = rules(html), scripts = policy.get('script-src') ?? [];
    assert.ok(html.indexOf('Content-Security-Policy') < html.search(/<script|<link|<style/), file);
    assert.deepEqual(scripts.filter((s) => !s.startsWith("'sha256-")), ["'self'"], file);
    assert.equal(scripts.length - 1, [...html.matchAll(/<script(?![^>]*\bsrc=)/g)].length, `${file}: a hash for each script written in it`);
    for (const name of ['object-src', 'base-uri', 'form-action']) assert.deepEqual(policy.get(name), ["'none'"], file);
    assert.doesNotMatch([...policy.values()].flat().join(' '), /\*|https?:|unsafe-eval/, file);
    assert.equal(MADE[file].make(html, product), html, `${file}: validate compares it`);
  }
});

test('a changed inline script gives another policy, so validate fails until the page is written again', async () => {
  const html = await read('index.html'), product = JSON.parse(await read('src/ui/product.json'));
  const changed = html.replace('<script>try {', '<script>try { 0;');
  assert.notEqual(changed, html);
  assert.notEqual(MADE['index.html'].make(changed, product), changed);
  assert.equal(withPolicy(withPolicy(changed)), withPolicy(changed), 'written twice, it stands once');
  assert.throws(() => withPolicy('<title>x</title>'), /no <meta charset>/);
});

test('an address the page may call is its origin alone, and no script comes from there', async () => {
  const html = await read('index.html'), policy = policyOf(html, { connect: 'https://chat.example.dev/v1/messages' });
  assert.match(policy, /connect-src 'self' blob: data: https:\/\/chat\.example\.dev;/);
  assert.equal(policy.split('chat.example.dev').length, 2);
});

test("the page built with the chat's address may call it, and the guide and a page without one may not", async () => {
  const src = fileURLToPath(new URL('..', import.meta.url));
  const built = async (/** @type {string} */ chat) => { const out = await tempDir('stemma-policy-'); await buildPreview({ src, out, scope: 'main', chat }); return out; };
  const calls = async (/** @type {string} */ out, file = 'index.html') => rules(await readFile(join(out, file), 'utf8')).get('connect-src');
  const live = await built('https://chat.example.dev/v1/messages'), own = ["'self'", 'blob:', 'data:'];
  assert.deepEqual(await calls(live), [...own, 'https://chat.example.dev']);
  assert.deepEqual(await calls(live, 'design-system/index.html'), own);
  assert.deepEqual(await calls(await built('')), own);
});
