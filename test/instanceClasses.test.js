// The weight and width class of a .glyphs file's instances, and an empty fsType, through an import, a save, an edit and an export (#1334).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { parseOpenStep } from '../src/store/glyphsApp/openstep.js';
import { readGlyphs } from '../src/store/glyphsApp/readGlyphs.js';
import { classLib, classesOfInstance } from '../src/store/glyphsApp/instanceClasses.js';
import { paramsFromInfo } from '../src/store/glyphsApp/customParams.js';
import { createProjectStore } from '../src/store/store.js';
import { createMemoryFS } from '../src/store/fs.js';
import { unzipTree } from '../src/store/zip.js';
import { setup } from './support/files.js';

const text = await readFile(fileURLToPath(new URL('./fixtures/glyphs/MontserratStrippedDown.glyphs', import.meta.url)), 'utf8');
const bytes = (/** @type {string} */ t) => new TextEncoder().encode(t);
/** The classes of each instance, as the file writes them. @param {any} doc */
const classes = (doc) => doc.instances.map((/** @type {any} */ i) => [i.name, i.weightClass, i.widthClass, (i.customParameters ?? []).filter((/** @type {any} */ p) => /^w\w+Class$/.test(p.name)).map((/** @type {any} */ p) => [p.name, p.value])]);
/** @param {string} from @param {(s: any) => unknown} [change] what is done between the import and the export */
async function through(from, change = () => {}) {
  const s = await setup({});
  await s.files.openGlyphs({ bytes: bytes(from), name: 'M.glyphs' });
  await change(s);
  const r = await s.files.export({ format: 'glyphs', caller: 'person', direct: true });
  const out = new TextDecoder().decode(/** @type {any} */ (s.downloads.at(-1)).bytes);
  return { r, out, doc: parseOpenStep(out) };
}

const given = parseOpenStep(text);

test('a .glyphs file keeps the class of every instance through an import and an export, names and numbers', async () => {
  assert.equal(classes(given).filter((/** @type {any} */ c) => c[1] || c[3].length).length, 16, 'the fixture has classes to lose');
  const { doc, out } = await through(text);
  assert.deepEqual(classes(doc), classes(given));
  // And once more, from the file that came out.
  assert.deepEqual(classes((await through(out)).doc), classes(given));
});

test('width classes, a class as a number, one with half a unit and one with a zero before it go through as written', async () => {
  const more = text.replace('weightClass = Thin;', 'weightClass = 250;\nwidthClass = "Semi Expanded";').replace('name = weightClass;\nvalue = 275;', 'name = widthClass;\nvalue = "087.5";');
  assert.notEqual(more, text);
  const { doc } = await through(more);
  assert.deepEqual(classes(doc), classes(parseOpenStep(more)));
  assert.deepEqual(classes(doc)[0].slice(1, 3), ['250', 'Semi Expanded']);
});

test('the classes are still there after a save, and on an instance that was moved', async () => {
  const { doc } = await through(text, async (s) => {
    const inst = s.session.font.designspace.instances[1];
    s.session.tools.edit([{ op: 'setInstance', args: { instance: inst.id, location: { wght: 350 } } }], { by: 'person', why: 'move it' });
    assert.equal(s.session.font.designspace.instances[1].src, undefined, 'the instance is written anew');
    await s.files.save();
    const again = await createProjectStore(createMemoryFS(s.rootFS.files), { locks: null }).load({ projectId: s.session.font.project.manifest.id });
    assert.ok(again.font.designspace.instances[1].extra.some((/** @type {string} */ x) => /com\.schriftgestaltung\.weight</.test(x)));
  });
  assert.deepEqual(classes(doc), classes(given));
});

test('an empty fsType stays empty, and Glyphs\' own default is still left out', async () => {
  const of = (/** @type {any} */ doc) => [doc, ...doc.fontMaster].flatMap((o) => (o.customParameters ?? []).filter((/** @type {any} */ p) => p.name === 'fsType').map((/** @type {any} */ p) => p.value));
  assert.deepEqual(of(given), [[]]);
  const { doc } = await through(text);
  assert.ok(of(doc).length > 0 && of(doc).every((v) => Array.isArray(v) && !v.length));
  assert.deepEqual(paramsFromInfo({ openTypeOS2Type: [3], openTypeOS2Panose: [] }), []);
});

test('what does not come in is named: a class that is off or no name, an instance that is off, automatic classes and prefixes', async () => {
  const off = text.replace('name = weightClass;\nvalue = 275;', 'disabled = 1;\nname = weightClass;\nvalue = 275;').replace('weightClass = Light;', 'weightClass = Light;\nexports = 0;');
  const { notImported } = readGlyphs(off, { fileName: 'M.glyphs' }).report;
  for (const what of ['instance custom parameter weightClass', 'instances that are off', 'automatic classes (kept as their last generated code)', 'automatic prefixes (kept as their last generated code)']) assert.equal(notImported[what], 1, what);
  assert.equal(notImported['instance custom parameter Filter'], 17, 'what an instance that is off has is not named again');
  assert.ok(!Object.keys(readGlyphs(text, { fileName: 'M.glyphs' }).report.notImported).some((k) => /weightClass|that are off/.test(k)));
  assert.match((await through(off)).r.notes.join(' '), /and 20 more/);
  assert.equal(classLib({ customParameters: [{ name: 'weightClass', value: { a: 1 } }] }), null);
  assert.equal(classLib({}), null);
});

test('an instance with no lib, a lib of another app or one that cannot be read has no class', () => {
  const none = { fields: {}, customParameters: [] };
  assert.deepEqual(classesOfInstance(undefined), none);
  assert.deepEqual(classesOfInstance(['<kerning/>']), none);
  assert.deepEqual(classesOfInstance(['<lib><dict><key>other</key><string>x</string></dict></lib>']), none);
  assert.deepEqual(classesOfInstance(['<lib><dict><key>com.schriftgestaltung.weight']), none);
  assert.deepEqual(classesOfInstance(['<lib><dict><key>com.schriftgestaltung.customParameters</key><array><string>weightClass</string><array><string>Filter</string><string>a</string></array></array></dict></lib>']), none);
});
