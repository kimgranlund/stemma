// A font's files may use the names every JavaScript object has as the name of an entry: __proto__ too (#1277). An open and a save keep
// the entry, and a glyph of that name, which no font here can hold, is left out with one line and its file stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMemoryFS } from '../src/store/fs.js';
import { loadProject, saveProject } from '../src/store/project.js';
import { parsePlist } from '../src/formats/plist.js';
import { readGlyphs } from '../src/store/glyphsApp/readGlyphs.js';
import { richFont, LIGHT } from './support/problemKinds.js';

const ROOT = 'StemmaTest.stemma/';
const text = (/** @type {any} */ fs, /** @type {string} */ p) => new TextDecoder().decode(fs.files.get(p));
/** The three kinds of value an entry can have, as a plist writes them. */
const VALUES = ['<dict><key>x</key><integer>1</integer></dict>', '<string>hm</string>', '<integer>7</integer>'];
const keyOf = (/** @type {string} */ name) => `<key>${name}</key>`, KEY = keyOf('__proto__'), ORDINARY = '<key>banana</key>';

/** A font that has something in every dictionary of its files that a save writes. */
function fullFont() {
  const font = /** @type {any} */ (richFont());
  for (const m of font.masters) Object.assign(m, {
    kerning: { n: { o: -10 }, 'public.kern1.r': { o: -5 } }, groups: { 'public.kern1.r': ['n'] },
    ufo: { ...m.ufo, lib: { 'x.y': { deep: { deeper: 1 } }, 'public.postscriptNames': { n: 'n' } }, fontinfo: { openTypeNameRecords: [{ nameID: 9, platformID: 3, encodingID: 1, languageID: 1033, string: 'A' }] } },
  });
  const { n, nn } = font.glyphs;
  n.anatomy = { endings: [], strokes: [] };
  for (const l of Object.values(n.layers)) { l.lib = { 'x.y': { deep: 1 } }; l.treatments = [{ id: 't1', type: 'inkTrap', target: { node: 'n3' }, params: { depth: 20 } }]; }
  for (const l of Object.values(nn.layers)) l.components[0].values = { Height: 50 };
  return font;
}

/** Where in a font a table inherits from another. @param {unknown} v @param {string[]} [at] @returns {string[]} */
const odd = (v, at = []) => (v === null || typeof v !== 'object' || ArrayBuffer.isView(v) ? [] : [
  ...([Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(v)) ? [] : [at.join('/')]),
  ...Object.entries(v).flatMap(([k, x]) => odd(x, [...at, k])),
]);
/** The two names that a table answers to in different ways: one sets what it inherits from, the other is found there. */
const NAMES = ['__proto__', 'constructor'];
/** A copy without its entries of those names, nor a table that holds nothing else. @param {any} v @returns {any} */
const plain = (v) => {
  if (Array.isArray(v)) return v.map(plain);
  if (!v || typeof v !== 'object') return v;
  const onlyIt = (/** @type {unknown} */ x) => x !== null && typeof x === 'object' && NAMES.includes(Object.keys(x).join());
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => !NAMES.includes(k) && !onlyIt(x)).map(([k, x]) => [k, plain(x)]));
};

