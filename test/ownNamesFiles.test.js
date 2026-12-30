// A font's files may use the names every JavaScript object has as the name of an entry: __proto__ too (#1277). An open and a save keep
// the entry, and a glyph of that name, which no font here can hold, is left out with one line and its file stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMemoryFS } from '../src/store/fs.js';
import { loadProject, saveProject } from '../src/store/project.js';
import { readSources } from '../src/store/ufo.js';
import { nameAxes } from '../src/store/axisNames.js';
import { parseXML } from '../src/formats/xml.js';
import { unlistedGlyphFiles } from '../src/store/glyphFiles.js';
import { setup } from './support/files.js';
import { parsePlist } from '../src/formats/plist.js';
import { readGlyphs } from '../src/store/glyphsApp/readGlyphs.js';
import { writeGlyphs } from '../src/store/glyphsApp/writeGlyphs.js';
import { expandKerning } from '../src/store/glyphsApp/brackets.js';
import { registry } from '../src/kernel/index.js';
import { PLIST, richFont, withLayer } from './support/problemKinds.js';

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
      const isSaid = report.problems.some((/** @type {any} */ x) => x.problem.includes(NAME));
      if (isSaid) continue;
      // The file as a save writes it with an ordinary name there, but for the order of the lines: kept with its value, or left out where a save keeps no entry it does not know.
      const other = await withKey(ORDINARY);
      await saveProject(other.at, other.font);
      const lines = (/** @type {any} */ at) => text(at, p).replaceAll(key, ORDINARY).split('\n').sort();
      try { assert.deepEqual(lines(disk), lines(other.at)); } catch { wrong.push(`${name}: neither kept nor said`); }
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(tried > 90, `${tried} tried`);
});

const ROW = `${KEY}<string>odd.glif</string>`, ODD = '<?xml version="1.0"?>\n<glyph name="__proto__" format="2"><!-- mine --><advance width="7"/></glyph>\n';

