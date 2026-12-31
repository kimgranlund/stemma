// Mark and mkmk positioning in exported static fonts (src/export/marks.js,
// src/export/tables.js), with the fixture of issue #81 and no precomposed
// glyph, so only GPOS can stack the marks. Issue #82.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './support/files.js';
import { compileFonts } from '../src/export/compile.js';
import { defaultMasterOf } from '../src/core/model.js';
import { readSfnt } from '../src/export/sfnt.js';
import { makeGPOS } from '../src/export/tables.js';
import { compileVariable } from '../src/export/variable.js';
import { anchorsLeftOut, categoriesOf, takesRoom } from '../src/export/marks.js';
import { calledMark, markKind } from '../src/export/markNames.js';
import { guessCategory } from '../src/core/unicode.js';
import { readSources, writeSources } from '../src/store/ufo.js';
import { shaper } from './support/harfbuzz.js';
import { readGPOS, readGDEFClasses, placeMarks } from './support/gpos.js';

function fixture() {
  const { session: s } = setup();
  s.tools.edit([
    { op: 'createGlyph', args: { char: 'U' } },
    { op: 'addRectangle', args: { x: 60, y: 0, width: 480, height: 700 } },
    { op: 'addAnchor', args: { name: 'top', x: 300, y: 700 } },
    { op: 'addAnchor', args: { name: 'bottom', x: 300, y: 0 } },
    { op: 'createGlyph', args: { glyph: 'dieresiscomb', unicodes: ['U+0308'], category: 'Mark', width: 0 } },
    { op: 'addRectangle', args: { x: 40, y: 40, width: 120, height: 40 } },
    { op: 'addAnchor', args: { name: '_top', x: 100, y: 0 } },
    { op: 'addAnchor', args: { name: 'top', x: 100, y: 120 } },
    { op: 'createGlyph', args: { glyph: 'acutecomb', unicodes: ['U+0301'], category: 'Mark', width: 0 } },
    { op: 'addRectangle', args: { x: 20, y: 20, width: 40, height: 80 } },
    { op: 'addAnchor', args: { name: '_top', x: 40, y: 0 } },
    { op: 'createGlyph', args: { glyph: 'cedillacomb', unicodes: ['U+0327'], category: 'Mark', width: 0 } },
    { op: 'addRectangle', args: { x: 0, y: -100, width: 40, height: 80 } },
    { op: 'addAnchor', args: { name: '_bottom', x: 20, y: 10 } },
  ], { why: 'Fixture' });
  return s;
}

async function light(s, format) {
  const r = await compileFonts(s.font, { format, masters: true, now: Date.UTC(2026, 11, 12) });
  const f = r.fonts.find((x) => x.target.styleName === 'Light');
  const { tables } = readSfnt(f.bytes);
  return { f, tables, notes: r.notes };
}

/** Glyph ids by name from the order the compiler uses: .notdef first, then the font's order. */
const gidsOf = (s) => new Map(['.notdef', ...Object.keys(s.font.glyphs)].map((n, i) => [n, i]));

for (const format of ['otf', 'ttf']) {
  test(`${format}: U + U+0308 + U+0301 stacks at (200,700) and (260,820) through mark and mkmk`, async () => {
    const s = fixture();
    const { tables } = await light(s, format);
    const gpos = readGPOS(tables.get('GPOS'));
    assert.deepEqual(Object.keys(gpos.features), ['mark', 'mkmk']);
    assert.deepEqual(gpos.features.mark.map((i) => gpos.lookups[i].type), [4, 4], 'one mark-to-base lookup per chain (bottom, top)');
    assert.deepEqual(gpos.features.mkmk.map((i) => gpos.lookups[i].type), [6], 'mark-to-mark only where a mark has an outgoing anchor');
    const g = gidsOf(s);
    const classes = readGDEFClasses(tables.get('GDEF'));
    assert.equal(classes.get(g.get('dieresiscomb')), 3);
    assert.equal(classes.get(g.get('U')), 1);
    const seq = ['U', 'dieresiscomb', 'acutecomb'].map((n) => g.get(n));
    assert.equal(new Set(seq).size, 3, 'three distinct glyphs');
    const adv = new Map([[g.get('U'), 600], [g.get('dieresiscomb'), 0], [g.get('acutecomb'), 0]]);
    const [u, d, a] = placeMarks(gpos, classes, seq, adv);
    assert.deepEqual([d.x - u.x, d.y - u.y], [200, 700]);
    assert.deepEqual([a.x - u.x, a.y - u.y], [260, 820]);
    // Negative control: without mkmk the acute lands on U's top and the stack fails.
    const [u2, , a2] = placeMarks(gpos, classes, seq, adv, ['mark']);
    assert.notDeepEqual([a2.x - u2.x, a2.y - u2.y], [260, 820]);
    // The bottom chain is separate.
    const [u3, c3] = placeMarks(gpos, classes, [g.get('U'), g.get('cedillacomb')], adv.set(g.get('cedillacomb'), 0));
    assert.deepEqual([c3.x - u3.x, c3.y - u3.y], [280, -10]);
  });
}

