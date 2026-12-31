// No operation changes a quadratic curve unasked (docs/design/bezier-editor-spec.md, the plan for #1335). Every layer operation
// of the registry has calls here, on curves with one, two and three handles and on a path of handles only, with a cubic as the
// control. What came out is saved, read again and compared, as the export draws it, with the curve worked out here.
import { lostQuadratic } from '../src/core/quadratic.js';
import { runsAsSteps } from '../src/core/runs.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commitAt } from '../src/canvas/editPlace.js';
import { editPlace } from '../src/core/editPlace.js';
import { QuadraticRefusal } from '../src/core/registry.js';
import { registry } from '../src/kernel/index.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { polygonsOf } from '../src/reference/raster.js';
import { flatPaths } from '../src/export/outlines.js';
import { readGlif, writeGlif } from '../src/store/glif.js';
import { liveLayer, treatmentEnv, treatments } from '../src/treatments/index.js';
import { inkOutline } from '../src/pathops/index.js';
import { makeLayer } from '../src/core/model.js';
import { profileFont } from './helpers.js';
import { runCommand } from '../src/agent/cli.js';
import { replayScript } from '../src/agent/scriptFile.js';
import { createMemoryFS } from '../src/store/fs.js';
import { setup } from './support/files.js';

const N = (id, x, y, more = {}) => ({ id, kind: 'node', nodeType: 'corner', x, y, ...more });
const H = (id, x, y) => ({ id, kind: 'handle', x, y });
const Q = { ufoType: 'qcurve' };
const HANDLES = { cubic: [[400, 150], [220, 300]], 1: [[380, 290]], 2: [[420, 160], [240, 330]], 3: [[430, 100], [380, 280], [190, 340]] };
const ONLY = [[0, 0], [400, 20], [420, 330], [-10, 300]];
const KINDS = ['1', '2', '3', 'only'];

/** The path with the curve: from n2 to n3, in the middle of the path's list or closing it. */
function curved(kind, { place = 'mid', open = false, end = [0, 300] } = {}) {
  if (kind === 'only') return { id: 'p1', closed: true, points: ONLY.map(([x, y], i) => H(`h${i + 1}`, x, y)) };
  const hs = HANDLES[kind].map(([x, y], i) => H(`h${i + 1}`, x, y)), n3 = N('n3', ...end, kind === 'cubic' ? {} : Q), n1 = N('n1', 0, 0), n2 = N('n2', 400, 0);
  return { id: 'p1', closed: !open, points: place === 'close' && !open ? [n3, n1, n2, ...hs] : [n1, n2, ...hs, n3] };
}
/** A path beside it, with a line and a cubic. */
const beside = (dx = 600) => ({ id: 'p2', closed: true, points: [N('n11', dx, 0), N('n12', dx + 200, 0), H('h11', dx + 260, 100), H('h12', dx + 150, 300), N('n13', dx, 300)] });