test('a glyph called __proto__ in a UFO is left out with one line at every open, and its files, rows and place in the order stay over every save (#1277)', async () => {
  const first = setup({ font: fullFont() });
  await first.run('save');
  const fs = first.rootFS, whole = (/** @type {string} */ end) => String([...fs.files.keys()].find((p) => p.endsWith(end)));
  const lists = ['glyphs', 'glyphs.wght500', 'glyphs.com.stemma.smart.1'].map((folder) => whole(`-Light.ufo/${folder}/contents.plist`)), libs = ['Light', 'Medium', 'Bold'].map((m) => whole(`-${m}.ufo/lib.plist`));
  const change = (/** @type {string} */ p, /** @type {string} */ from, /** @type {string} */ to) => { assert.ok(text(fs, p).includes(from), p); fs.files.set(p, new TextEncoder().encode(text(fs, p).replace(from, to))); };
  for (const p of lists) { fs.files.set(p.replace('contents.plist', 'odd.glif'), new TextEncoder().encode(ODD)); change(p, '<dict>', `<dict>${ROW}`); }
  for (const p of libs) change(p, '<string>o</string>', '<string>o</string><string>__proto__</string>');
  /** Each edit, and the glyph the name then comes after. @type {[any[], string][]} */
  const edits = [
    [[], 'o'],
    [[{ op: 'setWidth', glyph: 'n', args: { width: 640 } }], 'o'],
    [[{ op: 'createGlyph', args: { glyph: 'odd' } }], 'o'], // would take the file's name
    [[{ op: 'deleteGlyph', args: { glyph: 'odd' } }], 'o'],
    [[{ op: 'renameGlyph', args: { glyph: 'o', to: 'oo' } }], 'oo'],
    [[{ op: 'renameGlyph', args: { glyph: 'v', to: 'w' } }], 'oo'],
    [[{ op: 'deleteGlyph', args: { glyph: 'nn' } }, { op: 'deleteGlyph', args: { glyph: 'n' } }], 'oo'], // the only one with a smart and an intermediate layer
    [[], 'oo'],
  ];
  for (const [steps, after] of edits) {
    const s = setup({ font: fullFont(), rootFS: fs, remember: true });
    const opened = await s.run(`open "${(await s.run('projects'))[0].name}"`);
    assert.ok(!Object.keys(s.session.font.glyphs).includes('__proto__') && Object.getPrototypeOf(s.session.font.glyphs) === Object.prototype);
    const said = opened.problems.filter((/** @type {any} */ p) => /__proto__|odd\.glif/.test(JSON.stringify(p)));
    assert.equal(said.length, 1, JSON.stringify(said));
    assert.match(said[0].file, /-Light\.ufo\/glyphs\/contents\.plist$/);
    assert.match(said[0].problem, /^lists a glyph called __proto__, as 2 other lists do\. Stemma cannot hold a glyph of that name, so it was left out\. To use it, give it another name/);
    assert.equal((await s.run('triage')).problems, 0, 'a save would lose nothing');
    if (steps.length) { const r = s.session.tools.edit(steps, { why: 'x' }); assert.ok(r.applied, JSON.stringify(r)); }
    const saved = await s.run('save');
    assert.equal(saved.kept, undefined, saved.notice);
    for (const p of lists) {
      assert.equal(text(fs, p.replace('contents.plist', 'odd.glif')), ODD);
      assert.match(text(fs, p), /<key>__proto__<\/key>\s*<string>odd\.glif<\/string>/);
    }
    // A deleted glyph's row leaves a list that stays, or its layer would come back at the next open.
    if (steps.some((step) => step.args.glyph === 'nn')) for (const p of lists.slice(1)) assert.deepEqual(Object.keys(parsePlist(text(fs, p))), ['__proto__']);
    for (const p of libs) { const order = parsePlist(text(fs, p))['public.glyphOrder']; assert.deepEqual([order.filter((/** @type {string} */ n) => n === '__proto__').length, order[order.indexOf('__proto__') - 1]], [1, after]); }
    assert.ok(![...fs.files.keys()].some((p) => p.includes('/originals/')), 'nothing is lost, so no original is kept');
  }
});

test('a smart layer kept for a glyph called __proto__ is the one its list is in, whatever the number in its name (#1277)', async () => {
  const first = setup({ font: richFont() });
  await first.run('save');
  const fs = first.rootFS, dir = String([...fs.files.keys()].find((p) => p.endsWith('-Bold.ufo/metainfo.plist'))).replace('metainfo.plist', '');
  const name = 'com.stemma.smart.5000000000', layers = () => parsePlist(text(fs, `${dir}layercontents.plist`)).map((/** @type {string[]} */ row) => row[0]);
  fs.files.set(`${dir}layercontents.plist`, new TextEncoder().encode(withLayer(text(fs, `${dir}layercontents.plist`), name)));
  fs.files.set(`${dir}glyphs.${name}/contents.plist`, new TextEncoder().encode(PLIST(ROW)));
  fs.files.set(`${dir}glyphs.${name}/odd.glif`, new TextEncoder().encode(ODD));
  const was = layers();
  for (const width of [610, 620]) {
    const s = setup({ font: richFont(), rootFS: fs });
    await s.run(`open "${(await s.run('projects'))[0].name}"`);
    s.session.tools.edit([{ op: 'setWidth', glyph: 'n', args: { width } }], { why: 'x' });
    assert.equal((await s.run('save')).kept, undefined);
    assert.deepEqual(layers(), was);
    assert.match(text(fs, `${dir}glyphs.${name}/contents.plist`), /__proto__/);
  }
});