test('moving the outgoing dieresis anchor +12 moves only the second mark', async () => {
  const s = fixture();
  const id = s.font.glyphs.dieresiscomb.layers['m-light'].anchors.find((a) => a.name === 'top').id;
  s.tools.edit([{ op: 'moveAnchor', glyph: 'dieresiscomb', master: 'Light', args: { id, dx: 12, dy: 0 } }], { why: 'Nudge' });
  const { tables } = await light(s, 'otf');
  const gpos = readGPOS(tables.get('GPOS')), classes = readGDEFClasses(tables.get('GDEF'));
  const g = gidsOf(s);
  const seq = ['U', 'dieresiscomb', 'acutecomb'].map((n) => g.get(n));
  const [u, d, a] = placeMarks(gpos, classes, seq, new Map(seq.map((x, i) => [x, i ? 0 : 600])));
  assert.deepEqual([d.x - u.x, d.y - u.y], [200, 700]);
  assert.deepEqual([a.x - u.x, a.y - u.y], [272, 820]);
});

test('kerning stays the first lookup beside the mark lookups; a font without anchors gets no GDEF', async () => {
  const pairs = new Map([[1, new Map([[2, -20]])]]);
  const marks = { base: [{ name: 'top', marks: [[3, 100, 0]], bases: [[1, 300, 700]] }], mark: [{ name: 'top', marks: [[3, 100, 0]], bases: [] }] };
  const gpos = readGPOS(makeGPOS(pairs, marks));
  assert.deepEqual(gpos.features, { kern: [0], mark: [1] }, 'an empty mkmk is left out');
  assert.deepEqual(gpos.lookups.map((l) => l.type), [2, 4]);
  assert.deepEqual(readGPOS(makeGPOS(pairs)).features, { kern: [0] }, 'kerning alone is as before');
  const plain = setup().session;
  const r = await compileFonts(plain.font, { format: 'otf', masters: true });
  assert.equal(readSfnt(r.fonts[0].bytes).tables.get('GDEF'), undefined);
});

test('a mark with no matching base anchor, and ligature anchors, are reported', async () => {
  const s = fixture();
  s.tools.edit([
    { op: 'createGlyph', args: { glyph: 'hookcomb', category: 'Mark', width: 0 } },
    { op: 'addRectangle', args: { x: 0, y: 0, width: 10, height: 10 } },
    { op: 'addAnchor', args: { name: '_topright', x: 0, y: 0 } },
    { op: 'addAnchor', args: { name: '_top_1', x: 0, y: 0 } },
  ], { why: 'Odd mark' });
  const { notes } = await light(s, 'otf');
  assert.ok(notes.some((n) => /_topright have nothing to attach to/.test(n)), notes.join(' | '));
  assert.ok(notes.some((n) => /_top_1 are not attachment chains/.test(n)), notes.join(' | '));
});

/** n and o with the four kinds of anchor that no lookup is built from. */
function joining() {
  const { session: s } = setup();
  s.tools.edit([
    { op: 'addAnchor', glyph: 'n', args: { name: 'entry', x: 0, y: 100 } }, { op: 'addAnchor', glyph: 'n', args: { name: 'exit', x: 500, y: 100 } },
    { op: 'addAnchor', glyph: 'o', args: { name: 'top_1', x: 100, y: 500 } }, { op: 'addAnchor', glyph: 'o', args: { name: 'caret_1', x: 250, y: 0 } },
  ], { why: 'Joining' });
  return s.font;
}
const told = (/** @type {string[]} */ notes) => notes.filter((n) => /The font is built without its/.test(n));