/** The curve as places: what UFO says it is, worked out here and not by the code under test. */
function sampled(points, loop = false) {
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
const runOf = (kind) => (kind === 'only' ? ONLY : [[400, 0], ...HANDLES[kind], [0, 300]]);

/** The outline as the export draws it, after a save and a read. */
function drawn(font, layer) {
  const read = readGlif(writeGlif(font.glyphs.n, layer), layer.masterId).layer;
  const paths = (l) => polygonsOf(flatPaths({ paths: l.paths.map((p) => ({ ...p, closed: true })), components: [] }, { glyphs: {} }).closed, 64);
  const flat = (l) => paths(l).flat(2).flatMap((p) => [p.x, p.y]), a = flat(read), b = flat(layer);
  assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-3), 'the file draws what the layer does');
  return paths(read);
}
/** How far the curve is from the outline at most. */
function away(places, polygons) {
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
const NEAR = 0.15; // the polygons' own coarseness

/** A session whose n has these paths in both masters, or other ones in the bold. */
function sessionWith(paths, { bold = paths, more = {} } = {}) {
  const font = createSampleFont();
  for (const [id, L] of Object.entries(font.glyphs.n.layers)) Object.assign(L, { paths: structuredClone(id === 'm-light' ? paths : bold), components: [], treatments: [], anchors: [], width: 900, seq: 40 }, structuredClone(more));
  return setup({ font }).session;
}
const light = (s) => s.font.glyphs.n.layers['m-light'];
const edit = (s, op, args) => {
  const r = s.tools.edit([{ op, args: structuredClone(args) }], { glyph: 'n', by: 'person' });
  return r.proposal ? runCommand(s, `accept ${r.proposal}`, { by: 'person' }) : r; // renamePoints and setLayerFrom always propose
};

const kept = 'kept', no = 'refused', gone = 'gone', left = 'left';
const at = (f) => (run) => run.map(f);
const last = (f) => (run) => run.map((p, i) => (i === run.length - 1 ? f(p) : p));
const same = (x) => ({ 1: x, 2: x, 3: x });
/**
 * Every layer operation, with calls that aim at the curve and calls beside it: the arguments, what should come of it for each
 * number of handles (kept where nothing is said), and what the layer needs for it. A call that names a node of p1 has no
 * sense on a path of handles only and is left out there, unless only says what comes of it.
 * left: the treatment is not baked, and says why. nothing: the cubic control is not changed either, for the reason given.
 */
const CALLS = {
  insertNode: [[{ segment: 's3', at: { t: 0.5 } }, same(no)], [{ segment: 's2', at: { t: 0.5 } }], [{ segment: 's13', at: { t: 0.5 } }]],
  insertNodeAtExtremum: [[{ segment: 's3', axis: 'any' }, same(no), { nothing: 'the cubic has no extremum inside' }], [{ segment: 's13', axis: 'any' }]],
  splitPath: [[{ segment: 's3', at: { t: 0.5 } }, same(no)], [{ segment: 's2', at: { t: 0.5 } }]],
  deleteNodes: [[{ ids: ['n3'] }, same(no)], [{ ids: ['n2'] }, same(no)], [{ ids: ['n1'] }], [{ ids: ['n13'] }], [{ ids: ['n1', 'n2', 'n3'] }, same(gone)]],
  moveNodes: [
    [{ ids: ['n3'], dx: 0, dy: 8 }, { 1: last(([x, y]) => [x, y + 8]), 2: (r) => r.map(([x, y], i) => (i >= r.length - 2 ? [x, y + 8] : [x, y])), 3: last(([x, y]) => [x, y + 8]) }],
    [{ ids: ['n1'], dx: 0, dy: -8 }], [{ ids: ['n12'], dx: 0, dy: -8 }]],
  nudgeNodes: [[{ ids: ['n3'], dx: 10, dy: 0 }, 'any'], [{ ids: ['n1'], dx: 10, dy: 0 }], [{ ids: ['n12'], dx: 10, dy: 0 }]],
  alignPoints: [[{ ids: ['n2', 'n3'], axis: 'y' }, 'any'], [{ ids: ['n1', 'n12'], axis: 'x' }]],
  moveHandle: [[{ id: 'h1', dx: 12, dy: 0 }, same((r) => r.map(([x, y], i) => (i === 1 ? [x + 12, y] : [x, y])))], [{ id: 'h11', dx: 12, dy: 0 }]],
  setNodeType: [[{ ids: ['n3'], type: 'smooth' }, { 2: no }], [{ ids: ['n13'], type: 'smooth' }]],
  balanceHandles: [[{ segments: ['s3'] }, { 2: no }], [{ segments: ['s13'] }]],
  setTension: [[{ segments: ['s3'], tension: 0.5 }, { 2: no }], [{ segments: ['s13'], tension: 0.5 }]],
  deleteHandles: [[{ ids: ['h1'] }, same(no), { only: no }], [{ ids: ['h11'] }]],
  addHandle: [[{ id: 'n2', side: 'out', x: 420, y: 40 }, same(no)], [{ id: 'n3', side: 'in', x: 100, y: 310 }, same(no)], [{ id: 'n1', side: 'out', x: 100, y: -50 }]],
  reshapeSegment: [[{ segment: 's3', dx: 0, dy: 10 }, same(no)], [{ segment: 's13', dx: 0, dy: 10 }]],
  lineToCurve: [[{ segment: 's2' }], [{ segment: 's12' }]],
  curveToLine: [[{ segment: 's3' }, same(gone)], [{ segment: 's13' }]],
  openPathAtNode: [[{ id: 'n3' }], [{ id: 'n2' }], [{ id: 'n1' }], [{ id: 'n12' }]],
  setStartNode: [[{ id: 'n3' }, {}, { nothing: 'it is the start already where the curve closes the path' }], [{ id: 'n2' }], [{ id: 'n12' }]],
  reversePath: [[{ path: 'p1' }, {}, { only: kept }], [{ path: 'p2' }]],
  correctDirection: [[{}, {}, { flip: true, only: kept }]],
  addExtremes: [[{ paths: ['p1'] }, { 2: no }, { nothing: 'the cubic has no extremum inside', only: kept }], [{ paths: ['p2'] }]],
  tidyPaths: [[{}, {}, { spare: true, only: kept }]],
  transformPoints: [
    [{ matrix: [1, 0, 0.2, 1, 10, 0] }, same(at(([x, y]) => [x + 0.2 * y + 10, y])), { only: at(([x, y]) => [x + 0.2 * y + 10, y]) }],
    [{ ids: ['n11', 'n12'], matrix: [1, 0, 0, 1, 10, 0] }]],
  offsetPaths: [[{ distance: 10 }, 'any', { only: kept }], [{ distance: 10, paths: ['p2'] }]],
  splitCorner: [[{ id: 'n15', distance: 10 }, {}, { notch: [N('n15', 800, 100)], only: kept }]],
  joinCorner: [[{ ids: ['n15', 'n17'] }, {}, { notch: [N('n15', 800, 90), N('n17', 810, 100)], only: kept }]],
  convertPathsToShadow: [[{ offset: 40, angle: -45 }, same(no), { only: no }]],
  removeOverlap: [[{}, same(no), { overlap: true, only: no }], [{ paths: ['p2', 'p3'] }, {}, { overlap: true }]],
  closePath: [[{ path: 'p1' }, {}, { open: true }]],
  connectEnds: [[{ a: 'n1', b: 'n3' }, {}, { open: true }]],
  addPathPoints: [[{ id: 'n3', points: [[-100, 150]] }, {}, { open: true }], [{ id: 'n1', points: [[-100, 150]] }, {}, { open: true }]],
  deletePath: [[{ path: 'p1' }, same(gone), { only: gone }], [{ path: 'p2' }]],
  setPathOrder: [[{ order: ['p2', 'p1'] }, {}, { only: kept }]],
  renamePoints: [[{ path: 'p1', map: { n1: 'n21', n2: 'n22', n3: 'n23' } }], [{ path: 'p2', map: { n11: 'n21' } }]],
  setLayerFrom: [[{ from: 'Bold', to: 'Light' }, {}, { only: kept, other: true }]],
  setSidebearings: [[{ left: 60, right: 60 }, 'any', { only: 'any' }]],
  setWidth: [[{ width: 700 }, {}, { only: kept }]],
  addPath: [[{ points: [[100, 400], [200, 400], [200, 500]], closed: true }, {}, { only: kept }]],
  addRectangle: [[{ x: 60, y: 400, width: 40, height: 100 }, {}, { only: kept }]],
  addEllipse: [[{ cx: 300, cy: 500, rx: 50, ry: 60 }, {}, { only: kept }]],
  addStroke: [[{ points: [[80, 400], [80, 700]], width: 40 }, {}, { only: kept }]],
  addAnchor: [[{ name: 'exit', x: 300, y: 700 }, {}, { only: kept }]],
  addMissingAnchors: [[{}, {}, { only: kept, nothing: 'an n without accents needs none' }]],
  setAnchor: [[{ id: 'a4', x: 300, y: 650 }, {}, { only: kept }]],
  moveAnchor: [[{ id: 'a4', dx: 12, dy: 0 }, {}, { only: kept }]],
  renameAnchor: [[{ id: 'a4', name: 'bottom' }, {}, { only: kept }]],
  deleteAnchor: [[{ id: 'a4' }, {}, { only: kept }]],
  addComponent: [[{ base: 'v', x: 120, y: 0 }, {}, { only: kept }]],
  moveComponent: [[{ id: 'c3', dx: 20, dy: 0 }, {}, { only: kept }]],
  setComponentTransform: [[{ id: 'c3', transform: [1, 0, 0, 1, 130, 0] }, {}, { only: kept }]],
  setComponentBinding: [[{ id: 'c3', mode: 'manual' }, {}, { only: kept }]],
  setComponentValues: [[{ id: 'c3', values: { Height: 80 } }, {}, { only: kept, smart: true }]],
  deleteComponent: [[{ id: 'c3' }, {}, { only: kept }]],
  decomposeComponents: [[{ ids: ['c3'] }, {}, { only: kept }]],
  attachTreatment: [[{ type: 'roundCorner', target: { node: 'n11' } }, {}, { only: kept }], [{ type: 'roundCorner', target: { node: 'n3' } }]],
  setTreatmentParams: [[{ id: 't1', set: { radius: 12 } }, {}, { only: kept, treated: 'n11' }]],
  detachTreatment: [[{ ids: ['t1'] }, {}, { only: kept, treated: 'n11' }]],
  bakeTreatments: [[{ ids: ['t1'] }, {}, { only: kept, treated: 'n11' }], [{ ids: ['t1'] }, same(left), { treated: 'n3', only: false }]],
  deleteHatchMark: [[{}, {}, { only: kept, hatched: true }]],
  addImage: [[{ image: `sha256:${'0'.repeat(64)}`, height: 700 }, {}, { only: kept }]],
  setImage: [[{ x: 40 }, {}, { only: kept, image: true }]],
  deleteImage: [[{}, {}, { only: kept, image: true }]],
};

/** The font for one call. */
function start(kind, place, need = {}) {
  const p1 = curved(kind, { place, open: need.open }), paths = [p1, beside()];
  if (need.overlap) paths.push({ ...beside(700), id: 'p3', points: beside(700).points.map((p) => ({ ...p, id: p.id.replace('1', '3') })) });
  if (need.flip) paths[1].points = [paths[1].points[0], ...paths[1].points.slice(1).reverse()];
  if (need.spare) paths[1].points.splice(1, 0, N('n14', 700, 0));
  if (need.notch) paths[1] = { id: 'p2', closed: true, points: [N('n11', 600, 0), N('n12', 900, 0), N('n13', 900, 300), N('n14', 800, 300), ...need.notch, N('n16', 600, 100)] };
  if (need.hatched) paths[1].perMaster = 'bakedHatch';
  const image = need.image ? { backgroundImage: { image: `sha256:${'0'.repeat(64)}`, x: 0, y: 0, height: 700, opacity: 0.5 } } : {};
  const s = sessionWith(paths, { bold: need.other ? [p1, { ...beside(), points: beside().points.map((p) => ({ ...p, x: p.x + 5 })) }] : paths, more: {
    anchors: [{ id: 'a4', name: 'top', x: 200, y: 700 }], components: need.other ? [] : [{ id: 'c3', base: 'v', transform: [1, 0, 0, 1, 1000, 0] }], ...image,
    treatments: need.treated ? [{ id: 't1', type: 'roundCorner', target: { node: need.treated }, params: { radius: 8 } }] : [],
  } });
  if (need.smart) s.font.glyphs.v.axes = [{ name: 'Height', min: 0, max: 100 }];
  return s;
}
const aimsAtNodes = (args) => /"(n[1-3]|n2[1-3]|s[1-3]|h1)"/.test(JSON.stringify(args));

test('every layer operation of the registry has its calls, and says in its definition when it may take a quadratic curve', () => {
  const names = registry.list().filter((o) => o.scope === 'layer').map((o) => o.name).sort();
  assert.deepEqual(Object.keys(CALLS).sort(), names);
  assert.deepEqual(names.filter((n) => registry.get(n).quadratic).map((n) => `${n} ${registry.get(n).quadratic}`), ['alignPoints moves', 'curveToLine replaces', 'deleteNodes withPath', 'deletePath replaces', 'moveHandle moves', 'moveNodes moves', 'nudgeNodes moves', 'offsetPaths moves', 'setLayerFrom replaces', 'setSidebearings moves', 'transformPoints moves']);
});

for (const [op, calls] of Object.entries(CALLS)) test(`${op} keeps a quadratic curve, or refuses it by name`, () => {
  const problems = [];
  calls.forEach(([args, expected = {}, need = {}], n) => {
    for (const place of need.open ? ['mid'] : ['mid', 'close']) {
      const control = start('cubic', place, need), was = JSON.stringify(light(control));
      let why = '';
      try { edit(control, op, args); } catch (e) { why = e.message; }
      if (!need.nothing && JSON.stringify(light(control)) === was) problems.push(`call ${n + 1}, ${place}: the cubic control did not change ${why}`);
      for (const kind of KINDS) {
        const want = kind === 'only' ? need.only ?? (aimsAtNodes(args) || need.open ? null : kept) : typeof expected === 'string' ? expected : expected[kind] ?? kept;
        if (!want) continue;
        const s = start(kind, place, need), before = JSON.stringify(s.font.glyphs.n.layers), say = (t) => problems.push(`call ${n + 1}, ${kind} ${place}: ${t}`);
        let error = null;
        try { edit(s, op, args); } catch (e) { error = e; }
        if (want === no) {
          if (!error) say('was not refused');
          else if (!new RegExp(`${kind === 'only' ? 'p1' : 's3'} is a quadratic`).test(error.message)) say(`refused with: ${error.message}`);
          if (JSON.stringify(s.font.glyphs.n.layers) !== before) say('a refusal changed a master');
          // The curve in the bold alone, a cubic in the light: the light must not go ahead without it.
          if (kind === 'only') continue;
          const half = start(kind, place, need), L = light(half);
          L.paths = structuredClone(light(start('cubic', place, need)).paths);
          const was = JSON.stringify(half.font.glyphs.n.layers);
          try { half.tools.edit([{ op, args: structuredClone(args) }], { glyph: 'n', by: 'person', allMasters: true }); say('was done where one master alone has the curve'); } catch (e) { if (!/quadratic/.test(e.message)) say(`with the curve in one master: ${e.message}`); }
          if (JSON.stringify(half.font.glyphs.n.layers) !== was) say('changed the master without the curve');
          continue;
        }
        if (want === left) { if (!/cannot bake t1 at n3 .*quadratic/.test(error?.message ?? '') || JSON.stringify(s.font.glyphs.n.layers) !== before) say(`was baked, or left for another reason: ${error?.message}`); continue; }
        if (error) { say(`failed: ${error.message}`); continue; }
        if (want === 'any') { // moved as the operation has it: the same points, and still one curve through them
          const was = JSON.parse(before)['m-light'].paths[0].points, now = light(s).paths[0].points, on = kind === 'only' ? was.map((p) => p.id) : ['n2', ...was.filter((p) => p.kind === 'handle').map((p) => p.id), 'n3'];
          if (now.map((p) => p.id).join() !== was.map((p) => p.id).join()) say('its points are not the same ones');
          if (JSON.stringify(now) === JSON.stringify(was)) say('nothing moved');
          const far = away(sampled(on.map((id) => { const p = now.find((q) => q.id === id); return [p.x, p.y]; }), kind === 'only'), drawn(s.font, light(s)));
          if (far > NEAR) say(`the curve is ${far.toFixed(1)} units off its own points`);
          continue;
        }
        const far = away(sampled(typeof want === 'function' ? want(runOf(kind)) : runOf(kind), kind === 'only'), drawn(s.font, light(s)));
        if (want === gone ? far < 5 : far > NEAR) say(`the curve is ${far.toFixed(1)} units off`);
      }
    }
  });
  assert.deepEqual(problems, []);
});

/** A layer with one path, and what the operation makes of it. */
const alone = (points, op, args, { closed = false, more = [] } = {}) => {
  const s = sessionWith([{ id: 'p1', closed, points: structuredClone(points) }, ...more]);
  edit(s, op, args);
  return { s, layer: light(s), paths: light(s).paths };
};
const curve = (kind, move = ([x, y]) => [x, y]) => HANDLES[kind].map((p, i) => H(`h${i + 1}`, ...move(p)));

test('ends less than half a unit apart meet where the curve has its own end, of one path and of two', () => {
  for (const kind of ['1', '2', '3']) {
    // The curve ends the path; its start is 0.3 off, and it is the start that gives way.
    let { s, layer, paths } = alone([N('n3', 0.3, 300), N('n1', 0, 0), N('n2', 400, 0), ...curve(kind), N('n4', 0, 300, Q)], 'closePath', { path: 'p1' });
    assert.deepEqual([paths[0].points.length, paths[0].points[0].x, paths[0].points[0].y, paths[0].points[0].ufoType], [3 + HANDLES[kind].length, 0, 300, 'qcurve'], `${kind}: closePath, the curve ends there`);
    assert.ok(away(sampled(runOf(kind)), drawn(s.font, layer)) < NEAR);
    // The curve starts the path; the end is 0.3 off.
    ({ s, layer, paths } = alone([N('n2', 400, 0), ...curve(kind), N('n3', 0, 300, Q), N('n1', 0, 0), N('n4', 400.3, 0)], 'closePath', { path: 'p1' }));
    assert.deepEqual([paths[0].points[0].x, paths[0].points[0].ufoType], [400, undefined], `${kind}: closePath, the curve starts there`);
    assert.ok(away(sampled(runOf(kind)), drawn(s.font, layer)) < NEAR);
    // connectEnds of the two ends of one path closes it the same way.
    ({ s, layer, paths } = alone([N('n3', 0.3, 300), N('n1', 0, 0), N('n2', 400, 0), ...curve(kind), N('n4', 0, 300, Q)], 'connectEnds', { a: 'n4', b: 'n3' }));
    assert.deepEqual([paths[0].closed, paths[0].points[0].x, paths[0].points[0].ufoType], [true, 0, 'qcurve']);
    assert.ok(away(sampled(runOf(kind)), drawn(s.font, layer)) < NEAR, `${kind}: connectEnds of one path`);
    // Two paths, the curve at the end of the first or at the start of the second.
    const tail = { id: 'p2', closed: false, points: [N('n5', 0.3, 300), N('n6', -200, 300)] };
    ({ s, layer, paths } = alone([N('n1', 0, 0), N('n2', 400, 0), ...curve(kind), N('n3', 0, 300, Q)], 'connectEnds', { a: 'n3', b: 'n5' }, { more: [tail] }));
    assert.equal(paths.length, 1);
    assert.ok(away(sampled(runOf(kind)), drawn(s.font, layer)) < NEAR, `${kind}: connectEnds, the curve ends there`);
    const head = { id: 'p2', closed: false, points: [N('n5', 600, 0), N('n6', 400.3, 0)] };
    ({ s, layer, paths } = alone([N('n2', 400, 0), ...curve(kind), N('n3', 0, 300, Q)], 'connectEnds', { a: 'n6', b: 'n2' }, { more: [head] }));
    assert.equal(paths.length, 1);
    assert.ok(away(sampled(runOf(kind)), drawn(s.font, layer)) < NEAR, `${kind}: connectEnds, the curve starts there`);
  }
});

test('two curves whose ends are less than half a unit apart are not joined, since one of them would change', () => {
  const s = sessionWith([{ id: 'p1', closed: false, points: [N('n1', 0, 0), H('h1', 100, 50), N('n2', 200, 0, Q)] }, { id: 'p2', closed: false, points: [N('n3', 200.3, 0), H('h2', 300, 50), N('n4', 400, 0, Q)] }]);
  const was = JSON.stringify(light(s));
  assert.throws(() => edit(s, 'connectEnds', { a: 'n2', b: 'n3' }), /s4 is a quadratic curve/);
  assert.equal(JSON.stringify(light(s)), was);
});

test('two curves at the same places answer each for itself, in one direction and in the other', () => {
  for (const kind of ['1', '2', '3']) for (const turned of [false, true]) {
    const one = curved(kind), twin = { id: 'p2', closed: true, points: one.points.map((p) => ({ ...p, id: p.id.replace(/^(.)/, '$15') })) };
    if (turned) { twin.points = [twin.points[0], ...twin.points.slice(1).reverse()]; for (const p of twin.points) delete p.ufoType; twin.points.find((p) => p.id === 'n52').ufoType = 'qcurve'; }
    const s = sessionWith([one, twin]), was = JSON.stringify(light(s));
    assert.throws(() => edit(s, 'deleteNodes', { ids: ['n3'] }), /is a quadratic curve/, `${kind} ${turned}`);
    assert.equal(JSON.stringify(light(s)), was);
    edit(s, 'curveToLine', { segment: 's3' });
    assert.deepEqual(light(s).paths[1], JSON.parse(was).paths[1], 'curveToLine takes the one it names');
  }
});

test('of two paths with curves at the same places, either is deleted whole and the other stays', () => {
  for (const kind of ['1', '2', '3']) for (const which of [['n1', 'n2', 'n3'], ['n51', 'n52', 'n53']]) {
    const one = curved(kind), twin = { id: 'p2', closed: true, points: one.points.map((p) => ({ ...p, id: p.id.replace(/^(.)/, '$15') })) }, s = sessionWith([one, twin]);
    edit(s, 'deleteNodes', { ids: which });
    assert.deepEqual(light(s).paths, [which[0] === 'n1' ? twin : one], `${kind} ${which}`);
  }
});

// A smooth or tangent node where the curve starts, and a move of a point beside it: the node would turn the curve's handle.
const SMOOTH = [N('n1', 0, 0), H('h8', 150, -60), H('h9', 380, -120), N('n2', 400, 0, { nodeType: 'smooth' })], TANGENT = [N('n1', 0, 0), N('n2', 400, 0, { nodeType: 'tangent' })];
test('a move of a point beside a curve does not turn its handle through a smooth or tangent node; one that names the curve does', () => {
  const along = { 1: [[520, 0]], 2: [[520, 0], [500, 300]], 3: [[520, 0], [500, 200], [300, 340]], cubic: [[520, 0], [500, 300]] };
  for (const kind of ['cubic', '1', '2', '3']) for (const [before, list, op, args] of [
    [SMOOTH, HANDLES, 'moveHandle', { id: 'h9', dx: 40, dy: 0 }],
    [TANGENT, along, 'moveNodes', { ids: ['n1'], dx: 0, dy: -40 }], [TANGENT, along, 'nudgeNodes', { ids: ['n1'], dx: 0, dy: 10 }], [TANGENT, along, 'transformPoints', { ids: ['n1'], matrix: [1, 0, 0, 1, 0, -40] }],
  ]) {
    const hs = list[kind].map((p, i) => H(`h${i + 1}`, ...p)), s = sessionWith([{ id: 'p1', closed: true, points: [...before, ...hs, N('n3', 0, 300, kind === 'cubic' ? {} : Q)] }]);
    const was = JSON.stringify(light(s)), what = `${op} on ${kind}`, run = () => light(s).paths[0].points.slice(before.length - 1).map((p) => [p.x, p.y]), first = run();
    let why = '';
    try { edit(s, op, args); } catch (e) { why = e.message; }
    if (kind === 'cubic') { if (op !== 'transformPoints') assert.notDeepEqual(run(), first, `${what}: the control's handle turns`); continue; }
    if (why) { assert.match(why, /s3 is a quadratic curve/, what); assert.equal(JSON.stringify(light(s)), was, what); } else assert.deepEqual(run(), first, what);
    if (kind === '2' && op !== 'transformPoints') assert.ok(why, `${what} is refused`);
  }
  const s = sessionWith([{ id: 'p1', closed: true, points: [...SMOOTH, ...curve('2'), N('n3', 0, 300, Q)] }]);
  edit(s, 'moveNodes', { ids: ['h9', 'h1'], dx: 10, dy: 0 });
  assert.equal(light(s).paths[0].points.find((p) => p.id === 'h1').ufoType, undefined);
  edit(s, 'setSidebearings', { left: 90 });
  assert.equal(light(s).paths[0].points.find((p) => p.id === 'n1').x, 90, 'one that moves every point moves the curve');
});

// The stem of the review: a tangent node where the curve starts, and handles in line with the stem.
const FOOT = [N('n1', 0, 0), N('n2', 0, 400, { nodeType: 'tangent' }), H('h1', 0, 500), H('h2', 100, 600), N('n3', 200, 600, Q), N('n4', 200, 0)];
test('a move that turns a curve by less than rounding does leaves it exactly where it was, with rounding or without', () => {
  const kept = FOOT.slice(1, 5), of = (l) => l.paths[0].points.filter((p) => kept.some((k) => k.id === p.id));
  for (const [op, args] of [['nudgeNodes', { ids: ['n1'], dx: 1, dy: 0 }], ['moveNodes', { ids: ['n/Light/p1/n1'], dx: -1, dy: 0 }]]) {
    assert.deepEqual(of(alone(FOOT, op, args, { closed: true }).layer), kept, op);
    const raw = structuredClone(light(sessionWith([{ id: 'p1', closed: true, points: FOOT }])));
    assert.deepEqual(of(registry.get(op).fn(raw, { ...args, ids: ['n1'] }).layer), kept, `${op}, not rounded`);
  }
  const small = structuredClone(light(sessionWith([{ id: 'p1', closed: true, points: FOOT }])));
  assert.equal(registry.get('moveHandle').fn(small, { id: 'h2', dx: 0.3, dy: 0 }).layer.paths[0].points[3].x, 100.3, 'a small move of the curve itself stays');
  const slant = [N('n1', 0, 0), H('h8', 150, -60), H('h9', 300, -133), N('n2', 400, -100, { nodeType: 'smooth' }), H('h1', 497, -68), H('h2', 600, 200), N('n3', 0, 300, Q)];
  assert.deepEqual(alone(slant, 'moveHandle', { id: 'h9', dx: -30, dy: -10, keepAngle: true }, { closed: true }).paths[0].points.slice(3), slant.slice(3));
  assert.throws(() => alone(FOOT, 'nudgeNodes', { ids: ['n1'], dx: 10, dy: 0 }, { closed: true }), /s3 is a quadratic curve, .* so nothing was changed; the move would turn its handle, so make the node between them a corner first, or move the curve's own points too/);
  // Both ways out work.
  const s = sessionWith([{ id: 'p1', closed: true, points: FOOT }]);
  edit(s, 'setNodeType', { ids: ['n2'], type: 'corner' });
  edit(s, 'nudgeNodes', { ids: ['n1'], dx: 10, dy: 0 });
  edit(sessionWith([{ id: 'p1', closed: true, points: FOOT }]), 'nudgeNodes', { ids: ['n/Light/p1/n1', 'n/Light/p1/h1'], dx: 10, dy: 0 });
});

test('an operation that puts another drawing in place takes its curve as it is, however near the old one', () => {
  const s = sessionWith([{ id: 'p1', closed: true, points: FOOT }], { bold: [{ id: 'p1', closed: true, points: FOOT.map((p) => ({ ...p, x: p.x + 0.3 })) }] });
  const { layer } = registry.get('setLayerFrom').fn(light(s), { from: 'Bold', to: 'Light' }, { font: s.font });
  assert.deepEqual(layer.paths[0].points.map((p) => p.x), FOOT.map((p) => p.x + 0.3));
  // So does a move of the whole layer, which names no point.
  assert.deepEqual(registry.get('transformPoints').fn(light(s), { matrix: [1, 0, 0, 1, 0.3, 0] }).layer.paths[0].points.map((p) => p.x), FOOT.map((p) => p.x + 0.3));
});

test('changing the type of a node beside a curve goes through where rounding leaves the curve as it was, both ways, and not where it turns', () => {
  const beside = (type, y) => [N('n1', 0, 0), H('h8', 150, -60), H('h9', 300, y), N('n2', 400, -100, { nodeType: type }), H('h1', 497, -68), H('h2', 600, 200), N('n3', 0, 300, Q)];
  for (const type of ['corner', 'smooth']) assert.deepEqual(alone(beside(type, -133), 'setNodeType', { ids: ['n2'], type: 'smooth' }, { closed: true }).paths[0].points.slice(3).map(({ x, y }) => [x, y]), beside(type, -133).slice(3).map(({ x, y }) => [x, y]), type);
  const s = sessionWith([{ id: 'p1', closed: true, points: beside('smooth', -133) }]);
  for (const type of ['corner', 'smooth', 'corner', 'smooth']) edit(s, 'setNodeType', { ids: ['n2'], type });
  assert.deepEqual(light(s).paths[0].points.slice(4).map(({ x, y }) => [x, y]), [[497, -68], [600, 200], [0, 300]]);
  // Two units off the line turns the handle by more than rounding takes back.
  assert.throws(() => alone(beside('corner', -135), 'setNodeType', { ids: ['n2'], type: 'smooth' }, { closed: true }), /s\d is a quadratic curve/);
});

test('a drag let go after another glyph came into view is refused in every master, whichever has the curve', () => {
  const stem = (more) => [{ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 0, 400, { nodeType: 'tangent' }), H('h1', 0, 500), H('h2', 100, 600), N('n3', 200, 600, more), N('n4', 200, 0)] }];
  const step = [{ op: 'moveNodes', args: { ids: ['n1'], dx: 10, dy: 0 } }];
  for (const [here, there] of [[Q, {}], [{}, Q], [Q, Q], [{}, {}]]) {
    const s = sessionWith(stem(here), { bold: stem(there) });
    s.canvas.setGlyph('n'); s.canvas.setAllMasters(true);
    const at = editPlace(s), was = JSON.stringify(s.font.glyphs.n), steps = s.state.undoStack.length;
    s.canvas.setGlyph('o');
    if (here === Q || there === Q) {
      assert.throws(() => commitAt(s, at, step, 'Move'), QuadraticRefusal);
      assert.deepEqual([JSON.stringify(s.font.glyphs.n), s.state.undoStack.length], [was, steps]);
    } else {
      commitAt(s, at, step, 'Move');
      assert.deepEqual(['m-light', 'm-bold'].map((m) => s.font.glyphs.n.layers[m].paths[0].points[0].x), [10, 10]);
    }
  }
});