test('the line for a glyph called __proto__ names each list, a master\'s own first (#1277)', () => {
  const file = (/** @type {string} */ folder) => `sources/A.ufo/${folder}/contents.plist`;
  const [said, ...more] = unlistedGlyphFiles(new Map([file('glyphs.mid'), file('glyphs')].flatMap((p) => [[p, PLIST(ROW)], [p.replace('contents.plist', 'odd.glif'), ODD]])), { masters: ['sources/A.ufo'], layers: ['sources/A.ufo/glyphs.mid'] });
  assert.deepEqual(more, []);
  assert.match(said.problem, /^lists a glyph called __proto__, as 1 other list does\. /);
  assert.deepEqual([said.file, said.places], [file('glyphs'), ['glyphs', 'glyphs.mid'].map((f) => ({ kind: 'left-out', file: file(f), at: ['__proto__'], was: 'odd.glif' }))]);
});

test('a .glyphs file with the name in its kerning, its groups and its glyphs opens: the first two are kept, the glyph is said (#1277)', () => {
  const layer = (/** @type {number} */ w) => `layers = ({layerId = m1; width = ${w};});`;
  const file = (/** @type {string} */ odd) => `{.formatVersion = 3; familyName = T; fontMaster = ({id = m1; name = Regular;}); unitsPerEm = 1000; glyphs = ({glyphname = n; kernRight = __proto__; ${layer(500)}}, ${odd}{glyphname = o; ${layer(510)}}); kerningLTR = {m1 = {__proto__ = {o = -20; __proto__ = -30;}; n = {__proto__ = -5;};};};}`;
  const { tree, report } = readGlyphs(file(`{glyphname = __proto__; ${layer(1)}}, `)), plainly = readGlyphs(file(''));
  const at = (/** @type {string} */ name) => parsePlist(String([...tree].find(([p]) => p.endsWith(name))?.[1]));
  assert.equal(JSON.stringify(at('/kerning.plist')), '{"__proto__":{"o":-20,"__proto__":-30},"n":{"__proto__":-5}}');
  assert.deepEqual(at('/groups.plist'), { 'public.kern1.__proto__': ['n'] });
  assert.deepEqual([...tree], [...plainly.tree]);
  assert.deepEqual([report.unreadable.map((/** @type {any} */ p) => [p.altered, p.problem]), plainly.report.unreadable], [[[true, 'has a glyph called __proto__. Stemma cannot hold a glyph of that name, so it was left out. To use it, give it another name in the app that made the .glyphs file, and open the file again']], []]);
});