test('cursive, ligature and caret anchors are named with their glyphs, in a static and a variable font (#1304)', async () => {
  const font = joining(), all = 'The font is built without its cursive anchors (entry, exit) on n; caret anchors (caret_1) on o; ligature anchors (top_1) on o. Stemma does not build these yet: feature code can position them.';
  assert.deepEqual(told((await compileFonts(font, { format: 'otf', masters: true })).notes), [all]);
  assert.deepEqual(told((await compileFonts(font, { format: 'ttf', masters: true })).notes), [all]);
  assert.deepEqual(told((await compileVariable(font, {})).notes), [all]);
  assert.deepEqual(told((await compileFonts(setup().session.font, { format: 'otf', masters: true })).notes), []);
  assert.deepEqual(told((await light(fixture(), 'otf')).notes), [], 'top and _top are built');
});

test('an anchor whose glyph the feature code places in the same way is not told of', async () => {
  const made = joining(), def = defaultMasterOf(made);
  const font = { ...made, masters: made.masters.map((m) => (m.id === def.id ? { ...m, ufo: { ...m.ufo, dir: 'A.ufo' } } : m)) };
  const withCode = async (/** @type {string} */ fea) => {
    const opts = { tree: new Map([['src/A.ufo/features.fea', new TextEncoder().encode(fea)]]), srcDir: 'src' };
    const fixed = await compileFonts(font, { format: 'otf', masters: true, ...opts }), varies = await compileVariable(font, opts);
    assert.deepEqual([fixed.failed ?? [], told(varies.notes)], [[], told(fixed.notes)]);
    return told(fixed.notes).join(' ').replace(/^The font is built without its (.*)\. Stemma does.*$/, '$1');
  };
  const curs = (/** @type {string} */ g) => `feature curs { pos cursive ${g} <anchor 0 100> <anchor 500 100>; } curs;`;
  const lig = 'markClass v <anchor 0 0> @M; feature mark { pos ligature o <anchor 100 500> mark @M; } mark;';
  const caret = 'table GDEF { LigatureCaretByPos o 250; } GDEF;';
  const all = { c: 'cursive anchors (entry, exit) on n', k: 'caret anchors (caret_1) on o', l: 'ligature anchors (top_1) on o' };
  assert.equal(await withCode('languagesystem DFLT dflt;'), `${all.c}; ${all.k}; ${all.l}`);
  assert.equal(await withCode(curs('n')), `${all.k}; ${all.l}`);
  assert.equal(await withCode(curs('v')), `${all.c}; ${all.k}; ${all.l}`, 'another glyph joins');
  assert.equal(await withCode(lig), `${all.c}; ${all.k}`);
  assert.equal(await withCode(lig.replace('mark @M; } mark;', 'mark @M; subtable; pos ligature v <anchor 1 1> mark @M; } mark;')), `${all.c}; ${all.k}`, 'before a subtable line');
  assert.equal(await withCode(caret), `${all.c}; ${all.l}`);
  assert.equal(await withCode(`${lig} ${curs('n')} ${caret}`), '');
});

test('fonts that differ are told apart by name, and a variable font goes by its default master', async () => {
  const made = joining(), bold = 'm-bold', n = made.glyphs.n, plain = { ...n, layers: { ...n.layers, [bold]: { ...n.layers[bold], anchors: [] } } };
  const font = { ...made, glyphs: { ...made.glyphs, n: plain } };
  const { notes } = await compileFonts(font, { format: 'otf', masters: true });
  const both = notes.filter((x) => /is built without its/.test(x));
  assert.deepEqual(both.map((x) => x.replace(/ Stemma does.*$/, '')), ['Light: The font is built without its cursive anchors (entry, exit) on n; caret anchors (caret_1) on o; ligature anchors (top_1) on o.', 'Bold: The font is built without its caret anchors (caret_1) on o; ligature anchors (top_1) on o.']);
  // A font with none of them says nothing, and the other is still named.
  const o = made.glyphs.o, bare = { ...font, glyphs: { ...font.glyphs, o: { ...o, layers: { ...o.layers, [bold]: { ...o.layers[bold], anchors: [] } } } } };
  assert.deepEqual((await compileFonts(bare, { format: 'otf', masters: true })).notes.filter((x) => /is built without its/.test(x)).map((x) => x.split(':')[0]), ['Light']);
  assert.match(told((await compileVariable(font, {})).notes).join(' '), /cursive anchors \(entry, exit\) on n/);
});