test('a refusal says which layer has the curve when it is not the one in view, and names paths only where that helps', () => {
  const all = (s, op, args) => { try { s.tools.edit([{ op, args }], { glyph: 'n', by: 'person', allMasters: true }); } catch (e) { return e.message.split('\n')[0]; } return 'done'; };
  const kept = 'which Stemma keeps as it is and does not edit, so nothing was changed';
  assert.equal(all(sessionWith([curved('cubic')], { bold: [curved('2')] }), 'setTension', { segments: ['s3'], tension: 0.5 }), `setTension: s3 is a quadratic curve in Bold, ${kept}`);
  assert.equal(all(sessionWith([curved('2')]), 'setTension', { segments: ['s3'], tension: 0.5 }), `setTension: s3 is a quadratic curve, ${kept}`);
  const s = sessionWith([curved('cubic')]);
  s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: 'n', name: 'Height', min: 0, max: 100 } }, { op: 'addSmartLayer', args: { glyph: 'n', location: { Height: 0 } } }], { by: 'person' });
  s.font.glyphs.n.smartLayers['m-light'][0].paths = [curved('2')];
  const was = JSON.stringify(s.font.glyphs.n);
  assert.match(all(s, 'insertNode', { segment: 's3', at: { t: 0.5 } }), /^insertNode: s3 is a quadratic curve in smart layer \S+ of master Light, which/);
  assert.equal(JSON.stringify(s.font.glyphs.n), was);
  const wave = { id: 'p2', closed: true, points: [N('n11', 600, 0), H('h11', 700, 200), H('h12', 800, 200), N('n12', 900, 0)] };
  assert.match(all(sessionWith([curved('2'), wave]), 'convertPathsToShadow', { offset: 20 }), /; name the other paths in paths$/);
  assert.match(all(sessionWith([curved('cubic'), wave], { bold: [curved('2'), wave] }), 'convertPathsToShadow', { offset: 20 }), /in Bold, .*; name the other paths in paths$/);
  for (const [paths, args] of [[[curved('2')], {}], [[curved('2'), wave], { paths: ['p1'] }]]) assert.match(all(sessionWith(paths), 'convertPathsToShadow', { offset: 20, ...args }), new RegExp(`${kept}$`));
});

