// Quadratic curves with one, two and three handles, and a path of handles only, for the tests that hold that they are kept
// (quadraticKept.test.js) and read as they are (quadraticRead.test.js), with a cubic of two handles as the control.
import assert from 'node:assert/strict';
import { polygonsOf } from '../../src/reference/raster.js';
import { flatPaths } from '../../src/export/outlines.js';
import { readGlif, writeGlif } from '../../src/store/glif.js';

export const N = (id, x, y, more = {}) => ({ id, kind: 'node', nodeType: 'corner', x, y, ...more });
export const H = (id, x, y) => ({ id, kind: 'handle', x, y });
export const Q = { ufoType: 'qcurve' };
export const HANDLES = { cubic: [[400, 150], [220, 300]], 1: [[380, 290]], 2: [[420, 160], [240, 330]], 3: [[430, 100], [380, 280], [190, 340]] };
export const ONLY = [[0, 0], [400, 20], [420, 330], [-10, 300]];
export const KINDS = ['1', '2', '3', 'only'];

/** The path with the curve: from n2 to n3, in the middle of the path's list or closing it. */
export function curved(kind, { place = 'mid', open = false, end = [0, 300] } = {}) {
  if (kind === 'only') return { id: 'p1', closed: true, points: ONLY.map(([x, y], i) => H(`h${i + 1}`, x, y)) };
  const hs = HANDLES[kind].map(([x, y], i) => H(`h${i + 1}`, x, y)), n3 = N('n3', ...end, kind === 'cubic' ? {} : Q), n1 = N('n1', 0, 0), n2 = N('n2', 400, 0);
  return { id: 'p1', closed: !open, points: place === 'close' && !open ? [n3, n1, n2, ...hs] : [n1, n2, ...hs, n3] };
}
/** A path beside it, with a line and a cubic. */
export const beside = (dx = 600) => ({ id: 'p2', closed: true, points: [N('n11', dx, 0), N('n12', dx + 200, 0), H('h11', dx + 260, 100), H('h12', dx + 150, 300), N('n13', dx, 300)] });

/** The curve as places: what UFO says it is, worked out here and not by the code under test. */
export function sampled(points, loop = false) {
  const on = [], mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const list = loop ? [mid(points.at(-1), points[0]), ...points, mid(points.at(-1), points[0])] : points;
  let from = list[0];
  for (let i = 1; i < list.length - 1; i++) {
    const c = list[i], to = i === list.length - 2 ? list[i + 1] : mid(c, list[i + 1]);
    for (let k = 0; k <= 20; k++) { const t = k / 20, u = 1 - t; on.push([0, 1].map((d) => u * u * from[d] + 2 * u * t * c[d] + t * t * to[d])); }
    from = to;
  }
  return on;
}
export const runOf = (kind) => (kind === 'only' ? ONLY : [[400, 0], ...HANDLES[kind], [0, 300]]);

/** The outline as the export draws it, after a save and a read. */
export function drawn(font, layer) {
  const read = readGlif(writeGlif(font.glyphs.n, layer), layer.masterId).layer;
  const paths = (l) => polygonsOf(flatPaths({ paths: l.paths.map((p) => ({ ...p, closed: true })), components: [] }, { glyphs: {} }).closed, 64);
  const flat = (l) => paths(l).flat(2).flatMap((p) => [p.x, p.y]), a = flat(read), b = flat(layer);
  assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-3), 'the file draws what the layer does');
  return paths(read);
}
/** How far the curve is from the outline at most. */
export function away(places, polygons) {
  let worst = 0;
  for (const [x, y] of places) {
    let best = Infinity;
    for (const p of polygons) p.forEach((a, i) => {
      const b = p[(i + 1) % p.length], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L)) : 0;
      best = Math.min(best, Math.hypot(x - a.x - t * dx, y - a.y - t * dy));
    });
    worst = Math.max(worst, best);
  }
  return worst;
}
export const NEAR = 0.15; // the polygons' own coarseness
