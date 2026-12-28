// The variable font with cubic outlines (src/export/cff2Write.js; "A variable font with cubic curves" in
// docs/design/stemma-project-folder.md, #1198). It is compared with the one fontmake 3.12.2 builds of the same sources, read
// through opentype.js, and at every master with that master's own points, read by the small reader of the table here, which
// also counts the numbers on the stack.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { readSources } from '../src/store/ufo.js';
import { makeLayer } from '../src/core/model.js';
import { compileVariable } from '../src/export/variable.js';
import { compileTarget } from '../src/export/compile.js';
import { exportTargets, resolveExportTarget } from '../src/export/sources.js';
import { glyphOutline } from '../src/export/outlines.js';
import { encodeCharString, readIndex, writeIndex } from '../src/export/cff.js';
import { cff2FromGlyphs } from '../src/export/cff2Write.js';
import { readSfnt } from '../src/export/sfnt.js';
import { shaper } from './support/harfbuzz.js';
import { P, u16, u32, f2, readFvar, readAvar, normalize, describeAt, compareAt, extentOf, endsShort } from './support/variableFont.js';

/** @typedef {[number, number]} Point */

const FIXTURE = fileURLToPath(new URL('./fixtures/export/', import.meta.url));
const EXPECTED = JSON.parse(readFileSync(`${FIXTURE}expected-variable.json`, 'utf8'));
const TREE = new Map(readdirSync(FIXTURE, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => { const p = `${e.parentPath}/${e.name}`; return [`src/${p.slice(FIXTURE.length).replace(/^\//, '')}`, new Uint8Array(readFileSync(p))]; }));
const fixtureFont = () => /** @type {any} */ (readSources(TREE, 'src/Exp.designspace').font);
const FROM = { tree: TREE, srcDir: 'src' };

/** @param {any} font @param {any} [options] */
async function otf(font, options = {}) {
  const r = /** @type {any} */ (await compileVariable(font, { flavor: 'cff', now: 0, ...options }));
  return { ...r.font, notes: r.notes, tables: readSfnt(r.font.bytes).tables };
}

/** An INDEX of CFF2: a count in four bytes, and offsets from the byte before the data. @param {Uint8Array} b @param {number} at */
function index(b, at) {
  const count = u32(b, at), size = b[at + 4];
  if (!count) return [];
  const off = (/** @type {number} */ i) => Array.from({ length: size }, (_, k) => b[at + 5 + i * size + k]).reduce((v, x) => v * 256 + x, 0);
  const data = at + 5 + (count + 1) * size - 1;
  return Array.from({ length: count }, (_, i) => b.subarray(data + off(i), data + off(i + 1)));
}

/** A CFF2 table: its charstrings and, by list, the regions of its store. @param {Uint8Array} b */
function readTable(b) {
  assert.deepEqual([...b.subarray(0, 3)], [2, 0, 5], 'version 2.0, a header of 5 bytes');
  const top = b.subarray(5, 5 + u16(b, 3));
  /** @type {Record<string, number[]>} */
  const dict = {};
  let args = [];
  for (let i = 0; i < top.length;) {
    const v = top[i];
    if (v === 29) { args.push(u32(top, i + 1)); i += 5; }
    else if (v === 30) { let s = ''; for (i += 1; ; i++) { s += top[i].toString(16).padStart(2, '0'); if ((top[i] & 15) === 15) { i += 1; break; } } args.push(Number(s.replace(/f+$/, '').replace('a', '.').replace('c', 'e-').replace('b', 'e'))); }
    else if (v >= 32) { args.push(v - 139); i += 1; }
    else { const op = v === 12 ? `12 ${top[i + 1]}` : `${v}`; dict[op] = args; args = []; i += v === 12 ? 2 : 1; }
  }
  const store = dict['24'][0] + 2, list = store + u32(b, store + 2), axes = u16(b, list), count = u16(b, list + 2);
  const regions = Array.from({ length: count }, (_, r) => Array.from({ length: axes }, (_, a) => [0, 2, 4].map((k) => f2(b, list + 4 + (r * axes + a) * 6 + k))));
  const lists = Array.from({ length: u16(b, store + 6) }, (_, k) => {
    const at = store + u32(b, store + 8 + 4 * k);
    assert.deepEqual([u16(b, at), u16(b, at + 2)], [0, 0], 'variation data with no items');
    return Array.from({ length: u16(b, at + 4) }, (_, i) => regions[u16(b, at + 6 + 2 * i)]);
  });
  const fonts = index(b, dict['12 36'][0]);
  assert.equal(fonts.length, 1, 'one Font DICT');
  return { dict, strings: index(b, dict['17'][0]), lists, storeLength: u16(b, store - 2) };
}