test('closing a path on a node with a mark that said nothing there leaves the cubic that ends at it a cubic', () => {
  const { layer } = alone([N('n1', 0, 0, Q), N('n2', 300, 0), H('h1', 300, 200), H('h2', 100, 200), N('n3', 0, 0)], 'closePath', { path: 'p1' });
  assert.deepEqual([layer.paths[0].closed, layer.paths[0].points.filter((p) => p.ufoType)], [true, []]);
});

test('an operation that may move a curve may not take a point from it, or its mark', () => {
  const was = { paths: [curved('2')] }, less = structuredClone(was), bare = structuredClone(was);
  less.paths[0].points = less.paths[0].points.filter((p) => p.id !== 'h1');
  for (const p of bare.paths[0].points) delete p.ufoType;
  for (const draft of [less, bare]) for (const named of [null, new Set(['h1', 'n3'])]) assert.equal(lostQuadratic(was, draft, 'moves', named)?.end?.id, 'n3');
  assert.equal(lostQuadratic(was, was, 'moves', new Set(['n1'])), null);
});

test('a copy refuses a curve that the paste would draw as another, and takes one of one handle and what is beside it', () => {
  const copy = (kind, ids) => { const { font } = sessionWith([curved(kind)]); return { font, r: runsAsSteps(font, font.glyphs.n, ids) }; };
  for (const kind of ['2', '3']) for (const ids of [['n2', 'n3'], ['n1', 'n2', 'n3']]) assert.match(copy(kind, ids).r.error, /^s3 is a quadratic curve, which a copy would change, so nothing was copied; .* \(in /, `${kind} ${ids}`);
  assert.equal(copy('2', ['n1', 'n2']).r.steps.length, 1);
  assert.equal(copy('cubic', ['n2', 'n3']).r.steps.length, 1);
  const { r } = copy('1', ['n2', 'n3']), s = sessionWith([]);
  edit(s, 'addPath', { closed: false, points: r.steps[0].args.points });
  assert.ok(away(sampled(runOf('1')), drawn(s.font, light(s))) < NEAR);
});

test('a handle that belongs to no segment is not called a quadratic curve', () => {
  const s = sessionWith([{ id: 'p1', closed: false, points: [N('n1', 0, 0), H('h1', 100, 100), H('h2', 200, 100), N('n2', 300, 0), H('h3', 400, 0)] }]);
  assert.throws(() => edit(s, 'deleteHandles', { ids: ['h3'] }), /h3 belongs to no segment/);
});

test('deletePath and curveToLine leave another curve as it is', () => {
  for (const [op, args] of [['deletePath', { path: 'p1' }], ['curveToLine', { segment: 's3' }]]) {
    const other = { id: 'p2', closed: true, points: [N('n11', 600, 0), N('n12', 800, 0), H('h11', 860, 100), H('h12', 750, 300), N('n13', 600, 300, Q)] };
    const s = sessionWith([curved('2'), other]);
    edit(s, op, args);
    assert.deepEqual(light(s).paths.find((p) => p.id === 'p2'), other);
  }
});

test('a marked node with no handles is a straight line: it stays so, and handles put there make a cubic', () => {
  const pts = [N('n1', 0, 0), N('n2', 400, 0, Q), N('n3', 400, 300), N('n4', 0, 300)];
  const marked = (l) => l.paths[0].points.filter((p) => p.ufoType).map((p) => p.id);
  assert.deepEqual(marked(alone(pts, 'moveNodes', { ids: ['n3'], dx: 5, dy: 0 }, { closed: true }).layer), ['n2'], 'an edit beside it leaves the word');
  for (const [op, args] of [['lineToCurve', { segment: 's2' }], ['addHandle', { id: 'n1', side: 'out', x: 100, y: -60 }]]) {
    const { layer } = alone(pts, op, args, { closed: true });
    assert.deepEqual(marked(layer), [], op);
    assert.equal(layer.paths[0].points.filter((p) => p.kind === 'handle').length, 2, op);
  }
  // It also starts a curve: the word goes with neither of them wrongly.
  const both = [N('n1', 0, 0), N('n2', 400, 0, Q), ...curve('2'), N('n3', 0, 300, Q)];
  const { s, layer } = alone(both, 'lineToCurve', { segment: 's2' }, { closed: true });
  assert.deepEqual(marked(layer), ['n3']);
  assert.ok(away(sampled(runOf('2')), drawn(s.font, layer)) < NEAR);
  const turned = alone(both, 'reversePath', { path: 'p1' }, { closed: true });
  assert.ok(away(sampled(runOf('2')), drawn(turned.s.font, turned.layer)) < NEAR);
});

test('a node that no longer ends a curve loses the mark: after curveToLine, and where a break starts a path', () => {
  const marked = (l) => l.paths.map((p) => p.points.filter((q) => q.ufoType).map((q) => q.id).join());
  const closed = curved('2').points, open = [N('n1', 0, 0), N('n2', 400, 0), ...curve('2'), N('n3', 0, 300, Q), N('n4', -100, 0)];
  assert.deepEqual(marked(alone(closed, 'curveToLine', { segment: 's3' }, { closed: true }).layer), ['']);
  // The path now starts at n3 and ends at its copy, which the curve ends at.
  const { layer } = alone(closed, 'openPathAtNode', { id: 'n3' }, { closed: true });
  assert.equal(layer.paths[0].points[0].id, 'n3');
  assert.deepEqual(marked(layer), [layer.paths[0].points.at(-1).id]);
  const two = alone(open, 'openPathAtNode', { id: 'n3' }).layer;
  assert.deepEqual([two.paths.length, ...marked(two)], [2, 'n3', '']);
});

test('an edit in every master is refused whole when an intermediate layer alone has the curve', () => {
  const s = sessionWith([curved('cubic'), beside()]);
  s.tools.edit([{ op: 'addIntermediate', args: { glyph: 'n', master: 'Light', location: { wght: 400 } } }], { by: 'person' });
  const n = s.font.glyphs.n, [id] = Object.keys(n.intermediates);
  n.intermediates[id].paths = [curved('2'), beside()];
  const was = JSON.stringify(n);
  assert.throws(() => s.tools.edit([{ op: 'setTension', args: { segments: ['s3'], tension: 0.5 } }], { glyph: 'n', by: 'person', allMasters: true }), /s3 is a quadratic curve in intermediate layer \S+ of master Light, which/);
  assert.equal(JSON.stringify(s.font.glyphs.n), was);
});

test('setLayerFrom brings a curve with its mark, also where a node of the same id had a bare one', () => {
  const s = sessionWith([{ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 400, 0), N('n3', 0, 300, Q)] }], { bold: [curved('2')] });
  edit(s, 'setLayerFrom', { from: 'Bold', to: 'Light' });
  assert.deepEqual(light(s).paths[0].points.map((p) => p.ufoType ?? ''), ['', '', '', '', 'qcurve']);
  assert.ok(away(sampled(runOf('2')), drawn(s.font, light(s))) < NEAR);
});