test('a glyph that is not in the font is not named, and a long list is cut', async () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'], none = { cursive: new Set(), ligature: new Set(), caret: new Set() };
  const layers = Object.fromEntries([...names, 'gone'].map((n) => [n, { anchors: [{ name: 'exit' }, { name: '_top_1' }, { name: 'top' }, { name: 'vcaret_2' }] }]));
  assert.equal(anchorsLeftOut(names, layers, none), 'The font is built without its cursive anchors (exit) on a, b, c, d, e and 2 more; caret anchors (vcaret_2) on a, b, c, d, e and 2 more. Stemma does not build these yet: feature code can position them.');
  assert.equal(anchorsLeftOut(['gone', 'x'], { x: {} }, none), null);
});

test('variable: mark and mkmk anchors vary with the masters, through device tables into GDEF\'s store', async () => {
  const s = fixture();
  const L = 'm-light', B = 'm-bold';
  const aid = (g, name) => s.font.glyphs[g].layers[B].anchors.find((a) => a.name === name).id;
  // In Bold: U's top 30 right and 40 up; dieresiscomb's outgoing top 20 higher.
  s.tools.edit([
    { op: 'moveAnchor', glyph: 'U', master: 'Bold', args: { id: aid('U', 'top'), dx: 30, dy: 40 } },
    { op: 'moveAnchor', glyph: 'dieresiscomb', master: 'Bold', args: { id: aid('dieresiscomb', 'top'), dx: 0, dy: 20 } },
    // Varying kerning goes first in the shared store, so the anchors' indices start after it.
    { op: 'setKerningPair', args: { first: 'U', second: 'U', value: -50, masters: ['Light'] } },
    { op: 'setKerningPair', args: { first: 'U', second: 'U', value: -80, masters: ['Bold'] } },
  ], { why: 'Bold anchors' });
  const { compileVariable } = await import('../src/export/variable.js');
  const { readGDEFVariation } = await import('./support/gpos.js');
  const v = await compileVariable(s.font, { now: Date.UTC(2026, 11, 12) });
  const { tables } = readSfnt(v.font.bytes);
  const gdef = tables.get('GDEF');
  const classes = readGDEFClasses(gdef);
  const g = gidsOf(s);
  const seq = ['U', 'dieresiscomb', 'acutecomb'].map((n) => g.get(n));
  assert.equal(classes.get(g.get('dieresiscomb')), 3);
  const adv = new Map(seq.map((x, i) => [x, i ? 0 : 600]));
  const at = (loc) => {
    const [u, d, a] = placeMarks(readGPOS(tables.get('GPOS'), readGDEFVariation(gdef, [loc])), classes, seq, adv);
    return [[d.x - u.x, d.y - u.y], [a.x - u.x, a.y - u.y]];
  };
  const light = [[200, 700], [260, 820]], bold = [[230, 740], [290, 880]];
  assert.equal(s.font.masters[0].id, L, 'Light is the default master of the fixture');
  assert.deepEqual(at(0), light, 'the default master');
  assert.deepEqual(at(1), bold, 'the Bold master');
  assert.deepEqual(at(0.5), [[215, 720], [275, 850]], 'halfway');
  assert.equal(v.font.kernPairs, 1, 'the kerning pair shares the store');
  // Negative control: read without the variations, Bold would sit where Light does.
  const [u, d] = placeMarks(readGPOS(tables.get('GPOS')), classes, seq, adv);
  assert.deepEqual([d.x - u.x, d.y - u.y], light[0]);
});