const scalar = (/** @type {number[][]} */ region, /** @type {number[]} */ at) => region.reduce((s, [lo, peak, hi], a) => {
  const v = at[a];
  if (peak === 0 || v === peak) return s;
  return v <= lo || v >= hi ? 0 : s * (v < peak ? (v - lo) / (peak - lo) : (hi - v) / (hi - peak));
}, 1);

/**
 * One charstring at normalized coordinates: its contours, the most numbers it had on the stack, and the list it names.
 * @param {ReturnType<typeof readTable>} table @param {number} gid @param {number[]} at
 */
function draw(table, gid, at) {
  const b = table.strings[gid];
  /** @type {number[]} */
  let stack = [];
  /** @type {Point[][]} */
  const contours = [];
  /** @type {{ x: number, y: number }[][]} */
  const cubics = [];
  let most = 0, x = 0, y = 0, list = 0, blends = 0;
  const point = (/** @type {Point[]} */ c) => { x += /** @type {number} */ (stack.shift()); y += /** @type {number} */ (stack.shift()); c.push([x, y]); };
  for (let i = 0; i < b.length;) {
    const v = b[i];
    if (v >= 32 || v === 28) {
      if (v === 28) { stack.push(((b[i + 1] << 24) >> 16) | b[i + 2]); i += 3; }
      else if (v <= 246) { stack.push(v - 139); i += 1; }
      else { const w = b[i + 1]; assert.ok(v !== 255, 'whole numbers'); stack.push(v <= 250 ? (v - 247) * 256 + w + 108 : -(v - 251) * 256 - w - 108); i += 2; }
      most = Math.max(most, stack.length);
      continue;
    }
    i += 1;
    if (v === 15) { assert.ok(stack.length === 1 && !contours.length && !blends, 'vsindex comes first'); list = /** @type {number} */ (stack.pop()); assert.ok(list > 0, 'the first list is not named'); }
    else if (v === 16) {
      blends++;
      const n = /** @type {number} */ (stack.pop()), scale = table.lists[list].map((r) => scalar(r, at)), k = scale.length;
      const deltas = stack.splice(stack.length - n * k), base = stack.splice(stack.length - n);
      stack.push(...base.map((d, j) => d + scale.reduce((s, w, r) => s + w * deltas[j * k + r], 0)));
    } else {
      assert.ok([5, 8, 21].includes(v), `operator ${v}`);
      assert.equal(stack.length, v === 8 ? 6 : 2, 'the operands of one segment');
      if (v === 21) contours.push([]);
      const c = contours[contours.length - 1], from = c[c.length - 1];
      while (stack.length) point(c);
      const third = (/** @type {number} */ t) => P(from[0] + (x - from[0]) * t, from[1] + (y - from[1]) * t);
      if (v !== 21) cubics.push([P(...from), ...(v === 8 ? c.slice(-3, -1).map((q) => P(...q)) : [third(1 / 3), third(2 / 3)]), P(x, y)]);
    }
  }
  assert.equal(stack.length, 0, 'nothing is left on the stack');
  return { contours, cubics, most, list, blends };
}

/** The points of every glyph a font has, at a place in user values. @param {Awaited<ReturnType<typeof otf>>} f @param {Record<string, number>} loc */
function pointsAt(f, loc) {
  const fvar = readFvar(f.tables.get('fvar')), at = normalize(loc, fvar, f.tables.has('avar') ? readAvar(f.tables.get('avar'), fvar.axes) : null);
  const table = readTable(f.tables.get('CFF2'));
  const order = describeAt(f.bytes, {}).order;
  return Object.fromEntries(order.map((/** @type {string} */ name, /** @type {number} */ i) => [name, draw(table, i, at)]));
}