test('one handle is a quadratic curve without the mark too', () => {
  const pts = curved('1').points.map(({ ufoType: _, ...p }) => p), s = sessionWith([{ id: 'p1', closed: true, points: pts }]);
  assert.throws(() => edit(s, 'deleteNodes', { ids: ['n3'] }), /s3 is a quadratic curve/);
  edit(s, 'reversePath', { path: 'p1' });
  assert.ok(away(sampled(runOf('1')), drawn(s.font, light(s))) < NEAR);
});

test('a curve off the grid stays where it is when another path is edited', () => {
  const off = curved('2'); for (const p of off.points) { p.x += 0.25; p.y += 0.4; }
  const s = sessionWith([off, beside()]);
  edit(s, 'insertNode', { segment: 's13', at: { t: 0.5 } });
  edit(s, 'openPathAtNode', { id: 'n1' });
  const c = light(s).paths[0].points;
  assert.deepEqual(['n2', 'h1', 'h2', 'n3'].map((id) => { const p = c.find((q) => q.id === id); return [p.x, p.y, p.ufoType ?? '']; }), [[400.25, 0.4, ''], [420.25, 160.4, ''], [240.25, 330.4, ''], [0.25, 300.4, 'qcurve']]);
});

test('a decomposed component keeps the curves of its base, mirrored or not', () => {
  for (const kind of KINDS) for (const place of ['mid', 'close']) for (const flip of [1, -1]) {
    const s = sessionWith([], { more: { components: [{ id: 'c3', base: 'v', transform: [flip, 0, 0, 1, 1000, 0] }] } });
    for (const L of Object.values(s.font.glyphs.v.layers)) Object.assign(L, { paths: [curved(kind, { place })], components: [] });
    edit(s, 'decomposeComponents', { ids: ['c3'] });
    assert.equal(light(s).paths.length, 1);
    const far = away(sampled(runOf(kind).map(([x, y]) => [flip * x + 1000, y]), kind === 'only'), drawn(s.font, light(s)));
    assert.ok(far < NEAR, `${kind} ${place} ${flip}: ${far.toFixed(1)} units off`);
  }
});