test('a font with such a glyph, kerning row, master and axis opens, saves and opens again with nothing lost or unsaid (#1277)', async () => {
  for (const NAME of [...NAMES, 'toString']) {
    const first = setup({ font: fullFont() });
    await first.run('save');
    const fs = first.rootFS, ds = String([...fs.files.keys()].find((p) => p.endsWith('.designspace')));
    const change = (/** @type {string} */ p, /** @type {(text: string) => string} */ how) => { const was = text(fs, p), is = how(was); assert.notEqual(is, was, p); fs.files.set(p, new TextEncoder().encode(is)); };
    // The tag, the axis's name, the master's name, a kerning row, and a glyph where a font can hold one.
    change(ds, (t) => t.replace('tag="wght"', `tag="${NAME}"`).replaceAll('name="Weight"', `name="${NAME}"`).replaceAll('stylename="Light"', `stylename="${NAME}"`).replaceAll('name="Light"', `name="${NAME}"`));
    for (const p of [...fs.files.keys()].filter((x) => x.endsWith('-Light.ufo/kerning.plist'))) change(p, (t) => t.replace('<dict>', `<dict>${keyOf(NAME)}<dict><key>o</key><integer>-30</integer></dict>`));
    for (const p of [...fs.files.keys()].filter((x) => /-Light\.ufo\/fontinfo\.plist$/.test(x))) if (text(fs, p).includes('<string>Light</string>')) change(p, (t) => t.replaceAll('<string>Light</string>', `<string>${NAME}</string>`));
    if (NAME !== '__proto__') for (const p of [...fs.files.keys()].filter((x) => x.endsWith('/glyphs/contents.plist'))) { change(p, (t) => t.replace('<key>v</key>', keyOf(NAME))); const glif = p.replace('contents.plist', 'v.glif'); change(glif, (t) => t.replace('name="v"', `name="${NAME}"`)); }
    if (NAME !== '__proto__') for (const p of [...fs.files.keys()].filter((x) => x.endsWith('.ufo/lib.plist'))) change(p, (t) => t.replace('<string>v</string>', `<string>${NAME}</string>`));
    const look = (/** @type {any} */ font) => ({
      axes: font.designspace.axes.map((/** @type {any} */ a) => [a.tag, a.name]), masters: font.masters.map((/** @type {any} */ m) => [m.name, Object.entries(m.location)]),
      row: Object.getOwnPropertyDescriptor(font.masters[0].kerning, NAME)?.value, glyph: Object.hasOwn(font.glyphs, NAME),
    });
    const wanted = { axes: [['XTAG', NAME]], masters: [[NAME, [['XTAG', 300]]], ['Medium', [['XTAG', 500]]], ['Bold', [['XTAG', 700]]]], row: { o: -30 }, glyph: NAME !== '__proto__' };
    for (const turn of [1, 2, 3]) {
      const s = setup({ font: fullFont(), rootFS: fs, remember: true });
      const opened = await s.run(`open "${(await s.run('projects'))[0].name}"`), tag = s.session.font.designspace.axes[0].tag;
      assert.deepEqual(look(s.session.font), JSON.parse(JSON.stringify(wanted).replaceAll('XTAG', tag)), `${NAME}, open ${turn}`);
      assert.match(tag, /^[A-Z][A-Z0-9]{3}$/);
      const said = opened.problems.filter((/** @type {any} */ p) => JSON.stringify(p).includes(NAME));
      assert.equal(said.length, turn === 1 ? 1 : 0, JSON.stringify(said));
      if (turn === 1) {
        assert.equal(said[0].problem, `the ${NAME} axis had the tag ${NAME}, where a tag has one to four characters, so it now has ${tag}. To give it another, set it on the command line, for example: edit setAxis axis=${tag} tag=ABCD name=${NAME} -- Give the axis another tag`);
        assert.equal(said[0].altered, true);
        assert.deepEqual(said[0].places.map((/** @type {any} */ x) => [x.kind, x.was, x.used]), [['changed', NAME, tag]]);
      }
      const r = s.session.tools.edit([{ op: 'setWidth', glyph: 'n', args: { width: 600 + turn } }], { why: 'x' });
      assert.ok(r.applied, JSON.stringify(r));
      await s.run('save');
      if (turn === 1) { assert.match(text(fs, ds), new RegExp(`<axis tag="${tag}" name="${NAME}"`)); assert.equal(text(fs, ds).split(`<dimension name="${NAME}" xvalue="300"/>`).length - 1 >= 1, true); }
    }
  }
});

