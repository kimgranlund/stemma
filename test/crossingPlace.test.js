// Where two paths cross, the node of each is put where they cross, also on a curve with a handle on its own node (#1358, src/pathops/js/boolean.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cubicAt } from '../src/core/geometry.js';
import { segmentById, segmentCubic } from '../src/core/model.js';
import { digestOf } from '../src/core/digest.js';
import { inkOutline, jsBackend, pathOps, secondTries } from '../src/pathops/index.js';
import { liveLayer } from '../src/treatments/index.js';
import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { openHost } from '../bin/host.mjs';
import { SIDES, bar, fontWithCrossing, triangle, turned } from './support/crossings.js';
import { H, N } from './support/quadratics.js';
import { tempDir } from './support/tempDirs.js';

/** How far apart the two places of each crossing of a union are, on the two curves that cross. @param {any[]} paths */
function gaps(paths) {
  const r = pathOps.union(paths), layer = /** @type {any} */ ({ paths });
  const on = (/** @type {string} */ id, /** @type {number} */ t) => { const f = /** @type {any} */ (segmentById(layer, id)); return cubicAt(/** @type {any} */ (segmentCubic(f.path, f.seg)), t); };
  return [...r.source.values()].flatMap(({ junction: j }) => { if (!j) return []; const a = on(j.a, j.ta), b = on(j.b, j.tb); return [Math.hypot(a.x - b.x, a.y - b.y)]; });
}
/** The crossings of a union by id, each by how far along the other path's curve it is (the triangle's long side is s3). @param {any[]} paths */
const places = (paths) => Object.fromEntries([...pathOps.union(paths).source].flatMap(([id, { junction: j }]) => (j ? [[id, +(j.a === 's3' ? j.tb : j.ta).toFixed(2)]] : [])));

test('the two places of a crossing agree, over six sides, a bar at many heights and two curves that cross, in every direction and order', () => {
  const before = secondTries();
  for (const [name, handles] of Object.entries(SIDES)) {
    const all = /** @type {number[]} */ ([]), side = triangle(handles);
    for (const y of [0.01, 0.1, 299.9, ...Array.from({ length: 60 }, (_, i) => 0.5 + i * 4.9)]) for (const a of [side, turned(side)]) for (const b of [bar(y), turned(bar(y))]) all.push(...gaps([a, b]), ...gaps([b, a]));
    for (const other of Object.values(SIDES)) for (let d = -60; d < 200; d += 21.9) {
      const across = triangle(other, 40);
      across.points = across.points.map((p) => ({ ...p, x: 300 - p.x + d, y: p.y + d / 3 }));
      all.push(...gaps([side, across]), ...gaps([across, side]));
    }
    assert.ok(all.length > 1000 && Math.max(...all) < 0.1, `${name}: ${all.length} crossings, ${Math.max(...all)} units apart at most`);
  }
  assert.ok(secondTries() > before, 'some were looked for a second time');
});

test('two places that were near enough are left, and where the second look finds nothing either they are the nearest along the outline', () => {
  const sliver = (/** @type {number[][]} */ [a, b, c, d, e]) => ({ id: 'p9', closed: true, points: [N('n91', a[0], a[1]), H('h91', b[0], b[1]), H('h92', c[0], c[1]), N('n92', d[0], d[1]), N('n93', e[0], e[1])] });
  const near = [triangle(SIDES.bentFirst), sliver([[154, 239], [154, 239], [209, 136], [209, 136], [-131, 468]])], from = secondTries();
  assert.ok(Math.max(...gaps(near)) > 0.01);
  assert.equal(secondTries(), from);
  // Two curves that nearly run along each other: the first guesses were up to 0.27 units apart.
  const along = gaps([triangle(SIDES.first), sliver([[66, 249], [66, 249], [222, 62], [222, 62], [-146, 444]])]);
  assert.ok(secondTries() > from && Math.max(...along) < 0.13, String(along));
});