// Each treatment on a shape it draws on when the curve is a cubic, at the curve; whether it is left out on a quadratic one.
const STEM = { cubic: [[100, 150], [60, 300]], 1: [[100, 290]], 2: [[100, 160], [60, 330]], 3: [[100, 100], [90, 280], [50, 340]] };
const shapeOf = (kind, before, from, places = HANDLES, end = [0, 300]) => ({ run: [from, ...places[kind], end], paths: [{ id: 'p1', closed: true, points: [...before, N('n2', ...from), ...places[kind].map(([x, y], i) => H(`h${i + 1}`, x, y)), N('n3', ...end, kind === 'cubic' ? {} : Q)] }] });
const wide = (kind) => shapeOf(kind, [N('n1', 0, 0)], [400, 0]);
const stem = (kind) => shapeOf(kind, [N('n1', 0, 0)], [100, 0], STEM);
const ell = (kind) => shapeOf(kind, [N('n1', 0, 0), N('n4', 300, 0), N('n5', 300, 100)], [100, 100], { cubic: [[100, 200], [60, 300]], 1: [[100, 290]], 2: [[100, 200], [60, 330]], 3: [[100, 160], [90, 280], [50, 340]] });
const line = (kind) => { const r = wide(kind); r.paths[0].closed = false; return r; };
const PLACES = {
  inkTrap: [ell, { node: 'n2' }, {}, true], serif: [stem, { ending: 's2' }, {}, true], roundEnding: [stem, { ending: 's2' }, {}, true],
  roundCorner: [wide, { node: 'n3' }, { radius: 10 }, true], chamfer: [wide, { node: 'n2' }, { length: 10 }, true],
  cornerComponent: [wide, { node: 'n1' }, { source: '_corner.round' }, false], fillLines: [wide, { shape: '*' }, { pattern: 'hatch' }, true],
  inline: [wide, { shape: '*' }, {}, false], headComponent: [line, { node: 'n3' }, { source: '_head.arrow' }, false],
};
test('no live treatment draws a quadratic curve otherwise than it is stored', () => {
  assert.deepEqual(Object.keys(PLACES).sort(), Object.keys(treatments).sort(), 'every treatment has its place here');
  for (const [type, [shape, target, params, out]] of Object.entries(PLACES)) for (const kind of ['cubic', ...Object.keys(STEM).filter((k) => k !== 'cubic')]) {
    const { paths, run } = shape(kind), s = sessionWith(paths, { more: { treatments: [{ id: 't1', type, target, params }] } }), corner = profileFont();
    for (const m of s.font.masters) {
      s.font.glyphs['_corner.round'] ??= { name: '_corner.round', layers: {} };
      s.font.glyphs['_corner.round'].layers[m.id] = Object.values(corner.glyphs['_corner.round'].layers)[0];
      s.font.glyphs['_head.arrow'] ??= { name: '_head.arrow', layers: {} };
      s.font.glyphs['_head.arrow'].layers[m.id] = { ...makeLayer('_head.arrow', m.id, 0, [{ closed: true, points: [[-40, 0], [40, 0], [0, 80]] }]), anchors: [{ name: 'origin', x: 0, y: 0 }, { name: 'direction', x: 0, y: -100 }] };
    }
    const r = liveLayer(light(s), treatmentEnv(s.font, 'm-light')), what = `${type} on ${kind}`;
    if (kind === 'cubic' || out) assert.equal(r.applied.length, kind === 'cubic' ? 1 : 0, `${what}: ${r.skipped[0]?.reason}`);
    if (kind === 'cubic') continue;
    if (out) assert.match(r.skipped[0].reason, /quadratic/, what);
    const far = away(sampled(run), drawn(s.font, { ...r.layer, masterId: 'm-light' }));
    assert.ok(far < NEAR, `${what}: ${far.toFixed(1)} units off`);
  }
});