/** The furthest any point of a font lies from the same point of each master as drawn there. @param {any} font @param {Awaited<ReturnType<typeof otf>>} f @param {any} [options] */
function furthest(font, f, options = {}) {
  let far = 0, points = 0;
  for (const t of exportTargets(font).targets.filter((x) => x.kind === 'master')) {
    const { layers } = resolveExportTarget(font, t, options), view = { glyphs: Object.fromEntries(Object.entries(layers).map(([n, l]) => [n, { layers: { export: l } }])) };
    for (const [name, got] of Object.entries(pointsAt(f, t.userLocation))) {
      if (!layers[name]) continue;
      const want = /** @type {any} */ (glyphOutline(view, name, { flavor: 'cff', keepOverlaps: true })).cubic.map((/** @type {any} */ c) => [c[0].pts[0], ...c.flatMap((/** @type {any} */ s) => s.pts.slice(1))]);
      assert.deepEqual(got.contours.map((c) => c.length), want.map((/** @type {any} */ c) => c.length), `${t.styleName} ${name}`);
      got.contours.forEach((c, i) => c.forEach(([x, y], k) => { points++; far = Math.max(far, Math.abs(x - want[i][k].x), Math.abs(y - want[i][k].y)); }));
    }
  }
  return { far, points };
}

const METRICS = { ascender: 750, capHeight: 700, xHeight: 500, baseline: 0, descender: -250 };
const box = (/** @type {number} */ x, /** @type {number} */ w, h = 500) => ({ closed: true, points: [[x, 0], [x + w, 0], [x + w, h], [x, h]] });
/** @param {Record<string, any>} masters each one's place @param {string[]} tags @param {Record<string, any>} glyphs @param {any} [more] */
const fontOf = (masters, tags, glyphs, more = {}) => /** @type {any} */ ({
  familyName: 'Cube', unitsPerEm: 1000, rev: 0, defaultMaster: Object.keys(masters)[0],
  masters: Object.entries(masters).map(([id, location]) => ({ id, name: id, location, metrics: METRICS })),
  designspace: { axes: tags.map((tag, i) => ({ id: `axis${i}`, tag, name: tag, minimum: 0, default: 0, maximum: 1000, inner: '' })), instances: [], extra: [], extraSources: [], intermediates: [] },
  glyphs: Object.fromEntries(Object.entries(glyphs).map(([name, g], i) => [name, { name, unicodes: [0x61 + i], ...g }])), ...more,
});
const TWO = { Light: { wght: 0 }, Bold: { wght: 1000 } };
const boxes = (/** @type {string} */ name, light = 60, bold = 160) => ({ layers: { Light: makeLayer(name, 'Light', 400, [box(50, light)]), Bold: makeLayer(name, 'Bold', 600, [box(50, bold)]) } });
const refused = async (/** @type {any} */ font, /** @type {RegExp} */ why) => assert.rejects(otf(font), why);

test('variable .otf: tables, outlines, advances, kerning and metrics match the font fontmake builds with cubic curves', async () => {
  const f = await otf(fixtureFont(), FROM);
  assert.equal(f.fileName, EXPECTED.cff2.fileName);
  assert.deepEqual([...f.tables.keys()].sort(), EXPECTED.cff2.tables);
  assert.equal(String.fromCharCode(...f.bytes.subarray(0, 4)), 'OTTO');
  assert.equal(u32(f.tables.get('maxp'), 0), 0x5000);
  for (const want of EXPECTED.cff2.locations) {
    const at = pointsAt(f, want.location), read = describeAt(f.bytes, want.location).glyphs;
    compareAt(f.bytes, want, { outlines: (/** @type {string} */ name) => at[name].cubics, bounds: 0.011, area: 0.0001 });
    // opentype.js draws the same, but for a blended number, which it cuts to a whole one.
    for (const [name, { cubics }] of Object.entries(at)) extentOf(cubics).bounds?.forEach((/** @type {number} */ v, /** @type {number} */ i) => assert.ok(Math.abs(v - read[name].bounds[i]) <= 4, `${name} ${JSON.stringify(want.location)}`));
  }
  assert.ok(f.notes.some((/** @type {string} */ n) => /^Curves are the cubics as drawn/.test(n)) && !f.notes.some((/** @type {string} */ n) => /quadratic|mirrored/.test(n)), f.notes.join('\n'));
  assert.ok(f.notes.some((/** @type {string} */ n) => /^5 glyphs have their components drawn out/.test(n)));
});