test('the tag that goes is the axis\'s own, however its element is written, and a master gets an id no table shares (#1277)', async () => {
  const first = setup({ font: fullFont() });
  await first.run('save');
  const tree = new Map([...first.rootFS.files].map(([p, d]) => [p, new TextDecoder().decode(d)])), ds = String([...tree.keys()].find((p) => p.endsWith('.designspace'))), whole = String(tree.get(ds));
  /** @param {string} axis the element as it is written @param {string} name @param {(tree: Map<string, string>) => void} [more] */
  const open = (axis, name, more = () => {}) => {
    const at = new Map(tree).set(ds, whole.replace(/<axis [^>]*tag="wght"[^>]*>/, axis).replaceAll('<dimension name="Weight"', `<dimension name="${name.replaceAll('"', '&quot;')}"`));
    more(at);
    const { font, report } = readSources(at, ds), [a] = font.designspace.axes;
    return { font, a, said: report.problems.map((p) => p.problem).filter((p) => p.includes(' tag ')), places: font.masters.map((/** @type {any} */ m) => Object.entries(m.location)) };
  };
  const range = 'minimum="300" maximum="700" default="300"/>';
  for (const [axis, name, tag] of [
    [`<axis name='Weight tag="x" it' tag="constructor" ${range}`, 'Weight tag="x" it', 'WEIG'],
    [`<axis name="Weight"tag="constructor" ${range}`, 'Weight', 'wght'],
    [`<axis tag = '__proto__'name="Weight" ${range}`, 'Weight', 'wght'],
    [`<axis tag="wght" name="Weight" tag="constructor" ${range}`, 'Weight', 'wght'],
    [`<axis\n  labeltag="q" name="Weight"\n  tag="toString"\n  ${range}`, 'Weight', 'wght'],
  ]) {
    const { a, said, places } = open(axis, name);
    assert.deepEqual([a.tag, a.name, places], [tag, name, [[[tag, 300]], [[tag, 500]], [[tag, 700]]]], axis);
    assert.equal(said.length, 1);
    assert.ok(said[0].includes(`so it now has ${tag}.`), said[0]);
  }
  // No other attribute goes.
  const near = `<designspace><axes><axis labeltag="q" name="Weight" tag="toString" ${range}</axes></designspace>`;
  assert.match(nameAxes('a', near, parseXML(near)).text, /labeltag="q"/);
  // Two at once: each its own, and no other text changes.
  const two = open(`<axis tag="constructor" name="Weight" ${range}<axis tag="constructor" name="Slab" minimum="0" maximum="9" default="0"/>`, 'Weight');
  assert.deepEqual(two.font.designspace.axes.map((/** @type {any} */ x) => [x.tag, x.name]), [['wght', 'Weight'], ['SLAB', 'Slab']]);
  // A source called constructor whose UFO gives no id: the id is another word. An id the file has stays, since what a project keeps names it.
  const lib = String([...tree.keys()].find((p) => p.endsWith('-Light.ufo/lib.plist'))), axis = `<axis tag="wght" name="Weight" ${range}`;
  const idOf = (/** @type {(text: string) => string} */ how) => open(axis, 'Weight', (at) => { at.set(ds, String(at.get(ds)).replace(/(<source [^>]*? )name="Light"/, '$1name="constructor"')); at.set(lib, how(String(at.get(lib)))); }).font.masters[0].id;
  assert.equal(idOf((t) => t.replace(/<key>com\.stemma\.masterId<\/key>\s*<string>[^<]*<\/string>/, '')), 'constructor*');
  assert.equal(idOf((t) => t.replace(/(<key>com\.stemma\.masterId<\/key>\s*<string>)[^<]*/, '$1constructor')), 'constructor');
});

test('a smart part whose axis is called constructor has a place only on the layers that give it one (#1277)', () => {
  const layers = (/** @type {string} */ axis) => `{glyphname = part; partsSettings = ({name = ${axis}; bottomValue = 0; topValue = 100;}); layers = ({layerId = m1; width = 500;}, {layerId = s; associatedMasterId = m1; width = 500; partSelection = {};}, {layerId = u; associatedMasterId = m1; width = 500; partSelection = {${axis} = 2;};});}`;
  const read = (/** @type {string} */ axis) => [...readGlyphs(`{.formatVersion = 3; familyName = T; fontMaster = ({id = m1; name = Regular;}); unitsPerEm = 1000; glyphs = (${layers(axis)});}`).tree].map(([p, x]) => [p, String(x).replaceAll(axis, 'Axis')]);
  assert.deepEqual(read('constructor'), read('Height'));
});