test('a letter or a spacing accent with an incoming anchor keeps its width, and its alternate too (#1227)', async () => {
  const s = fixture();
  const box = { op: 'addRectangle', args: { x: 20, y: 0, width: 100, height: 500 } }, top = { op: 'addAnchor', args: { name: '_top', x: 70, y: 500 } };
  s.tools.edit([
    { op: 'createGlyph', args: { glyph: 'idieresis', unicodes: ['U+00EF'], width: 230 } }, box, top, { op: 'addAnchor', args: { name: 'top', x: 70, y: 620 } },
    { op: 'createGlyph', args: { glyph: 'ring', unicodes: ['U+02DA'], width: 330 } }, box, top,
    { op: 'createGlyph', args: { glyph: 'idieresis.ss02', width: 260 } }, box, top,
    { op: 'createGlyph', args: { glyph: 'acutecomb.case', width: 0 } }, box, top,
  ], { why: 'Letters that kept an anchor' });
  const opts = { now: Date.UTC(2026, 11, 28) };
  const vf = await compileVariable(s.font, opts);
  for (const [bytes, notes, at] of /** @type {const} */ ([
    ...(await Promise.all(['otf', 'ttf'].map(async (format) => { const { f, notes } = await light(s, format); return [f.bytes, notes, null]; }))),
    [vf.font.bytes, vf.notes, { wght: 300 }],
  ])) {
    const f = shaper(bytes, at), advances = (/** @type {string} */ t) => f.shape(t).map((/** @type {any} */ g) => [g.glyph, g.xAdvance]);
    assert.deepEqual(advances('n\u00EF\u02DAn').slice(1, 3), [['idieresis', 230], ['ring', 330]]);
    const classes = readGDEFClasses(readSfnt(bytes).tables.get('GDEF')), of = (/** @type {string} */ n) => classes.get(f.glyphOrder.indexOf(n));
    assert.deepEqual(['idieresis', 'ring', 'idieresis.ss02'].map((n) => of(n) === 3), [false, false, false]);
    assert.deepEqual(['dieresiscomb', 'acutecomb', 'acutecomb.case'].map(of), [3, 3, 3]);
    // ï still takes a mark on its own top anchor, as any letter does.
    const [, i, a] = f.shape('n\u00EF\u0301');
    assert.deepEqual([i.xAdvance, a.xAdvance, a.xOffset, a.yOffset], [230, 0, 70 - 230 - 40, 620]);
    assert.ok(notes.some((n) => n.startsWith('idieresis, ring, idieresis.ss02 have an incoming anchor, but')), notes.join(' | '));
  }
});

test('a below-base form named after its letter stays a mark, static and variable (#1227)', async () => {
  const { session: s } = setup();
  s.tools.edit([
    { op: 'createGlyph', args: { glyph: 'ka-khmer', unicodes: ['U+1780'], width: 600 } },
    { op: 'addRectangle', args: { x: 60, y: 0, width: 480, height: 500 } }, { op: 'addAnchor', args: { name: 'bottom', x: 300, y: 0 } },
    // As a UFO made by hand may have it: a width, and no category.
    { op: 'createGlyph', args: { glyph: 'ka-khmer.below', width: 400 } },
    { op: 'addRectangle', args: { x: 20, y: -200, width: 100, height: 180 } }, { op: 'addAnchor', args: { name: '_bottom', x: 70, y: 0 } },
    { op: 'createGlyph', args: { glyph: 'coeng-khmer', unicodes: ['U+17D2'], category: 'Mark', width: 0 } },
    { op: 'addRectangle', args: { x: 0, y: -100, width: 40, height: 80 } },
  ], { why: 'Khmer' });
  const master = s.font.masters.find((/** @type {any} */ m) => m.id === s.font.defaultMaster) ?? s.font.masters[0];
  assert.equal(s.font.glyphs['ka-khmer.below'].category === 'Mark', false, 'only its name says so');
  const vf = await compileVariable(s.font, { now: Date.UTC(2026, 11, 28) }), still = await light(s, 'ttf');
  assert.equal(master.name, 'Light');
  for (const [bytes, notes] of /** @type {const} */ ([[still.f.bytes, still.notes], [vf.font.bytes, vf.notes]])) {
    const order = shaper(bytes).glyphOrder, { tables } = readSfnt(bytes), id = (/** @type {string} */ n) => order.indexOf(n);
    assert.equal(readGDEFClasses(tables.get('GDEF')).get(id('ka-khmer.below')), 3);
    const [k, below] = placeMarks(readGPOS(tables.get('GPOS')), readGDEFClasses(tables.get('GDEF')), ['ka-khmer', 'ka-khmer.below'].map(id), new Map([[id('ka-khmer'), 600], [id('ka-khmer.below'), 0]]));
    assert.deepEqual([below.x - k.x, below.y - k.y], [230, 0]);
    assert.ok(!notes.some((/** @type {string} */ n) => /incoming anchor/.test(n)));
  }
});

