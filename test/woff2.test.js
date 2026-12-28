// Fonts packed for a website (src/export/woff2.js, issue #1197): the vendored encoder, the bytes, and the option on every way
// to ask for an export. The window's own way is in test/fileMenu.test.js, an encoder that does not start in test/woff2-start.test.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { saveProject } from '../src/store/project.js';
import { handOver } from '../src/store/storeExport.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { packWoff2, unpackWoff2, isWoff2, webNames } from '../src/export/woff2.js';
import { readSfnt } from '../src/export/sfnt.js';
import { unzipTree } from '../src/store/zip.js';
import { digestOf } from '../src/core/digest.js';
import { registry } from '../src/kernel/index.js';
import { createModelTools } from '../src/tools/modelTools.js';
import { createNodeFS, openHost } from '../bin/host.mjs';
import { PUBLISHED, published } from '../scripts/vendor-woff2.mjs';
import { woff2Fonts } from './fixtures/woff2Fonts.mjs';
import { setup } from './support/files.js';
import { tempDir } from './support/tempDirs.js';

const sha256 = (/** @type {string | Uint8Array} */ data) => createHash('sha256').update(data).digest('hex');
const BIN = new URL('../bin/stemma.mjs', import.meta.url).pathname;

/** Every table of a font but head, which has the time in it. @param {Uint8Array} bytes */
const tablesOf = (bytes) => Object.fromEntries([...readSfnt(bytes).tables].filter(([tag]) => tag !== 'head').map(([tag, data]) => [tag, sha256(data)]));

/** The fonts of a file that was handed over, by name without folder or extension. @param {{ bytes: Uint8Array, fileName: string }} file */
async function fontsIn({ bytes, fileName }) {
  const files = fileName.endsWith('.zip') ? [...await unzipTree(bytes)] : [[fileName, bytes]];
  return new Map(files.map(([path, data]) => { const [, stem, ext] = /([^/]+)\.([^.]+)$/.exec(String(path)) ?? []; return [stem, { ext, bytes: /** @type {Uint8Array} */ (data) }]; }));
}

/** That a file holds the plain one's fonts, packed, each with its receipt. @param {any} packed @param {any} plain @param {any[]} receipts */
async function isPacked(packed, plain, receipts) {
  const web = await fontsIn(packed), want = await fontsIn(plain);
  assert.deepEqual([...web.keys()].sort(), [...want.keys()].sort());
  for (const [stem, { ext, bytes }] of web) {
    assert.equal(ext, 'woff2');
    assert.ok(isWoff2(bytes), `${stem} starts with wOF2`);
    assert.deepEqual(tablesOf(await unpackWoff2(bytes)), tablesOf(/** @type {any} */ (want.get(stem)).bytes), stem);
    const digest = await digestOf(bytes);
    assert.ok(receipts.some((r) => r.fileName === `${stem}.woff2` && r.digest === digest && r.woff2 === true), `${stem} has its receipt: ${JSON.stringify(receipts)}`);
  }
}

test('the vendored encoder is the published one with the one change', async () => {
  const text = await readFile(new URL('../src/vendor/woff2-encoder/index.js', import.meta.url), 'utf8');
  assert.equal(sha256(text), '51284792356b33f82e09f84cb3ea0ceabc6d329884c04e21e031a376764803b8');
  assert.equal(sha256(published(text)), PUBLISHED);
});

test('each format packs to the bytes fontTools unpacked to the same font; a font with one byte changed packs to others', async () => {
  const { sha256: want } = JSON.parse(await readFile(new URL('./fixtures/export/expected-woff2.json', import.meta.url), 'utf8'));
  const fonts = await woff2Fonts();
  assert.deepEqual(Object.fromEntries(await Promise.all(fonts.map(async ({ name, bytes }) => [name, sha256(await packWoff2(bytes))]))), want);
  const { name, bytes } = fonts[0], other = bytes.slice();
  other[other.length - 5] ^= 1;
  assert.notEqual(sha256(await packWoff2(other)), want[name]);
});

test('what is no font is refused with what to do, packed or unpacked', async () => {
  await assert.rejects(packWoff2(new TextEncoder().encode('no font at all')), /could not pack it\. Export it without --woff2, and send the problem report/);
  await assert.rejects(unpackWoff2(new TextEncoder().encode('wOF2 and then nothing')), /cannot be unpacked/);
});