// Recorded with the code of 645e1a54, which put a crossing of such a curve elsewhere.
const ring = (/** @type {number[][]} */ at) => ({ id: 'p9', closed: true, points: at.map(([x, y], i) => (i % 3 ? H(`h${90 + i}`, x, y) : N(`n${91 + i / 3}`, x, y))) });
const NEAR_END = ring([[314.4, 9.7], [314.4, 15.3], [309.9, 19.7], [304.4, 19.7], [298.9, 19.7], [294.4, 15.3], [294.4, 9.7], [294.4, 4.2], [298.9, -0.3], [304.4, -0.3], [309.9, -0.3], [314.4, 4.2]]);
const FURTHER_IN = ring([[308.9, 14], [308.9, 19.6], [304.4, 24], [298.9, 24], [293.4, 24], [288.9, 19.6], [288.9, 14], [288.9, 8.5], [293.4, 4], [298.9, 4], [304.4, 4], [308.9, 8.5]]);

test('an id names the crossing it named, but for two on one curve that stood in the wrong order', () => {
  const side = triangle(SIDES.both);
  assert.deepEqual(places([side, bar(45.3, 20)]), { nx3x92: 0.68, nx3x94: 0.37, nx1x94: 0.78, nx1x92: 0.85 });
  assert.deepEqual(places([side, FURTHER_IN]), { nx3x94: 0.77, nx3x94_1: 0.23 });
  // That code gave { nx3x94_1: 0.54, nx3x94: 0.49 } here: the ids go by the order on the long side, where it had the two turned round.
  assert.deepEqual(places([side, NEAR_END]), { nx3x94: 0.54, nx3x94_1: 0.46 });
});

test('the ink of the test fonts is what it was, and none of their crossings is looked for a second time', async () => {
  const dir = await tempDir('stemma-crossing-'), before = secondTries();
  for (const [from, layers, was] of /** @type {const} */ ([['external', 8, '79d99511cfeb3'], ['export', 60, '0df72ee44259e'], ['glyphs/GlyphsUnitTestSans3.glyphs', 33, '1ab90e6a535f2'], ['glyphs/MontserratStrippedDown.glyphs', 3, '1e8695786a138']])) {
    const { session } = /** @type {any} */ (await openHost({ folder: join(dir, `${from.replace('/', '-')}.stemma`), from: fileURLToPath(new URL(`./fixtures/${from}`, import.meta.url)) }));
    const ink = Object.entries(session.font.glyphs).flatMap(([g, { layers: all }]) => Object.entries(all).map(([m, l]) => [g, m, inkOutline(l).layer.paths.map((p) => p.points.map((q) => [q.id, +q.x.toFixed(4), +q.y.toFixed(4)]))]));
    assert.deepEqual([ink.length, (await digestOf(new TextEncoder().encode(JSON.stringify(ink)))).slice(7, 20)], [layers, was], from);
  }
  assert.equal(secondTries(), before);
});

test('a second look at the same ink counts again, and so does a live layer that is kept', async () => {
  const s = /** @type {any} */ (createSession({ font: fontWithCrossing(), glyph: 'n' }));
  await runCommand(s, 'apply fillLines n --pattern hatch --angle 30 -- Fill');
  const layer = s.font.glyphs.n.layers['m-light'];
  const counted = (/** @type {() => unknown} */ look) => { const from = secondTries(); look(); return secondTries() - from; };
  const plain = structuredClone(layer), first = counted(() => inkOutline(plain));
  assert.ok(first > 0);
  assert.equal(counted(() => inkOutline(plain)), first);
  const env = { font: s.font }, live = () => liveLayer(layer, env), made = counted(live);
  assert.ok(made > 0);
  assert.equal(counted(live), made);
});

test('a backend has to say that it counts, and to give a count', () => {
  const { countsSecondTries, ...silent } = jsBackend;
  assert.throws(() => pathOps.use(silent), /countsSecondTries/);
  const from = secondTries(), was = pathOps.use({ ...jsBackend, name: 'mute', boolean: (/** @type {any[]} */ ...a) => ({ .../** @type {any} */ (jsBackend).boolean(...a), second: undefined }) });
  try { assert.throws(() => pathOps.union([bar(10)]), /mute did not say how many crossings/); } finally { pathOps.use(was); }
  assert.deepEqual([countsSecondTries, secondTries()], [true, from]);
});