test('what a glyph\'s character says about it being a mark', () => {
  const font = {
    ring: { unicodes: [0x2DA] }, ringcomb: { unicodes: [0x30A] }, both: { unicodes: [0xB4, 0x301] }, pua: { unicodes: [0xF6C3] }, 'ka-khmer': { unicodes: [0x1780], category: 'Letter' },
    'ring.case': {}, 'ringcomb.case': {}, 'pua.alt': {}, hookcomb: {}, '.notdef': {}, 'both.x.y': {}, 'ka-khmer.below': {}, 'ka-khmer.sub': { category: 'Mark' }, 'ka-khmer.ss01': { category: 'Letter' },
  };
  assert.deepEqual(Object.keys(font).filter((n) => takesRoom(n, font, 400)), ['ring', 'ka-khmer', 'ring.case', 'ka-khmer.ss01']);
  // The standing form of a vowel sign has the width of a letter (#1235); one the data does not have goes by its base, and one that says it is a mark is one.
  const vowel = { 'fatha-ar': { unicodes: [0x64E] }, 'fatha-ar.isol': {}, 'fatha-ar.ss01': {}, 'cakra-java': { unicodes: [0xA9BF] }, 'cakra-java.isol': {}, 'damma-ar': { unicodes: [0x64F] }, 'damma-ar.isol': { category: 'Mark' }, 'sukun-ar.isol': { unicodes: [0x652] } };
  assert.deepEqual([420, 0].map((w) => Object.keys(vowel).filter((n) => takesRoom(n, vowel, w))), [['fatha-ar.isol', 'cakra-java.isol'], []]);
  assert.deepEqual(Object.keys(font).filter((n) => takesRoom(n, font, 0)), ['ring', 'ka-khmer'], 'an alternate with no width is a mark; an encoded glyph goes by its character');
});

test('below-base forms with a width, with more suffixes, and a glyph the UFO calls a mark, stay under their base in a static and a variable font (#1233)', async () => {
  const { session: s } = setup();
  const letter = (/** @type {string} */ glyph, /** @type {string} */ code) => [{ op: 'createGlyph', args: { glyph, unicodes: [code], width: 600 } }, { op: 'addRectangle', args: { x: 60, y: 0, width: 480, height: 500 } }, { op: 'addAnchor', args: { name: 'bottom', x: 300, y: 0 } }];
  const form = (/** @type {string} */ glyph) => [{ op: 'createGlyph', args: { glyph, width: 400 } }, { op: 'addRectangle', args: { x: 20, y: -200, width: 100, height: 180 } }, { op: 'addAnchor', args: { name: '_bottom', x: 70, y: 0 } }];
  const marks = ['ta-kannada.below', 'pa-kannada.below.alt', 'ka-khmer.below.alt', 'a.under'], letters = ['kha-kannada.below', 'ka-khmer.below', 'ka-khmer.below2'];
  s.tools.edit([...letter('kha-kannada', 'U+0C96'), ...letter('ta-kannada', 'U+0CA4'), ...letter('pa-kannada', 'U+0CAA'), ...letter('ka-khmer', 'U+1780'), ...[...marks, ...letters].flatMap(form)], { why: 'Forms below' });
  s.font.glyphs['ka-khmer.below2'].category = 'Letter'; // the font's own word on the glyph comes before what its name says
  const master = defaultMasterOf(s.font);
  master.ufo = { ...master.ufo, lib: { ...master.ufo?.lib, 'public.openTypeCategories': { 'a.under': 'mark', 'ka-khmer.below': 'base' } } };
  const vf = await compileVariable(s.font, { now: Date.UTC(2026, 11, 28) }), still = await light(s, 'ttf');
  for (const [bytes, notes] of /** @type {const} */ ([[still.f.bytes, still.notes], [vf.font.bytes, vf.notes]])) {
    const order = shaper(bytes).glyphOrder, { tables } = readSfnt(bytes), id = (/** @type {string} */ n) => order.indexOf(n), classes = readGDEFClasses(tables.get('GDEF'));
    assert.deepEqual([...marks, ...letters].map((n) => classes.get(id(n)) === 3), [true, true, true, true, false, false, false]);
    for (const [base, below] of [['ta-kannada', marks[0]], ['pa-kannada', marks[1]], ['ka-khmer', marks[2]], ['ka-khmer', marks[3]]]) {
      const [k, m] = placeMarks(readGPOS(tables.get('GPOS')), classes, [base, below].map(id), new Map([[id(base), 600], [id(below), 0]]));
      assert.deepEqual([m.x - k.x, m.y - k.y], [230, 0], below);
    }
    const said = notes.filter((/** @type {string} */ n) => /incoming anchor/.test(n));
    assert.ok(said.length === 1 && letters.every((n) => said[0].includes(n)) && !marks.some((n) => said[0].split(/, | have/).includes(n)), said.join(' | '));
  }
});