test('a typed line packs each of the four formats, a zip of several too, and keeps the receipts', async () => {
  for (const [line, file] of [
    ['export otf', 'StemmaTest-otf-woff2.zip'], ['export ttf --only Bold --keep-overlaps', 'StemmaTest-Bold.woff2'],
    ['export variable', 'StemmaTest-VF.woff2'], ['export variable-otf', 'StemmaTest-VF.woff2'],
  ]) {
    const { store, files, run, downloads } = setup();
    await run(line);
    const r = await run(`${line} --woff2`);
    assert.equal(r.exported, file);
    assert.ok(r.fonts.every((/** @type {string} */ f) => f.endsWith('.woff2')), r.fonts.join());
    assert.doesNotMatch(JSON.stringify([r.written, r.notes, r.label]), /StemmaTest-\w+\.[ot]tf|\(\.[ot]tf\)/, 'no file is named as it is not');
    const [[, saved]] = await store.readFiles({ projectId: files.projectId, paths: ['proof/builds.json'] });
    await isPacked(downloads[1], downloads[0], JSON.parse(saved).builds.filter((/** @type {any} */ b) => b.woff2));
  }
});

/** A session whose designspace describes these variable fonts: [name, file name]. @param {[string, string][]} fonts */
function describing(fonts) {
  const font = /** @type {any} */ (createSampleFont());
  font.designspace = { axes: [{ tag: 'wght', name: 'Weight', minimum: 300, default: 300, maximum: 700, inner: '' }], instances: [], extra: [`<variable-fonts>${fonts.map(([name, file]) => `<variable-font name="${name}" filename="${file}"><axis-subsets><axis-subset name="Weight"/></axis-subsets></variable-font>`).join('')}</variable-fonts>`] };
  return setup({ font });
}

test('--only takes the packed name, and a clash is named as it would be written', async () => {
  const { run, downloads } = describing([['Web', 'Web.ttf']]);
  const r = await run('export variable --woff2 --only Web.woff2 --propose');
  assert.deepEqual(r.files, ['Web.woff2']);
  const twins = describing([['Web', 'Web.ttf'], ['Twin', 'Web.ttf']]);
  const plan = await twins.run('export variable --woff2 --propose');
  assert.deepEqual(plan.clashes.map((/** @type {any} */ c) => c.fileName), ['Web.woff2']);
  assert.match(plan.notes.join(' '), /Web and Twin would both be written as Web\.woff2\. Accepting/);
  await assert.rejects(twins.run('export variable --woff2'), /Web and Twin would both be written as Web\.woff2\. Give one/);
  await assert.rejects(twins.run('export variable'), /would both be written as Web\.ttf\. Give one/);
  assert.deepEqual([downloads.length, twins.downloads.length], [0, 0]);
});

