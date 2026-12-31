// What an export says of the font the project was made from (#1333, src/store/importNotes.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, link, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openHost } from '../bin/host.mjs';
import { importNotes } from '../src/store/importNotes.js';
import { decisionReply } from '../src/ui/decisions.js';
import { createMemoryFS } from '../src/store/fs.js';
import { setup } from './support/files.js';
import { tempDir } from './support/tempDirs.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = join(REPO, 'test/fixtures/glyphs');
const NOTE = 'Keep MontserratStrippedDown.glyphs: the import left out font userData, font custom parameter license, font custom parameter licenseURL, font custom parameter vendorID, font custom parameter note and 18 more. triage lists all of it.';

/** A project made from a test font, and a host on it. @param {string} name @param {import('../src/core/policy.js').CallerKind} [caller] */
async function made(name, caller = 'shell') {
  const dir = await tempDir('stemma-notes-');
  await cp(join(FIXTURES, name), join(dir, name), { recursive: true });
  const open = (/** @type {string | null} */ from = null) => openHost({ folder: join(dir, 'P.stemma'), from, caller, out: join(dir, 'out') });
  return { dir, open, host: await open(join(dir, name)) };
}
/** @param {object} record @param {string} [name] @returns {Map<string, Uint8Array>} */
const tree = (record, name = '01MB614T945YZDN4D3D5W7PMCY') => new Map([[`P.stemma/originals/${name}.json`, new TextEncoder().encode(JSON.stringify(record))]]);
const notesOf = (/** @type {Map<string, Uint8Array>} */ t) => importNotes(t, 'P.stemma');
const left = (/** @type {string[]} */ ...at) => ({ kind: 'left-out', file: 'A.glyphs', at });
const record = (/** @type {object} */ more = {}) => ({ version: 1, from: { name: 'A.glyphs', sha256: null }, files: [], places: [left('font note')], morePlaces: 0, settled: [], ...more });

test('an export to a source format names what the import left out, now and after another open, and a font or a zip does not', async () => {
  const { host, open } = await made('MontserratStrippedDown.glyphs');
  for (const f of ['glyphs', 'glyphspackage', 'ufo']) assert.deepEqual((await host.run(`export ${f}`)).notes.filter((/** @type {string} */ n) => n.includes('import')), [NOTE], f);
  for (const f of ['zip', 'otf']) assert.ok(!(await host.run(`export ${f}`)).notes.some((/** @type {string} */ n) => n.includes('import')), f);
  assert.ok((await (await open()).run('export ufo')).notes.includes(NOTE));
});

test('an accepted export says it as well, to whoever accepts and in the chat', async () => {
  const { host } = await made('MontserratStrippedDown.glyphs');
  const held = await host.run('export glyphs --propose');
  assert.ok(!held.notes.includes(NOTE), 'nothing is built yet');
  const r = await host.run(`accept ${held.proposal}`);
  assert.deepEqual(r.notes, [NOTE]);
  assert.equal(decisionReply({ id: '$p1', why: 'Export', kind: 'export' }, 'accept', r), `I accepted $p1 (Export): exported ${r.exported}. ${NOTE}`);
  assert.equal(decisionReply({ id: '$p1', why: 'Export', kind: 'export' }, 'accept', { exported: 'A.otf' }), 'I accepted $p1 (Export): exported A.otf.');
});

test('an emptied record says nothing', async () => {
  const { host, open } = await made('MontserratStrippedDown.glyphs');
  await host.run('triage empty');
  await host.run('triage empty --permanently');
  assert.ok(!(await host.run('export ufo')).notes.includes(NOTE));
  assert.ok(!(await (await open()).run('export ufo')).notes.includes(NOTE));
  const t = tree(record());
  assert.equal(notesOf(t).length, 1);
  t.set('P.stemma/originals/emptied.json', new TextEncoder().encode('{"version":1,"ids":["01MB614T945YZDN4D3D5W7PMCY"]}'));
  assert.deepEqual(notesOf(t), []);
  const nested = new Map([['P.stemma/a/originals/emptied.json', new TextEncoder().encode('{"version":1,"ids":[]}')], ...t, ...[...tree(record(), '01MB614T945YZDN4D3D5W7PMCZ')].map(([p, d]) => /** @type {[string, Uint8Array]} */ ([p.replace('/', '/a/'), d])), ...[...tree(record(), '01MB614T945YZDN4D3D5W7PMCX')].map(([p, d]) => /** @type {[string, Uint8Array]} */ ([p.replace('originals/', 'originals/x/originals/'), d]))]);
  assert.deepEqual(notesOf(nested), [], 'only the project\'s own originals/ counts');
});

test('the tables of a compiled font have words, a package has a note, and UFO files are named', () => {
  assert.deepEqual(notesOf(tree(record({ from: { name: 'A.otf', sha256: null }, places: [left('GPOS'), left('GSUB'), left('Zapf')] }))),
    ['Keep A.otf: the import left out GPOS (kerning and mark positioning), GSUB (glyph substitution features), Zapf. triage lists all of it.']);
  assert.match(notesOf(tree(record({ from: { name: null, sha256: null } })))[0], /^Keep the font this project was made from: the import left out font note\. /);
  const ufo = (/** @type {string} */ file) => ({ kind: 'dropped', file, at: [] });
  assert.deepEqual(notesOf(tree(record({ from: null, places: [ufo('sources/A.ufo/lib.plist'), ufo('sources/A.ufo/lib.plist'), ufo('sources/A.ufo/fontinfo.plist')] }))),
    ['Keep the UFO files this project was made from: the import left out part of sources/A.ufo/lib.plist, sources/A.ufo/fontinfo.plist. triage lists all of it.']);
});