test('a treatment beside a curve is drawn, and one at a crossing is left out where the ink outline would lose the curve', () => {
  const crossing = [{ id: 'p2', closed: true, points: [N('n11', 600, 0), N('n12', 900, 0), N('n13', 900, 100), N('n14', 600, 100)] }, { id: 'p3', closed: true, points: [N('n21', 700, -100), N('n22', 800, -100), N('n23', 800, 200), N('n24', 700, 200)] }];
  for (const kind of ['cubic', '2']) {
    const probe = sessionWith([curved(kind), ...crossing]), node = [...inkOutline(light(probe)).source.keys()].find((k) => /^nx/.test(k));
    const s = sessionWith([curved(kind), ...crossing], { more: { treatments: [{ id: 't1', type: 'inkTrap', target: { junction: node }, params: {} }, { id: 't2', type: 'roundCorner', target: { node: 'n11' }, params: { radius: 10 } }] } });
    const r = liveLayer(light(s), treatmentEnv(s.font, 'm-light'));
    assert.deepEqual(r.applied.map((a) => a.id), kind === 'cubic' ? ['t1', 't2'] : ['t2'], r.skipped[0]?.reason);
    if (kind === 'cubic') continue;
    assert.match(r.skipped[0].reason, /s3, a quadratic curve/);
    assert.equal(r.layer.paths.length, 3, 'the paths as they are stored');
    assert.ok(r.layer.paths[1].points.length > 4, 'the corner beside is cut');
    assert.ok(away(sampled(runOf(kind)), drawn(s.font, { ...r.layer, masterId: 'm-light' })) < NEAR);
  }
});