test('what a name says of a mark is what glyphsLib 6.17.2 says, and the glyph itself comes before its name (#1233, #1241)', () => {
  // glyphsLib's category and subcategory for each: Mark with Nonspacing, Mark with Spacing Combining, another Mark, no Mark.
  const said = {
    nonspacing: ['acutecomb', 'acutecomb.case.alt', 'ka-khmer.below', 'ka-khmer.below.ss01', 'dotabove-ar_dotabove-ar', 'dieresiscmb', 'repha_ka-kawi', 'dieresiscomb_ka-kawi', 'fatha-ar_a'],
    combining: ['ta-kannada.below', 'ta-kannada.below.alt', 'halant-kannada'],
    spacing: ['kha-kannada.below', 'kha-kannada.below.alt', 'circumflex', 'caron.alt', 'fatha-ar.isol', 'fatha-ar.isol.ss01', 'aaMatra-telugu', 'repha_aaSignAlternate-kawi'],
    letter: ['aa-khmer', 'aq-khmer.ss01', 'fatha-ar.medi.ss01', 'aaMatra-deva', 'asciicircum', 'tilde.tag'],
  };
  for (const [kind, names] of Object.entries(said)) assert.deepEqual(names.map(markKind), names.map(() => kind));
  assert.deepEqual(['a', 'ka-khmer', 'ka-khmer.alt', 'nothing.known', '_part.fatha-ar', '_bar-yezidi.ss01', 'a_acutecomb', 'aa_ka-khmer', '.notdef'].map(markKind), Array(9).fill(null));
  const mark = (/** @type {string} */ subCategory) => ({ category: 'Mark', subCategory });
  const font = { 'fatha-ar.isol': mark('Nonspacing'), 'fatha-ar.fina': mark('Spacing'), 'b.below': mark('Spacing Combining'), b: { unicodes: [98] }, c: { unicodes: [99], ...mark('Nonspacing') } };
  assert.deepEqual(Object.keys(font).filter((n) => takesRoom(n, font, 400)), ['fatha-ar.fina', 'b']);
  assert.deepEqual(['c', 'b', 'toString'].map((n) => takesRoom(n, font, 400, { c: 'base', b: 'mark' })), [true, false, false], 'public.openTypeCategories has the first word');
  // A form's own category comes before the data and its base; a subcategory alone says what kind of mark, where the data calls the glyph one.
  const own = { 'fatha-ar': { unicodes: [0x64e] }, 'fatha-ar.isol': { category: 'Letter' }, 'fatha-ar.medi': { category: 'Symbol' }, 'fatha-ar.ss01': { category: 'Letter', subCategory: 'Nonspacing' }, 'kha-kannada': { unicodes: [0xc96] }, 'kha-kannada.below': { subCategory: 'Spacing Combining' }, 'kha-kannada.swash': { subCategory: 'Spacing Combining' }, 'fatha-ar.fina': { subCategory: 'Spacing' }, modifier: { unicodes: [0x2c6], ...guessCategory([0x2c6]), subCategory: 'Nonspacing' }, sign: { category: 'Letter' }, myacute: { unicodes: [0xb4] }, 'myacute.alt': { subCategory: 'Spacing Combining' }, 'myacute.ss01': { subCategory: 'Spacing' } };
  assert.deepEqual(Object.keys(own).filter((n) => !takesRoom(n, own, 400)), ['fatha-ar', 'kha-kannada.below', 'sign', 'myacute.alt'], 'an encoded glyph goes by its character, and a name with no character and no suffix by its anchor alone');
  // The name comes before the character, and the character is the data's to judge where it lacks the name.
  assert.deepEqual([['aa-khmer', 0x301], ['zz', 0x2c6], ['zz', 0x2c7], ['zz', 0x5e], ['zz', 0x17b5], ['zz', 0x301], ['zz', 0x41]].map(([n, c]) => calledMark(/** @type {string} */ (n), () => [/** @type {number} */ (c)])), [false, true, true, false, false, true, false]);
  // Not as glyphsLib, which knows A as a letter: only names that could be taken for a mark are kept from the data.
  assert.equal(calledMark('A', () => [0x301]), true);
  // A form whose base alone the data knows goes by the base's character, as before: an alternate of a vowel sign is a mark, an alternate of a letter none.
  const forms = { 'aaMatra-telugu': { unicodes: [0xc3e] }, 'aaMatra-telugu.alt': {}, 'ka-khmer': { unicodes: [0x1780] }, 'ka-khmer.alt': {}, 'ta-kannada.below': { category: 'Letter' }, 'ta-kannada': { unicodes: [0xca4] }, 'kha-kannada.swash': { category: 'Mark' }, 'acutecomb.case': {} };
  assert.deepEqual(Object.keys(forms).filter((n) => takesRoom(n, forms, 400)), ['ka-khmer', 'ka-khmer.alt', 'ta-kannada.below', 'ta-kannada']);
  assert.deepEqual([categoriesOf({ 'public.openTypeCategories': { a: 'mark', b: 'Mark', c: 1, d: 'base' } }), categoriesOf({ 'public.openTypeCategories': 'mark' }), categoriesOf(undefined)], [{ a: 'mark', d: 'base' }, {}, {}], 'a word the specification does not have says nothing');
});