test('what is not a record of an import that left something out says nothing, whatever its shape', () => {
  const kept = { file: 'a.glif', sha256: 'a'.repeat(64), kept: true };
  for (const r of [record({ places: [] }), record({ files: [kept] }), record({ places: [{ kind: 'unread', file: 'A.glyphs', at: ['x'], was: 'y' }] }), record({ places: [{ kind: 'left-out' }] }), record({ version: 2 }), [], null, 'x']) assert.deepEqual(notesOf(tree(/** @type {any} */ (r))), []);
  assert.deepEqual(notesOf(new Map([['P.stemma/originals/01MB614T945YZDN4D3D5W7PMCY.json', new Uint8Array([123])]])), [], 'half a file');
});

test('a record from elsewhere cannot fill the message: one line, a length, five things and three fonts', () => {
  const [note] = notesOf(tree(record({ from: { name: `A\n${'b'.repeat(500)}`, sha256: null }, places: Array.from({ length: 9 }, () => left('c'.repeat(500))), morePlaces: 7 })));
  assert.ok(note.length < 600 && !note.includes('\n') && note.includes(`A ${'b'.repeat(78)}…`), note);
  assert.match(note, / and 11 more\. triage lists the first of them\.$/);
  assert.deepEqual(notesOf(tree(record({ places: [left(), left(' ')] }))), [], 'a place that says nothing');
  for (const morePlaces of [-3, 'x', null, 1.5]) assert.match(notesOf(tree(record({ morePlaces })))[0], / left out font note\. /);
  assert.match(notesOf(tree(record({ from: { name: 5 } })))[0], /the font this project was made from/);
  const many = new Map(['A', 'B', 'C', 'D', 'E'].flatMap((x) => [...tree(record({ from: { name: x, sha256: null } }), `01MB614T945YZDN4D3D5W7PMC${x}`)]));
  assert.equal(notesOf(many).length, 3);
});

test('a file with the bytes of the export is not written again, and the shell says so and not wrote', async () => {
  const { dir } = await made('Brackets.glyphs');
  const run = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, [join(REPO, 'bin/stemma.mjs'), 'P.stemma', ...args], { cwd: dir, encoding: 'utf8', input: '' });
  assert.match(run('--out', 'a', '-e', 'export ufo').stderr, /^wrote .*-ufo\.zip$/m);
  const [zip] = await readdir(join(dir, 'a'));
  await mkdir(join(dir, 'b'));
  await writeFile(join(dir, 'b', zip), await readFile(join(dir, 'a', zip)));
  await link(join(dir, 'b', zip), join(dir, 'b', 'other-name.zip')); // a write takes the name with a new file
  const again = run('--out', 'b', '-e', 'export ufo');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stderr, /-ufo\.zip is this export already, so it was left as it is$/m);
  assert.doesNotMatch(again.stderr, /wrote /);
  assert.equal((await stat(join(dir, 'b', zip))).nlink, 2);
  const edited = run('--out', 'b', '-e', 'export ufo', '-e', 'edit setWidth width=700 --glyph A', '-e', 'export ufo');
  assert.equal(edited.status, 1, 'it was never this project\'s own, so an edited export does not replace it');
  assert.equal((await stat(join(dir, 'b', zip))).nlink, 2);
});

test('two cases of one eval run that export the same file wrote it, and a later run into the same folder did not', async () => {
  const { dir } = await made('Brackets.glyphs');
  await mkdir(join(dir, 'P.stemma/eval/cases'), { recursive: true });
  for (const id of ['a', 'b']) await writeFile(join(dir, `P.stemma/eval/cases/${id}.json`), JSON.stringify({ id, calls: ['export ufo'], expect: [{ result: 'format', equals: 'ufo' }] })); // a font would hold the time it was built
  const run = () => spawnSync(process.execPath, [join(REPO, 'bin/stemma.mjs'), 'eval', 'P.stemma', '--out', 'out'], { cwd: dir, encoding: 'utf8', input: '' });
  const first = run(), second = run();
  assert.deepEqual([first.status, second.status], [0, 0], first.stderr + second.stderr);
  assert.equal(first.stderr.match(/^wrote /gm)?.length, 2);
  assert.doesNotMatch(first.stderr, /left as it is/);
  assert.equal(second.stderr.match(/left as it is$/gm)?.length, 2);
  assert.doesNotMatch(second.stderr, /^wrote /m);
});

test('an export right after the import, before its record is written, waits for it', async () => {
  const { files } = await setup({ rootFS: createMemoryFS() });
  await files.openGlyphs({ bytes: new Uint8Array(await readFile(join(FIXTURES, 'MontserratStrippedDown.glyphs'))), name: 'MontserratStrippedDown.glyphs' });
  assert.ok((await files.export({ format: 'ufo', caller: 'person', direct: true })).notes.includes(NOTE));
});