// The operations on the font do not pass the registry's look at a layer. What each does with an outline, so a new one is asked.
const FONT_OPS = {
  copies: ['addIntermediate', 'addMaster', 'addSmartLayer', 'convertPathsToComponent', 'setIntermediate'],
  carries: ['deleteMaster', 'renameGlyph', 'renameGlyphs', 'restoreGlyphs', 'restoreProject', 'setMaster'],
  draws: ['setDrawnOutline'], // only a redraw of a letter that draw drew runs it, and draw makes cubics
  none: ['setSkeleton', 'setSystem', 'setDerivedStyle', 'addAxis', 'addGlyphAxis', 'addInstance', 'createGlyph', 'createGlyphs', 'deleteAlternates', 'deleteAxis', 'deleteGlyph', 'deleteGlyphAxis', 'deleteInstance', 'deleteIntermediate', 'deleteKerningPair', 'deleteSmartLayer', 'setAlternates', 'setAxis', 'setDefaultMaster', 'setFamilyName', 'setFeaturesFromNames', 'setGlyphAxis', 'setGlyphProperties', 'setInstance', 'setKerningGroup', 'setKerningPair', 'setLineMetrics', 'setLocations', 'setMetricsKey', 'setSmartLayerLocation', 'setUnicodes', 'tagEndings', 'tidyKerning', 'transformKerning'],
};
test('every operation on the font says what it does with an outline, and one that copies it keeps the curve', () => {
  assert.deepEqual(Object.values(FONT_OPS).flat().sort(), registry.list().filter((o) => o.scope !== 'layer').map((o) => o.name).sort());
  const steps = {
    addMaster: [{ op: 'addMaster', args: { name: 'Black', location: { wght: 800 }, from: 'Light', copy: 'outlines' } }],
    addIntermediate: [{ op: 'addIntermediate', args: { glyph: 'n', master: 'Light', location: { wght: 400 } } }],
    addSmartLayer: [{ op: 'addGlyphAxis', args: { glyph: 'n', name: 'Height', min: 0, max: 100 } }, { op: 'addSmartLayer', args: { glyph: 'n', location: { Height: 0 } } }],
    // With blend it draws the layer again, of masters that both have the curve.
    setIntermediate: [{ op: 'addIntermediate', args: { glyph: 'n', master: 'Light', location: { wght: 400 } } }, { op: 'setIntermediate', args: { id: '{400}', blend: 'n' } }],
    convertPathsToComponent: [{ op: 'convertPathsToComponent', args: { glyph: 'n', paths: ['p1'], name: '_part.n.curve' } }],
  };
  assert.deepEqual(Object.keys(steps).sort(), FONT_OPS.copies);
  for (const [op, list] of Object.entries(steps)) for (const kind of KINDS) {
    const s = sessionWith([curved(kind), beside()]);
    const r = s.tools.edit(structuredClone(list), { why: op, by: 'person' });
    if (r.proposal) runCommand(s, `accept ${r.proposal}`, { by: 'person' });
    const f = s.font, n = f.glyphs.n;
    const made = { addMaster: () => n.layers[f.masters.at(-1).id], addIntermediate: () => Object.values(n.intermediates)[0], setIntermediate: () => Object.values(n.intermediates)[0], addSmartLayer: () => n.smartLayers['m-light'][0], convertPathsToComponent: () => f.glyphs['_part.n.curve'].layers['m-light'] }[op]();
    const far = away(sampled(runOf(kind), kind === 'only'), drawn(f, { ...made, masterId: 'm-light' }));
    assert.ok(far < NEAR, `${op} on ${kind}: ${far.toFixed(1)} units off`);
  }
});

test('a saved script stops at a line that changed a curve, in every master, and one that turns the path round draws it right', async () => {
  const cubic = sessionWith([curved('cubic'), beside()]);
  for (const line of ['edit reversePath path=p1 --glyph n', 'edit insertNode segment=s2 at.t=0.5 --glyph n']) await runCommand(cubic, line);
  const { text } = await cubic.scriptFile();
  for (const kind of ['1', '2', '3']) {
    // After the turn s2 is the curve in both masters, or in the bold alone.
    for (const paths of [[curved(kind), beside()], [curved('cubic'), beside()]]) {
      const s = sessionWith(paths, { bold: [curved(kind), beside()] });
      const { failures } = await replayScript(text, { registry, run: (line, o) => runCommand(s, line, o) });
      assert.equal(failures.length, 1);
      assert.match(JSON.stringify(failures[0]), /s2 is a quadratic curve/);
      for (const id of ['m-light', 'm-bold']) assert.equal(s.font.glyphs.n.layers[id].paths[0].points.length, curved(paths[0].points.some((p) => p.ufoType) || id === 'm-bold' ? kind : 'cubic').points.length, 'no node came in');
      assert.ok(away(sampled(runOf(kind)), drawn(s.font, s.font.glyphs.n.layers['m-bold'])) < NEAR);
    }
  }
});

test('a saved proposal with a step that is refused now is told when the project opens, and its file stays', async () => {
  const rootFS = createMemoryFS(), font = createSampleFont();
  for (const L of Object.values(font.glyphs.n.layers)) Object.assign(L, { paths: [curved('2'), beside()], components: [], seq: 40 });
  const a = setup({ rootFS, font });
  const { proposal } = a.session.tools.edit([{ op: 'moveNodes', args: { ids: ['n12'], dx: 0, dy: -8 } }], { propose: true });
  // As an older Stemma, which took the curve for a cubic, had saved it.
  Object.assign(a.session.state.proposals.get(proposal).steps[0], { op: 'insertNode', args: { segment: 's3', at: { t: 0.5 } } });
  await a.run('save');
  const files = async () => (await rootFS.list('')).filter((f) => /\/proposals\//.test(f)), kept = await files();
  assert.equal(kept.length, 1);
  const b = setup({ rootFS }), o = await b.run(`open ${(await b.run('projects'))[0].id}`);
  assert.deepEqual(o.proposals ?? [], []);
  assert.match(JSON.stringify(o.problems), /quadratic curve/);
  assert.deepEqual(await files(), kept);
});