test('variable .otf: past its last drawing a glyph goes back to the default master\'s by the end of the axis, as fontmake builds it (#1215)', async () => {
  const f = await otf(endsShort(fixtureFont()), FROM);
  // The expected numbers are of the TrueType font, whose curves are fitted.
  for (const want of EXPECTED.ends) { const at = pointsAt(f, want.location); compareAt(f.bytes, want, { outlines: (/** @type {string} */ name) => at[name].cubics }); }
});

test('variable .otf: at every master each point is where that master has it', async () => {
  const font = fixtureFont(), { far, points } = furthest(font, await otf(font, FROM), FROM);
  assert.ok(points > 300 && far <= 1, `${points} points, the furthest ${far} away`);
});

test('variable .otf: HarfBuzz draws every glyph through the points it has in each master', async () => {
  const font = fixtureFont(), f = await otf(font, FROM);
  let points = 0;
  for (const t of exportTargets(font).targets.filter((x) => x.kind === 'master')) {
    const drawn = shaper(f.bytes, t.userLocation);
    for (const [name, want] of Object.entries(pointsAt(f, t.userLocation))) {
      const got = drawn.points(name);
      for (const [x, y] of want.contours.flat()) { points++; assert.ok(got.some(([a, b]) => Math.abs(a - x) < 0.01 && Math.abs(b - y) < 0.01), `${t.styleName} ${name}: ${x}, ${y}`); }
    }
  }
  assert.ok(points > 300, `${points} points`);
});

test('variable .otf: the error of a rounded change does not grow along a path', async () => {
  // Mid lies half way along Wide's region, so its own change is a half for each odd number Wide adds: 90 steps of the same kind.
  const zigzag = (/** @type {number} */ step) => ({ closed: true, points: [...Array.from({ length: 91 }, (_, i) => [i * step, (i % 2) * 40]), [90 * step, 900], [0, 900]] });
  const at = { Light: { wght: 0, wdth: 0 }, Wide: { wght: 1000, wdth: 0 }, High: { wght: 0, wdth: 1000 }, Mid: { wght: 500, wdth: 1000 } };
  const steps = { Light: 4, Wide: 7, High: 4, Mid: 6 };
  const font = fontOf(at, ['wght', 'wdth'], { a: { layers: Object.fromEntries(Object.entries(steps).map(([m, s]) => [m, makeLayer('a', m, 900, [zigzag(s)])])) } });
  const { far, points } = furthest(font, await otf(font));
  assert.ok(points > 360 && far > 0 && far <= 1, `the furthest is ${far} away`);
});

test('variable .otf: the font box is that of the curves, not of their handles, and each master is rounded before its change is', async () => {
  // Its handles reach 1,000, the curve 750.
  const arch = (/** @type {number} */ x) => ({ closed: true, points: [[x, 0, 'corner'], [x, 1000, 'o'], [x + 300, 1000, 'o'], [x + 300, 0, 'corner']] });
  // Mid is half way along Wide's region: 16 less 11.5 is a change of 4.5, rounded to 5. As drawn, 15.6 less 11.5 gives 4.
  const places = { Light: { wght: 0, wdth: 0 }, Wide: { wght: 1000, wdth: 0 }, High: { wght: 0, wdth: 1000 }, Mid: { wght: 500, wdth: 1000 } };
  const f = await otf(fontOf(places, ['wght', 'wdth'], { a: { layers: Object.fromEntries(Object.entries({ Light: 10, Wide: 13, High: 10, Mid: 15.6 }).map(([m, x]) => [m, makeLayer('a', m, 400, [arch(x)])])) } }));
  const at = (/** @type {{ wght: number, wdth: number }} */ loc) => Math.min(...pointsAt(f, loc).a.contours[0].map(([x]) => x)), head = f.tables.get('head');
  assert.deepEqual(Object.values(places).map(at), [10, 13, 10, 16.5]);
  assert.equal(((u16(head, 42) << 16) >> 16), 750);
});