test('the notes name the packed files, and leave a name of the designspace as it is there', async () => {
  const { run } = describing([['VF', 'VF.ttf'], ['Long', 'Long-VF.ttf'], ['Bad', 'Ba:d-VF.ttf']]);
  const said = (await run('export variable --woff2')).notes.join('\n');
  assert.match(said, /filename "Ba:d-VF\.ttf"/);
  assert.match(said, / VF\.woff2: wght .* Long-VF\.woff2: wght /);
  assert.doesNotMatch(said.replace(/"[^"]*"/g, ''), /\.ttf/);
  assert.deepEqual(webNames(['A.ttf: x', 'beside A.ttf, and (A.ttf).', 'My-A.ttf', 'of "My A.ttf"', 'A.ttfx', 'AB.ttf'], ['A.ttf']), ['A.woff2: x', 'beside A.woff2, and (A.woff2).', 'My-A.ttf', 'of "My A.ttf"', 'A.ttfx', 'AB.ttf']);
});

test('a font that cannot be packed is left out and named, the others are handed over, and one over 5 MB is said to take long', async () => {
  const [{ bytes }] = await woff2Fonts(), target = { kind: 'master', id: 'x', styleName: 'Broken' };
  const r = await handOver([{ fileName: 'Broken.ttf', bytes: new Uint8Array(5_000_001), target }, { fileName: 'Good.ttf', bytes, target: { ...target, styleName: 'Good' } }], { format: 'ttf', woff2: true, name: 'T', failed: [{ font: 'Bad', reason: 'its filename "Ba:Good.ttf" cannot be stored' }], notes: ['Good.ttf: a note of the build'] });
  assert.deepEqual([r.fileName, isWoff2(r.bytes), r.failed.map((f) => f.font)], ['Good.woff2', true, ['Bad', 'Broken']]);
  assert.match(r.notes.join('\n'), /^Not built: Bad: its filename "Ba:Good\.ttf" cannot be stored\nNot built: Broken: .*could not pack it.*\nGood\.woff2: a note of the build\nBroken\.woff2 is 5\.0 MB before it is packed, and packing a font that large takes many seconds\.$/);
  // Variable fonts of one export all have the default master as their target, so each is named by its file.
  const master = { kind: 'master', id: 'm-light', styleName: 'Light' }, bad = ['Web.ttf', 'Long-Web.ttf'].map((fileName) => ({ fileName, bytes: new Uint8Array(9), target: master }));
  const vf = await handOver([...bad, { fileName: 'Good-VF.ttf', bytes, target: master }], { format: 'variable', woff2: true, name: 'T', failed: [], notes: [] });
  assert.deepEqual([vf.fileName, vf.failed.map((f) => f.font)], ['Good-VF.woff2', ['Web.woff2', 'Long-Web.woff2']]);
  await assert.rejects(handOver(bad, { format: 'variable-otf', woff2: true, name: 'T', failed: [], notes: [] }), /no font was built\. Web\.woff2: .* Long-Web\.woff2: /);
});

test('the agent\'s command line is held, and accepting it gives the web font', async () => {
  const { session, files, run, downloads } = setup();
  await run('export variable');
  const { content, isError } = await createModelTools(registry).dispatch(session, 'command', { line: 'export variable --woff2' });
  assert.equal(isError, false, String(content));
  const [held] = [...session.state.exports.values()];
  assert.match(held.why, /\(\.woff2\)/);
  assert.equal(downloads.length, 1, 'nothing is written by asking');
  const r = await files.accept(held.id);
  await isPacked(downloads[1], downloads[0], r.builds);
});

test('a held web font is still one after a save and an open', async () => {
  const { run, downloads } = setup();
  await run('export otf --only Light');
  const p = await run('export otf --only Light --woff2 --propose');
  assert.deepEqual([p.files, p.woff2], [['StemmaTest-Light.woff2'], true]);
  await run('save');
  await run(`open ${JSON.stringify((await run('projects'))[0].name)}`);
  const r = await run(`accept ${p.proposal}`);
  await isPacked(downloads[1], downloads[0], r.builds);
});

test('a format that is no font refuses the option by name, and export woff2 says what to ask for', async () => {
  const { run, downloads } = setup();
  for (const format of ['zip', 'ufo', 'glyphs', 'glyphspackage']) await assert.rejects(run(`export ${format} --woff2`), new RegExp(`^Error: export ${format}: --woff2 packs a font`), format);
  await assert.rejects(async () => run('export image canvas --woff2'), /--woff2 is for font files/);
  await assert.rejects(run('export woff2'), /ask for export variable --woff2/);
  assert.equal(downloads.length, 0);
});

test('a CI run writes the web font; one of the other flavour with its name is refused, and the same one again is written', async () => {
  const repo = await tempDir('stemma-woff2-'), folder = join(repo, 'StemmaTest.stemma');
  await saveProject(createNodeFS(repo), createSampleFont());
  const run = (/** @type {string} */ out, /** @type {string[]} */ ...lines) => spawnSync(process.execPath, [BIN, folder, '--ci', '--json', '--out', join(repo, out), ...lines.flatMap((l) => ['-e', l])], { encoding: 'utf8' });
  assert.equal(run('plain', 'export variable').status, 0);
  const web = run('web', 'export variable --woff2');
  assert.equal(web.status, 0, web.stdout + web.stderr);
  const file = async (/** @type {string} */ out, /** @type {string} */ fileName) => ({ fileName, bytes: new Uint8Array(await readFile(join(repo, out, fileName))) });
  await isPacked(await file('web', 'StemmaTest-VF.woff2'), await file('plain', 'StemmaTest-VF.ttf'), JSON.parse(web.stdout.trim()).result.builds);

  const host = await openHost({ folder, caller: 'ci', out: join(repo, 'both') });
  await host.run('export variable --woff2');
  const first = await file('both', 'StemmaTest-VF.woff2');
  await assert.rejects(host.run('export variable-otf --woff2'), /StemmaTest-VF\.woff2 is already the file that export variable --woff2 wrote/);
  assert.deepEqual([(await file('both', 'StemmaTest-VF.woff2')).bytes, await readdir(join(repo, 'both'))], [first.bytes, ['StemmaTest-VF.woff2']]);
  await host.run('export variable --woff2');
  assert.equal(host.exported.length, 2);
});

test('sample compare reads a web font as the font it was made from, from the last export and from a file', async () => {
  const { files, run, downloads } = setup();
  const said = async (/** @type {any} */ from) => { const { digest: _, identity, ...r } = await files.compare({ text: 'nov', ...from }); return { r, file: identity.build?.fileName }; };
  await run('export ttf --only Light');
  const plain = await said({});
  await run('export ttf --only Light --woff2');
  const web = await said({}), picked = await said({ bytes: downloads[1].bytes, fileName: 'received.woff2' });
  assert.deepEqual([web.r, picked.r], [plain.r, plain.r]);
  assert.deepEqual([plain.file, web.file, picked.file], ['StemmaTest-Light.ttf', 'StemmaTest-Light.woff2', 'StemmaTest-Light.woff2']);
});
