import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pageTexts, withTexts } from '../scripts/build-texts.mjs';
import { CARD, SIZE, cardProblem, signed } from '../scripts/share-card.mjs';
import { buildPreview } from '../scripts/build-preview.mjs';
import { tempDir } from './support/tempDirs.js';

const REPO = new URL('..', import.meta.url).pathname, read = (/** @type {string} */ p) => readFileSync(join(REPO, p));
const product = JSON.parse(String(read('src/ui/product.json'))), html = String(read('index.html')), png = read(CARD);

test('the main page has the texts of src/ui/product.json, and a change in either shows', () => {
  assert.equal(withTexts(html, product), html);
  assert.notEqual(withTexts(html, { ...product, title: 'Another title' }), html);
  const byHand = html.replace(product.description, 'You draw.');
  assert.notEqual(byHand, html);
  assert.equal(withTexts(byHand, product), html, 'writing them again mends it');
  assert.throws(() => withTexts('<title>Stemma</title>', product), /no place for the texts/);
});

test('the title, the description and the shared link say the same, and the marks in a text are escaped', () => {
  const page = pageTexts({ ...product, title: 'A & "B" <c>' });
  assert.match(page, /<title>A &amp; &quot;B&quot; &lt;c&gt;<\/title>/);
  assert.match(page, /og:title" content="A &amp; &quot;B&quot; &lt;c&gt;"/);
  const said = [...pageTexts(product).matchAll(/(?:name="description"|property="og:description") content="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(said, Array(2).fill(`${product.description} ${product.chatRecorded}`));
});

test('the published page says the chat plays a recording until it has a chat address', async () => {
  const page = async (/** @type {string} */ chat) => { const out = await tempDir('stemma-texts-'); await buildPreview({ src: REPO, out, scope: 'main', chat }); return readFileSync(join(out, 'index.html'), 'utf8'); };
  const [recorded, live] = [await page(''), await page('https://chat.example/v1/messages')];
  assert.ok(recorded.includes(product.chatRecorded) && !recorded.includes(product.chatLive));
  assert.ok(live.includes(product.chatLive) && !live.includes(product.chatRecorded));
});

test('the share card is the one of this line, this logo and this font, unchanged since it was drawn', () => {
  assert.equal(cardProblem(png, product), null);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [SIZE.width, SIZE.height]);
  assert.match(String(cardProblem(png, { ...product, card: { ...product.card, line: 'Another line' } })), /stale/);
  const touched = Buffer.from(png); touched[2000] ^= 1;
  assert.match(String(cardProblem(touched, product)), /changed by hand/);
  assert.match(String(cardProblem(null, product)), /missing/);
  // As another tool saves it: without the note.
  const at = png.indexOf('tEXt') - 4, bare = Buffer.concat([png.subarray(0, at), png.subarray(at + 12 + png.readUInt32BE(at))]);
  assert.match(String(cardProblem(bare, product)), /stale/);
  assert.deepEqual(signed(bare, product), png);
});

test('validate runs the check', () => {
  assert.match(JSON.parse(String(read('package.json'))).scripts.validate, /build-texts\.mjs --check/);
  assert.match(execFileSync(process.execPath, [join(REPO, 'scripts/build-texts.mjs'), '--check'], { encoding: 'utf8' }), /are those of/);
});

test('the supplied Paper Mono is the file its README names, with its license beside it', () => {
  const dir = 'src/vendor/paper-mono/', sum = createHash('sha256').update(read(`${dir}PaperMono-wght.woff2`)).digest('hex');
  assert.ok(String(read(`${dir}README.md`)).includes(sum));
  for (const f of ['OFL.txt', 'LICENSE.txt']) assert.match(String(read(dir + f)), /SIL OPEN FONT LICENSE Version 1\.1/);
});