test('variable .otf: a glyph drawn in fewer masters, or on an intermediate layer, varies over a list of its own', async () => {
  const font = fontOf({ ...TWO, Mid: { wght: 400 } }, ['wght'], { a: boxes('a'), b: boxes('b'), s: boxes('s'), c: boxes('c') });
  font.glyphs.a.layers.Mid = makeLayer('a', 'Mid', 420, [box(50, 90)]);
  font.glyphs.c.layers.Mid = makeLayer('c', 'Mid', 420, [box(50, 90)]);
  font.designspace.intermediates = [{ id: 'i1', name: '{700}', master: 'Light', location: { wght: 700 } }];
  font.glyphs.s.intermediates = { i1: makeLayer('s', 'Light', 450, [box(50, 70)]) };
  // A composite over it has no layer of its own there, and follows it.
  const place = (/** @type {string} */ m) => ({ ...makeLayer('t', m, 500, []), components: [{ id: 'c1', base: 's', transform: [1, 0, 0, 1, 10, 0] }] });
  font.glyphs.t = { name: 't', unicodes: [0x74], layers: { Light: place('Light'), Bold: place('Bold') } };
  const f = await otf(font);
  const stem = (/** @type {string} */ name, /** @type {number} */ wght) => { const [p, q] = pointsAt(f, { wght })[name].contours[0]; return Math.round(Math.abs(q[0] - p[0])); };
  assert.deepEqual([0, 400, 1000].map((w) => stem('a', w)), [60, 90, 160]);
  assert.deepEqual([0, 500, 1000].map((w) => stem('b', w)), [60, 110, 160]);
  for (const name of ['s', 't']) assert.deepEqual([0, 350, 700, 1000].map((w) => stem(name, w)), [60, 65, 70, 160], name);
  const at = pointsAt(f, {});
  assert.deepEqual(['a', 'b', 'c', 's', 't'].map((n) => at[n].list), [0, 1, 0, 2, 2], 'the masters\' own list is the first, and equal ones are one');
  assert.ok(furthest(font, f).far <= 1);
});

test('variable .otf: a glyph that does not vary names no list, though it is drawn in fewer masters and its width varies', async () => {
  const font = fontOf({ ...TWO, Mid: { wght: 400 } }, ['wght'], { a: boxes('a'), b: { layers: { Light: makeLayer('b', 'Light', 200, []), Bold: makeLayer('b', 'Bold', 300, []) } } });
  font.glyphs.a.layers.Mid = makeLayer('a', 'Mid', 420, [box(50, 90)]);
  const f = await otf(font);
  assert.equal(readTable(f.tables.get('CFF2')).strings[2].length, 0);
  // The list that only b has is in HVAR all the same.
  assert.deepEqual([0, 400, 1000].map((wght) => describeAt(f.bytes, { wght }).glyphs.b.advance), [200, 240, 300]);
});

test('variable .otf: more regions than its store holds are refused', () => {
  const glyphs = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => { const g = curve(500, `g${i}`); return { ...g, regions: g.regions.map(([[lo, , hi]], k) => /** @type {[number, number, number][]} */ ([[lo, (1 + i * 500 + k) / 16384, hi]])) }; });
  assert.throws(() => cff2FromGlyphs(glyphs(22), { upm: 1000 }), /^Error: the regions the glyphs vary over take \d+ bytes, and a CFF2 font holds 65535/);
  assert.equal(readTable(cff2FromGlyphs(glyphs(16), { upm: 1000 })).lists.length, 16);
});

test('variable .otf: an empty glyph, one that does not vary, and a font in which nothing does', async () => {
  const empty = (/** @type {string} */ m, /** @type {number} */ w) => makeLayer('b', m, w, []);
  const f = await otf(fontOf(TWO, ['wght'], { a: boxes('a', 60, 60), b: { layers: { Light: empty('Light', 200), Bold: empty('Bold', 300) } } }));
  const table = readTable(f.tables.get('CFF2')), at = pointsAt(f, { wght: 1000 });
  assert.deepEqual([at.a.blends, at.b.contours, table.strings[2].length, table.lists.length], [0, [], 0, 1]);
  assert.equal(describeAt(f.bytes, { wght: 1000 }).glyphs.b.advance, 300);
  assert.equal(describeAt(f.bytes, { wght: 1000 }).glyphs.a.advance, 600);
});