for (const NAME of NAMES) test(`an entry called ${NAME} in any dictionary of a project is kept by an open and a save, or said (#1277)`, async () => {
  const key = keyOf(NAME);
  const fs = createMemoryFS();
  await saveProject(fs, fullFont());
  const files = new Map(fs.files), load = async (/** @type {any} */ over) => { const at = createMemoryFS(); for (const [p, d] of over) at.files.set(p, d); return { at, ...(await loadProject(at)) }; };
  const was = plain((await load(files)).font);
  let tried = 0;
  /** @type {string[]} */
  const wrong = [];
  for (const p of files.keys()) {
    if (!/\.(plist|glif|designspace)$/.test(p)) continue;
    const whole = text(fs, p), places = [...whole.matchAll(/<dict>/g)].map((m) => m.index + m[0].length);
    for (const [i, at] of places.entries()) for (const value of VALUES) {
      const name = `${p.slice(ROOT.length)} dictionary ${i + 1} ${value}`;
      tried++;
      const withKey = (/** @type {string} */ key) => load(new Map([...files, [p, new TextEncoder().encode(whole.slice(0, at) + key + value + whole.slice(at))]]));
      const { at: disk, font, report } = await withKey(key);
      const changed = odd(font);
      if (changed.length) wrong.push(`${name}: another prototype at ${changed}`);
      try { assert.deepEqual(plain(font), was); } catch (e) { wrong.push(`${name}: another font: ${String(/** @type {any} */ (e).message).slice(0, 600)}`); }
      await saveProject(disk, font);
      const isKept = text(disk, p).includes(key), isSaid = report.problems.some((/** @type {any} */ x) => x.problem.includes(NAME));
      if (isKept || isSaid) continue;
      // Where a save keeps no entry it does not know, this name is no other.
      const other = await withKey(ORDINARY);
      await saveProject(other.at, other.font);
      if (text(other.at, p).includes(ORDINARY)) wrong.push(`${name}: neither kept nor said`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(tried > 90, `${tried} tried`);
});

const LISTS = ['glyphs', 'glyphs.wght500', 'glyphs.com.stemma.smart.1'].map((folder) => `${ROOT}${LIGHT}${folder}`);
const ROW = `${KEY}<string>odd.glif</string>`, ODD = '<?xml version="1.0"?>\n<glyph name="__proto__" format="2"><!-- mine --><advance width="7"/></glyph>\n';

test('a glyph called __proto__ in a UFO is left out with one line at every open, and its files and rows stay over two saves (#1277)', async () => {
  const fs = createMemoryFS();
  await saveProject(fs, fullFont());
  for (const dir of LISTS) {
    fs.files.set(`${dir}/odd.glif`, new TextEncoder().encode(ODD));
    fs.files.set(`${dir}/contents.plist`, new TextEncoder().encode(text(fs, `${dir}/contents.plist`).replace('<dict>', `<dict>${ROW}`)));
  }
  for (let i = 0; i < 3; i++) {
    const { font, report } = await loadProject(fs);
    assert.deepEqual([Object.keys(font.glyphs), Object.getPrototypeOf(font.glyphs) === Object.prototype], [['n', 'o', 'v', 'nn', ...(i === 2 ? ['odd'] : [])], true]);
    const said = report.problems.filter((/** @type {any} */ p) => /__proto__|odd\.glif/.test(JSON.stringify(p)));
    assert.equal(said.length, 1, JSON.stringify(said));
    assert.match(said[0].problem, /^lists a glyph called __proto__, as 2 other lists do\. Stemma cannot hold a glyph of that name, so it was left out\. To use it, give it another name/);
    assert.deepEqual([said[0].altered, said[0].places.map((/** @type {any} */ p) => p.file).sort()], [undefined, LISTS.map((dir) => `${dir.slice(ROOT.length)}/contents.plist`).sort()]);
    // A new glyph that would take the file's name gets another.
    if (i === 1) font.glyphs.odd = { ...structuredClone(font.glyphs.o), name: 'odd', id: 'g-odd' };
    if (i === 2) delete font.glyphs.odd;
    const r = await saveProject(fs, font);
    assert.ok(!r.removed.some((/** @type {string} */ p) => LISTS.includes(p.replace(/\/odd\.glif$/, ''))), String(r.removed));
    for (const dir of LISTS) {
      assert.equal(text(fs, `${dir}/odd.glif`), ODD);
      assert.match(text(fs, `${dir}/contents.plist`), /<key>__proto__<\/key>\s*<string>odd\.glif<\/string>/);
    }
    assert.ok(![...fs.files.keys()].some((p) => p.includes('/originals/') && p.endsWith('odd.glif')));
  }
});

test('a .glyphs file with the name in its kerning, its groups and its glyphs opens: the first two are kept, the glyph is said (#1277)', () => {
  const layer = (/** @type {number} */ w) => `layers = ({layerId = m1; width = ${w};});`;
  const file = (/** @type {string} */ odd) => `{.formatVersion = 3; familyName = T; fontMaster = ({id = m1; name = Regular;}); unitsPerEm = 1000; glyphs = ({glyphname = n; kernRight = __proto__; ${layer(500)}}, ${odd}{glyphname = o; ${layer(510)}}); kerningLTR = {m1 = {__proto__ = {o = -20; __proto__ = -30;}; n = {__proto__ = -5;};};};}`;
  const { tree, report } = readGlyphs(file(`{glyphname = __proto__; ${layer(1)}}, `)), plainly = readGlyphs(file(''));
  const at = (/** @type {string} */ name) => parsePlist(String([...tree].find(([p]) => p.endsWith(name))?.[1]));
  assert.equal(JSON.stringify(at('/kerning.plist')), '{"__proto__":{"o":-20,"__proto__":-30},"n":{"__proto__":-5}}');
  assert.deepEqual(at('/groups.plist'), { 'public.kern1.__proto__': ['n'] });
  assert.deepEqual([...tree], [...plainly.tree]);
  assert.deepEqual([report.unreadable.map((/** @type {any} */ p) => p.problem), plainly.report.unreadable], [['has a glyph called __proto__. Stemma cannot hold a glyph of that name, so it was left out. To use it, give it another name in the app that made the .glyphs file, and open the file again'], []]);
});

test('a smart part whose axis is called constructor has a place only on the layers that give it one (#1277)', () => {
  const layers = (/** @type {string} */ axis) => `{glyphname = part; partsSettings = ({name = ${axis}; bottomValue = 0; topValue = 100;}); layers = ({layerId = m1; width = 500;}, {layerId = s; associatedMasterId = m1; width = 500; partSelection = {};}, {layerId = u; associatedMasterId = m1; width = 500; partSelection = {${axis} = 2;};});}`;
  const read = (/** @type {string} */ axis) => [...readGlyphs(`{.formatVersion = 3; familyName = T; fontMaster = ({id = m1; name = Regular;}); unitsPerEm = 1000; glyphs = (${layers(axis)});}`).tree].map(([p, x]) => [p, String(x).replaceAll(axis, 'Axis')]);
  assert.deepEqual(read('constructor'), read('Height'));
});