test('a .glyphs file keeps an instance\'s place, a bracket glyph\'s kerning and a smart layer\'s pole under such a name (#1277)', () => {
  // An instance's place on an axis of that name.
  const spaced = (/** @type {string} */ name) => [...readGlyphs(`{.formatVersion = 3; familyName = T; axes = ({name = ${name}; tag = wght;}); fontMaster = ({id = m1; name = Light; axesValues = (20);}, {id = m2; name = Bold; axesValues = (90);}); instances = ({name = Mid; axesValues = (50);}); unitsPerEm = 1000; glyphs = ({glyphname = n; layers = ({layerId = m1; width = 500;}, {layerId = m2; width = 500;});});}`).tree].find(([p]) => p.endsWith('.designspace'))?.[1];
  assert.match(String(spaced('banana')), /<instance[^>]*>\s*<location>\s*<dimension name="banana" xvalue="50"/);
  for (const name of ['__proto__', 'constructor']) assert.equal(String(spaced(name)).replaceAll(name, 'banana'), String(spaced('banana')));
  // The pairs of a glyph go to its bracket glyph as well.
  const pairs = (/** @type {string} */ name) => { const kerning = JSON.parse(`{"${name}":{"n":-9},"n":{"${name}":-4}}`); expandKerning('n', 'n.BRACKET.600', {}, kerning); return JSON.stringify(kerning); };
  assert.equal(pairs('banana'), '{"banana":{"n":-9,"n.BRACKET.600":-9},"n":{"banana":-4},"n.BRACKET.600":{"banana":-4}}');
  for (const name of ['__proto__', 'constructor']) assert.equal(pairs(name).replaceAll(name, 'banana'), pairs('banana'));
  // And out again: a smart layer is at the bottom of its axis.
  const part = (/** @type {string} */ name) => registry.apply(/** @type {any} */ (richFont()), { op: 'setGlyphAxis', args: { glyph: 'n', name: 'Height', rename: name } }).font;
  const write = (/** @type {any} */ font) => writeGlyphs(font, new Map(), 'sources', { now: 0 }).text;
  const out = (/** @type {string} */ name) => write(part(name));
  assert.match(out('banana'), /partSelection = \{\s*banana = 1;/);
  for (const name of ['__proto__', 'constructor']) assert.equal(out(name).replaceAll(name, 'banana').replaceAll('"banana"', 'banana'), out('banana'));
  // One at the top of it, one with a place on another axis alone, and one with none, which cannot be said.
  const more = (/** @type {string} */ name, /** @type {Record<string, number>} */ at) => { const font = registry.apply(part(name), { op: 'addGlyphAxis', args: { glyph: 'n', name: 'Wide', min: 0, max: 100 } }).font; for (const ls of Object.values(font.glyphs.n.smartLayers ?? {})) for (const l of ls) l.location = at; const r = writeGlyphs(font, new Map(), 'sources', { now: 0 }); return [r.text, ...r.notes].join('\n').replaceAll(name, 'banana').replaceAll('"banana"', 'banana'); };
  assert.match(more('banana', { banana: 100, Wide: 0 }), /partSelection = \{\s*Wide = 1;\s*banana = 2;|partSelection = \{\s*banana = 2;\s*Wide = 1;/);
  for (const name of ['__proto__', 'constructor']) {
    assert.equal(more(name, Object.fromEntries([[name, 100], ['Wide', 0]])), more('banana', { banana: 100, Wide: 0 }));
    assert.equal(more(name, { Wide: 0 }), more('banana', { Wide: 0 }));
    assert.throws(() => more(name, {}), /has no place on /);
  }
});

test('a .glyphs file of format 2 with an entry called __proto__ says that it was not imported, as of any other name (#1277)', () => {
  const said = (/** @type {string} */ name) => JSON.stringify(readGlyphs(`{familyName = T; ${name} = {a = 1;}; fontMaster = ({id = m1; weightValue = 90;}); unitsPerEm = 1000; glyphs = ({glyphname = n; layers = ({layerId = m1; width = 500;});});}`).report.notImported).replace(name, 'X');
  assert.equal(said('__proto__'), said('banana'));
  assert.match(said('banana'), /font X/);
});