test('variable .otf: the font box and the side bearings are the default master\'s, wherever it stands in the list', async () => {
  const font = fontOf(TWO, ['wght'], { a: { layers: { Light: makeLayer('a', 'Light', 400, [box(50, 60)]), Bold: makeLayer('a', 'Bold', 900, [box(-40, 900)]) } } }), was = await otf(font);
  const turned = await otf({ ...font, masters: [...font.masters].reverse() });
  for (const tag of ['head', 'hhea', 'hmtx']) assert.deepEqual(turned.tables.get(tag), was.tables.get(tag), tag);
});

test('variable .otf: regions that differ on their second axis only are two, and an INDEX past 64 KB reads back', () => {
  const two = { ...curve(2, 'a'), regions: /** @type {[number, number, number][][]} */ ([[[0, 1, 1], [0, 0.5, 1]], [[0, 1, 1], [0, 1, 1]]]) };
  assert.deepEqual(readTable(cff2FromGlyphs([two], { upm: 1000 })).lists, [two.regions]);
  const items = Array.from({ length: 70 }, (_, i) => new Uint8Array(1000).fill(i));
  for (const countBytes of /** @type {(2 | 4)[]} */ ([2, 4])) {
    const b = writeIndex(items, { countBytes });
    assert.equal(b.length, countBytes + 1 + 71 * 3 + 70000);
    assert.deepEqual(countBytes === 2 ? readIndex(b, 0).items : index(b, 0), items);
  }
});

test('variable .otf: the outlines are scaled by the font\'s own em', async () => {
  for (const upm of [1000, 2048]) {
    const f = await otf({ ...fontOf(TWO, ['wght'], { a: boxes('a') }), unitsPerEm: upm });
    assert.deepEqual(readTable(f.tables.get('CFF2')).dict['12 7'], upm === 1000 ? undefined : [1 / 2048, 0, 0, 1 / 2048, 0, 0]);
  }
});

test('variable .otf: the variable italic is the upright slanted at every weight', async () => {
  const font = fontOf(TWO, ['wght'], { a: boxes('a'), b: boxes('b', 30, 80) }, { settings: { font: { derivedStyles: { Light: { angle: 10 } } } } });
  const upright = await otf(font), italic = await otf(font, { italic: true }), lean = Math.tan(Math.PI / 18);
  assert.equal(italic.fileName, 'Cube-Italic-VF.otf');
  for (const wght of [0, 300, 1000]) for (const name of ['a', 'b']) {
    const want = pointsAt(upright, { wght })[name].contours, got = pointsAt(italic, { wght })[name].contours;
    want.forEach((c, i) => c.forEach(([x, y], k) => assert.ok(Math.abs(got[i][k][0] - (x + y * lean)) <= 1 && Math.abs(got[i][k][1] - y) <= 1, `${name} ${wght}`)));
  }
});

test('variable .otf: what only a TrueType font holds does not stop it', async () => {
  const font = fontOf(TWO, ['wght'], { a: boxes('a') }), fontInfo = { openTypeGaspRangeRecords: [{ rangeMaxPPEM: -5, rangeGaspBehavior: [0] }] };
  await assert.rejects(compileVariable(font, { fontInfo }), /openTypeGaspRangeRecords .* has a range up to -5/);
  assert.ok(!(await otf(font, { fontInfo })).tables.has('gasp'));
});

/** A glyph of one curve over `count` regions, every number of it varying. @param {number} count @param {string} name @param {boolean} [backwards] */
function curve(count, name, backwards = false) {
  /** @type {[number, number, number][][]} */
  const regions = Array.from({ length: count }, (_, k) => [[0, (k + 1) / (count + 1), 1]]);
  if (backwards) regions.reverse();
  const row = (/** @type {number} */ v) => [v, ...regions.map(([[, peak]]) => v * 2 + Math.round(peak * 100))];
  return { name, shape: [/** @type {'cubic'[]} */ (['cubic'])], dx: [1, 12, 25, 39].map(row), dy: [2, 16, 31, 47].map(row), regions };
}

