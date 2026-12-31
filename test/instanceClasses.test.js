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
const NUMBERS = /** @type {Record<string, string>} */ ({ Thin: '100', ExtraLight: '200', Light: '300', Medium: '500', SemiBold: '600', Bold: '700', ExtraBold: '800', Black: '900' });
/** The same with each name as its number, and the parameter's number where there is one, as format 3 has it. @param {any} doc */
const numbered = (doc) => classes(doc).map(([name, weight, width, params]) => [name, params[0]?.[1] ?? NUMBERS[weight] ?? weight, width, params]);

test('a .glyphs file keeps the class of every instance through an import and an export, a name as the number format 3 has for it', async () => {
  assert.equal(classes(given).filter((/** @type {any} */ c) => c[1] || c[3].length).length, 16, 'the fixture has classes to lose');
  const { doc, out } = await through(text);
  assert.match(out, /\.formatVersion = 3;/);
  assert.deepEqual(classes(doc)[1], ['ExtraLight', '275', undefined, [['weightClass', '275']]], 'the exact class, not the name\'s 200');
  for (const i of doc.instances) assert.deepEqual(Object.keys(i), Object.keys(i).sort());
  assert.deepEqual(classes(doc), numbered(given));
  // And once more, from the file that came out.
  assert.deepEqual(classes((await through(out)).doc), numbered(given));
});

test('width classes, a class as a number, one with half a unit and one with a zero before it go through as written', async () => {
  const more = text.replace('weightClass = Thin;', 'weightClass = 250;\nwidthClass = "Semi Expanded";').replace('name = weightClass;\nvalue = 275;', 'name = widthClass;\nvalue = "087.5";');
  assert.notEqual(more, text);
  const { doc } = await through(more);
  assert.deepEqual(classes(doc).map((/** @type {any} */ c) => c[3]), classes(parseOpenStep(more)).map((/** @type {any} */ c) => c[3]));
  assert.deepEqual(classes(doc)[0].slice(1, 3), ['250', '6']);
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
  assert.deepEqual(classes(doc), numbered(given));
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
  // A number stays one in the lib, and what is no number a name.
  assert.deepEqual(classLib({ weightClass: '250', widthClass: 'Infinity', customParameters: [{ name: 'weightClass', value: '275' }] }), { 'com.schriftgestaltung.weight': 250, 'com.schriftgestaltung.width': 'Infinity', 'com.schriftgestaltung.customParameters': [['weightClass', 275]] });
  const setting = text.replace('weightClass = Light;', 'type = variable;\nweightClass = Light;');
  assert.equal(readGlyphs(setting, { fileName: 'M.glyphs' }).report.notImported['variable font setting weightClass'], 1);
  const lists = readGlyphs(text.replace('weightClass = Light;', 'weightClass = (1,2);\nwidthClass = (3);'), { fileName: 'M.glyphs' }).report.notImported;
  assert.deepEqual(['weightClass', 'widthClass'].map((f) => lists[`instance ${f} that is no name or number`]), [1, 1]);
  assert.equal(readGlyphs(setting.replace('type = variable;', 'type = variable;\nwidthClass = Condensed;'), { fileName: 'M.glyphs' }).report.notImported['variable font setting widthClass'], 1);
  const settingOff = text.replace('weightClass = Light;', 'type = variable;\nactive = 0;\nweightClass = Light;'), said = readGlyphs(settingOff, { fileName: 'M.glyphs' }).report.notImported;
  assert.deepEqual([said['variable font settings that are off'], said['variable font setting weightClass'], said['instances that are off']], [1, undefined, undefined]);
});

test('an instance with no lib, a lib of another app or one that cannot be read has no class', () => {
  const none = { fields: {}, customParameters: [], left: [] };
  assert.deepEqual(classesOfInstance(undefined), none);
  assert.deepEqual(classesOfInstance(['<kerning/>']), none);
  assert.deepEqual(classesOfInstance(['<lib><dict><key>other</key><string>x</string></dict></lib>']), none);
  assert.deepEqual(classesOfInstance(['<lib><dict><key>com.schriftgestaltung.weight']), none);
  assert.deepEqual(classesOfInstance(['<lib><dict><key>com.schriftgestaltung.customParameters</key><array><string>weightClass</string><array><string>Filter</string><string>a</string></array></array></dict></lib>']), none);
});