test("the categories in the default master's lib.plist are read from the files, wherever that master stands in the list, and reach both kinds of font (#1233)", async () => {
  const { session: s } = setup();
  s.tools.edit([{ op: 'createGlyph', args: { char: 'a', width: 600 } }, { op: 'addRectangle', args: { x: 60, y: 0, width: 480, height: 500 } }, { op: 'addAnchor', args: { name: 'bottom', x: 300, y: 0 } },
    { op: 'createGlyph', args: { glyph: 'a.under', width: 400 } }, { op: 'addRectangle', args: { x: 20, y: -200, width: 100, height: 180 } }, { op: 'addAnchor', args: { name: '_bottom', x: 70, y: 0 } }], { why: 'A form below' });
  const said = async (/** @type {boolean} */ onDefault) => {
    for (const m of s.font.masters) m.ufo = { ...m.ufo, lib: { ...m.ufo?.lib, 'public.openTypeCategories': { 'a.under': (m === defaultMasterOf(s.font)) === onDefault ? 'mark' : 'base' } } };
    const { files, designspace } = writeSources(s.font, 'T'), font = readSources(files, designspace).font;
    font.masters.push(font.masters.shift()); // the default master is not the first
    assert.notEqual(font.masters[0].id, font.defaultMaster);
    const vf = await compileVariable(font, { now: 0 }), still = (await compileFonts(font, { format: 'ttf', masters: true, now: 0 })).fonts;
    return [vf.font.bytes, ...still.map((/** @type {any} */ f) => f.bytes)].map((bytes) => { const gdef = readSfnt(bytes).tables.get('GDEF'); return !!gdef && readGDEFClasses(gdef).get(shaper(bytes).glyphOrder.indexOf('a.under')) === 3; });
  };
  const [marks, letters] = [await said(true), await said(false)];
  assert.ok(marks.length > 2 && marks.every(Boolean) && !letters.some(Boolean), JSON.stringify([marks, letters]));
});