test('variable .otf: a charstring never puts more numbers on the stack than it holds, and past that is refused', () => {
  for (const [count, blends, most] of [[1, 2, 13], [84, 2, 511], [85, 3, 431], [250, 4, 507], [506, 8, 513]]) {
    const g = curve(count, 'a'), table = readTable(cff2FromGlyphs([g], { upm: 1000 }));
    for (const at of [0, 0.31, 1]) {
      const got = draw(table, 0, [at]), sum = (/** @type {number[]} */ r) => r.slice(1).reduce((s, d, k) => s + d * scalar(table.lists[0][k], [at]), r[0]);
      got.contours[0].forEach(([x, y], k) => assert.ok(Math.abs(x - sum(g.dx[k])) < 1e-6 && Math.abs(y - sum(g.dy[k])) < 1e-6, `${count} regions at ${at}`));
      assert.ok(got.most <= 513, `${count} regions put ${got.most} on it`);
      assert.deepEqual([got.blends, got.most], [blends, most], `${count} regions`);
    }
  }
  // A number that does not vary takes its place on the stack too: after one, two of 255 regions do not fit in one blend.
  const some = curve(255, 'a'), still = { ...some, dx: some.dx.map((/** @type {number[]} */ row, /** @type {number} */ i) => (i === 1 ? [12, ...some.dx[0].slice(1)] : row)) };
  assert.equal(draw(readTable(cff2FromGlyphs([some], { upm: 1000 })), 0, [0.5]).blends, 6);
  const got = draw(readTable(cff2FromGlyphs([still], { upm: 1000 })), 0, [0.5]);
  assert.ok(got.blends === 6 && got.most <= 513, `${got.blends} blends, ${got.most} on the stack`);
  const g = curve(507, 'wave');
  assert.throws(() => cff2FromGlyphs([g], { upm: 1000 }), /^Error: wave varies over 507 regions, more than one number of a CFF2 font can/);
});

test('variable .otf: the same regions in another order are another list, and each glyph blends by its own', () => {
  const a = curve(3, 'a'), b = curve(3, 'b', true), table = readTable(cff2FromGlyphs([a, b, a], { upm: 1000 }));
  assert.deepEqual(table.lists[1], [...table.lists[0]].reverse());
  assert.deepEqual([0, 1, 2].map((g) => draw(table, g, [0.4]).list), [0, 1, 0]);
  draw(table, 0, [0.4]).contours[0].forEach((p, k) => p.forEach((v, i) => assert.ok(Math.abs(v - draw(table, 1, [0.4]).contours[0][k][i]) < 1e-9)));
  assert.equal(table.storeLength, 8 + 8 + 4 + 3 * 6 + 2 * (6 + 6), 'the length leaves itself out');
});

test('a step, a change or a width past 16 bits is refused with the glyph\'s name, variable and static, and one that fits is written', async () => {
  const wide = (/** @type {number} */ light, /** @type {number} */ bold, width = 400) => {
    const f = fontOf(TWO, ['wght'], { a: boxes('a'), q: boxes('q', light, bold) });
    f.glyphs.q.layers.Light.width = width;
    return f;
  };
  // Each end fits, and the change between them does not.
  await refused(fontOf(TWO, ['wght'], { q: { layers: { Light: makeLayer('q', 'Light', 400, [box(-20000, 100)]), Bold: makeLayer('q', 'Bold', 400, [box(20000, 100)]) } } }), /^Error: export variable: q has a step of 40000 units from one point to the next, or a change of one between the masters, and a CFF2 font holds -32768 to 32767\. Move its points closer to each other\.$/);
  const broad = () => fontOf(TWO, ['wght'], { q: { layers: { Light: makeLayer('q', 'Light', 400, [box(-20000, 40000)]), Bold: makeLayer('q', 'Bold', 400, [box(-20000, 40000)]) } } });
  await refused(broad(), /^Error: export variable: q has a step of -?40000 units/);
  assert.ok(furthest(wide(32000, 100), await otf(wide(32000, 100))).far <= 1);
  const target = (/** @type {any} */ f) => compileTarget(f, exportTargets(f).targets[0], { format: 'otf', now: 0 });
  await assert.rejects(target(broad()), /q has a step of -?40000 units from one point to the next, and a CFF font holds -32768 to 32767/);
  await assert.rejects(target(wide(60, 60, 40000)), /q has an advance width of 40000 units/);
  assert.ok((await target(wide(32000, 100, 32767))).bytes.length);
  for (const v of [40000, 32768, -32769]) assert.throws(() => encodeCharString([v, { op: 22 }]), RangeError);
  assert.deepEqual([...encodeCharString([32767, -32768, { op: 21 }])], [28, 127, 255, 28, 128, 0, 21]);
});