test('a class from a designspace of another app is written where the file can hold it, and else left out by name', async () => {
  const lib = (/** @type {string} */ v) => [`<lib><dict><key>com.schriftgestaltung.weight</key>${v}<key>com.schriftgestaltung.customParameters</key><array><array><string>weightClass</string>${v}</array></array></dict></lib>`];
  const at = (/** @type {'weight' | 'width'} */ of, /** @type {string} */ v) => classesOfInstance([`<lib><dict><key>com.schriftgestaltung.${of}</key>${v}</dict></lib>`]);
  for (const [v, field, param] of /** @type {[string, number, unknown][]} */ ([['<real>600</real>', 600, 600], ['<integer>250</integer>', 250, 250], ['<string>Semi Bold</string>', 600, 'Semi Bold']])) {
    assert.deepEqual(classesOfInstance(lib(v)), { fields: { weightClass: field }, customParameters: [{ name: 'weightClass', value: param }], left: [] }, v);
  }
  for (const v of ['<real>nan</real>', '<integer>abc</integer>', '<real>1e999</real>']) assert.deepEqual([classesOfInstance(lib(v)).fields, classesOfInstance(lib(v)).customParameters, classesOfInstance(lib(v)).left.length], [{}, [], 2], v);
  for (const v of ['<string>Chunky</string>', '<real>250.5</real>', '<integer>-1</integer>', '<integer>70000</integer>', '<array/>']) assert.deepEqual([at('weight', v).fields, at('weight', v).left.length], [{}, 1], v);
  const width = (/** @type {string} */ v) => classesOfInstance([`<lib><dict><key>com.schriftgestaltung.width</key><string>${v}</string></dict></lib>`]).fields;
  assert.deepEqual([width('Medium'), width('Medium (normal)'), width('Semi Expanded')], [{ widthClass: 5 }, { widthClass: 5 }, { widthClass: 6 }]);
  const named = (/** @type {'weight' | 'width'} */ of, /** @type {string[]} */ names) => names.map((n) => Object.values(at(of, `<string>${n}</string>`).fields)[0]);
  assert.deepEqual(named('weight', ['Thin', 'ExtraLight', 'UltraLight', 'Light', 'Normal', 'Regular', 'Medium', 'DemiBold', 'SemiBold', 'Bold', 'UltraBold', 'ExtraBold', 'Black', 'Heavy']), [100, 200, 200, 300, 400, 400, 500, 600, 600, 700, 800, 800, 900, 900]);
  assert.deepEqual(named('width', ['Ultra Condensed', 'Extra Condensed', 'Condensed', 'SemiCondensed', 'Medium (normal)', 'Semi Expanded', 'Expanded', 'Extra Expanded', 'Ultra Expanded']), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(named('weight', ['250.0', '0250', '65535', '0', '65536']), [250, 250, 65535, 0, undefined]);
  assert.deepEqual(at('weight', '<array><string>Bold</string></array>'), { fields: {}, customParameters: [], left: ['weightClass ["Bold"]'] });
  // A parameter that is no class is named too, and one that is a name leaves the field to the field, as the import reads them.
  const both = (/** @type {string} */ v) => classesOfInstance([`<lib><dict><key>com.schriftgestaltung.weight</key><string>Bold</string><key>com.schriftgestaltung.customParameters</key><array><array><string>weightClass</string>${v}</array></array></dict></lib>`]);
  for (const [v, said] of [['<real>nan</real>', '"NaN"'], ['<real>1e+21</real>', '"1e+21"'], ['<true/>', 'true'], ['<integer>-5</integer>', '"-5"']]) assert.deepEqual(both(v), { fields: { weightClass: 700 }, customParameters: [], left: [`weightClass ${said}`] }, v);
  for (const v of ['70000', '-5', '']) assert.deepEqual(both(`<string>${v}</string>`), { fields: { weightClass: 700 }, customParameters: [], left: [`weightClass "${v}"`] }, v);
  for (const [v, value, field] of /** @type {[string, unknown, number][]} */ ([['<real>712.5</real>', 712.5, 712], ['<string>650</string>', '650', 650], ['<string>Light</string>', 'Light', 700]])) assert.deepEqual(both(v), { fields: { weightClass: field }, customParameters: [{ name: 'weightClass', value }], left: [] }, v);
  assert.deepEqual(both('<integer>720</integer></array><array><string>weightClass</string><integer>740</integer>').fields, { weightClass: 720 }, 'the first of two');
  const wide = (/** @type {number} */ v) => classesOfInstance([`<lib><dict><key>com.schriftgestaltung.width</key><string>Condensed</string><key>com.schriftgestaltung.customParameters</key><array><array><string>widthClass</string><integer>${v}</integer></array></array></dict></lib>`]).fields.widthClass;
  assert.deepEqual([0, 1, 9, 12].map(wide), [3, 1, 9, 3], 'a width class goes from 1 to 9');
  // The export goes through, and says it.
  const { r, doc } = await through(text, (s) => {
    const [at, bytesOf] = [...s.rootFS.files].find(([p]) => p.endsWith('.designspace')), was = new TextDecoder().decode(bytesOf), now = was.replace('<string>SemiBold</string>', '<real>nan</real>');
    assert.notEqual(now, was);
    s.rootFS.files.set(at, bytes(now));
  });
  assert.deepEqual(classes(doc)[5], ['SemiBold', undefined, undefined, []]);
  assert.match(r.written.join(' '), /The instance .+ loses a class that is no number a \.glyphs file can hold: weightClass "NaN"\./);
});

test('the names of weight and width classes still place an axis in user space', async () => {
  const two = await readFile(fileURLToPath(new URL('./fixtures/glyphs/InstanceFamilyName-G3.glyphs', import.meta.url)), 'utf8');
  const axis = (/** @type {string} */ from) => /<axis [^>]*>/.exec(String([...readGlyphs(from, { fileName: 'M.glyphs' }).tree].find(([p]) => p.endsWith('.designspace'))?.[1]))?.[0] ?? '';
  assert.match(axis(two.replace(/weightClass = 100;/g, 'weightClass = Light;').replace(/weightClass = 900;/g, 'weightClass = "Extra Bold";')), /minimum="300" maximum="800"/);
  assert.match(axis(two.replace(/tag = wght;/, 'tag = wdth;').replace(/weightClass = 100;/g, 'widthClass = Condensed;').replace(/weightClass = 900;/g, 'widthClass = "Extra Expanded";')), /minimum="75" maximum="150"/);
});
