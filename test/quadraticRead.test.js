// Every reader takes a quadratic curve as it is (docs/design/bezier-editor-spec.md, the plan for #1335). Each is asked about a
// letter with curves of one, two and three handles and a path of handles only, and about the outline the export makes of it,
// which has cubics alone. The two have to answer alike, and that outline is held to the curve worked out in the fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hitComponent, hitTest } from '../src/canvas/hittest.js';
import { selectionBounds } from '../src/canvas/selectionActions.js';
import { checkGlyph } from '../src/core/checks.js';
import { cubicAt } from '../src/core/geometry.js';
import { findPoint, flattenPath, layerBounds, layerMetrics, pathArea, pathCubics, pathDirection, pathRoles, segmentById, segmentCubics, segmentsOf } from '../src/core/model.js';
import { pathToD } from '../src/core/svgpath.js';
import { flatPaths } from '../src/export/outlines.js';
import { registry } from '../src/kernel/index.js';
import { anatomyOf, counters, glyphWinding, stems } from '../src/measure/anatomy.js';
import { inkRuns } from '../src/measure/ink.js';
import { measureLayer } from '../src/measure/index.js';
import { outlineQuality } from '../src/measure/quality.js';
import { inspection } from '../src/core/inspection.js';
import { infoModel } from '../src/ui/infoModel.js';
import { handleTask } from '../src/workers/tasks.js';
import { faces } from '../src/measure/whitespace.js';
import { inkOutline, pathOps } from '../src/pathops/index.js';
import { ELEMENTS, parseSelector, selectInLayer } from '../src/select/selector.js';
import { strokeOf } from '../src/treatments/flowLines.js';
import { outlineOf } from '../src/treatments/inlineThrough.js';
import { inline } from '../src/treatments/inline.js';
import { skeletonOf } from '../src/treatments/skeleton.js';
import { treatmentTargets } from '../src/treatments/targets.js';
import { pairingProblem } from '../src/treatments/pairing.js';
import { liveLayer } from '../src/treatments/index.js';
import { checkInPool } from '../src/workers/jobs.js';
import { decodeLayer, encodeLayers } from '../src/workers/snapshot.js';
import { runCommand } from '../src/agent/cli.js';
import { setup } from './support/files.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { H, HANDLES, KINDS, N, NEAR, Q, away, beside, curved, drawn, runOf, sampled } from './support/quadratics.js';

/** @typedef {import('../src/core/types.js').Path} Path */
/** @typedef {import('../src/core/types.js').Layer} Layer */

const ALL = ['cubic', ...KINDS];
/** @param {Path[]} paths @returns {Layer} */
const layerOf = (paths) => /** @type {any} */ ({ glyph: 'n', masterId: 'm-light', width: 900, seq: 90, paths, components: [], anchors: [] });
/** What the export makes of the same paths, with ids of its own. @param {Layer} layer */
const twinOf = (layer) => ({ ...layerOf(flatPaths(layer, { glyphs: {} }).closed.map((/** @type {Path} */ p, /** @type {number} */ i) => ({ ...p, id: `t${i}`, points: p.points.map((q) => ({ ...q, id: `${q.kind === 'node' ? 'n' : 'h'}${i}0${q.id.slice(1)}`, ...(q.kind === 'node' ? { nodeType: 'corner' } : {}) })) }))), width: layer.width });
/** @param {unknown} a @param {unknown} b @param {string} said @param {number} [off] */
const near = (a, b, said, off = 1e-6) => assert.ok(typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= off, `${said}: ${a} and ${b}`);
/** @param {string} kind */
const place = (kind) => sampled(runOf(kind), kind === 'only');
/** @param {string} kind @param {object} [opts] */
const made = (kind, opts) => /** @type {Path} */ (/** @type {unknown} */ (curved(kind, opts)));
const other = /** @type {Path} */ (/** @type {unknown} */ (beside()));

/** The places of an SVG path, which has M, L, C, Q, H, V and Z here. @param {string} d @returns {{ x: number, y: number }[]} */
function placesOfD(d) {
  /** @type {{ x: number, y: number }[]} */
  const out = [];
  let at = { x: 0, y: 0 };
  for (const [, letter, rest] of d.matchAll(/([A-Z])([^A-Z]*)/g)) {
    const v = (rest.match(/-?[\d.]+/g) ?? []).map(Number), P = [];
    if (letter === 'H') P.push({ x: v[0], y: at.y }); else if (letter === 'V') P.push({ x: at.x, y: v[0] });
    else for (let i = 0; i < v.length; i += 2) P.push({ x: v[i], y: v[i + 1] });
    if (letter === 'C') for (let i = 1; i <= 64; i++) out.push(cubicAt(/** @type {any} */ ([at, ...P]), i / 64));
    else if (letter === 'Q') { const [c, to] = P; for (let i = 1; i <= 64; i++) { const t = i / 64, u = 1 - t; out.push({ x: u * u * at.x + 2 * u * t * c.x + t * t * to.x, y: u * u * at.y + 2 * u * t * c.y + t * t * to.y }); } }
    else { assert.match(letter, /[MLHVZ]/); out.push(...P); }
    at = P.at(-1) ?? at;
  }
  return out;
}

test('the export draws the curve, and so do the canvas, the flat path and the raster', () => {
  for (const kind of ALL) for (const where of kind === 'only' ? ['mid'] : ['mid', 'close']) {
    const path = made(kind, { place: where }), layer = layerOf([path]), said = `${kind} ${where}`;
    if (kind !== 'cubic') assert.ok(away(place(kind), drawn(createSampleFont(), layer)) < NEAR, said);
    const D = placesOfD(pathToD(path)), T = placesOfD(pathToD(twinOf(layer).paths[0]));
    const xy = (/** @type {{ x: number, y: number }[]} */ l) => l.map((p) => [p.x, p.y]);
    assert.ok(away(xy(D), [T]) < 0.02 && away(xy(T), [D]) < 0.02, `drawing: ${said}`);
    assert.ok(away(xy(flattenPath(path, 32)), [T]) < 0.02, `flat path: ${said}`);
    if (kind !== 'cubic') assert.ok(away(place(kind), [flattenPath(path, 64)]) < NEAR, `flat path: ${said}`);
  }
});

test('bounds, area, direction, roles and side bearings are those of the outline that is exported', () => {
  for (const kind of ALL) {
    const layer = layerOf([made(kind), other]), twin = twinOf(layer), a = layerBounds(layer), b = layerBounds(twin);
    assert.ok(a && b);
    for (const k of /** @type {const} */ (['xMin', 'yMin', 'xMax', 'yMax'])) near(a[k], b[k], `${kind} ${k}`);
    layer.paths.forEach((p, i) => { near(pathArea(p), pathArea(twin.paths[i]), `${kind} area`, 1e-3); assert.equal(pathDirection(p), pathDirection(twin.paths[i]), kind); });
    assert.deepEqual(pathRoles(layer), pathRoles(twin), kind);
    const m = layerMetrics(layer), t = layerMetrics(twin);
    near(m.left, t.left, `${kind} left`); near(m.right, t.right, `${kind} right`);
    assert.equal(pathCubics(layer.paths[0]).length, pathCubics(twin.paths[0]).length, kind);
  }
  // A counter of handles only has its role and its direction too.
  const inner = { ...made('only'), id: 'p9', points: made('only').points.map((p) => ({ ...p, id: `${p.id}9`, x: 100 + p.x / 4, y: 60 + p.y / 4 })).reverse() };
  const frame = /** @type {Path} */ (/** @type {unknown} */ ({ id: 'p8', closed: true, points: [N('n81', 0, 0), N('n82', 400, 0), N('n83', 400, 300), N('n84', 0, 300)] }));
  assert.deepEqual(pathRoles(layerOf([frame, inner])), ['outer', 'counter']);
  assert.equal(counters(layerOf([frame, inner])).found.length, 1);
});

test('a press finds the curve along all of it, and the letter where its ink is', () => {
  for (const kind of ALL) {
    const layer = layerOf([made(kind), other]), twin = twinOf(layer), component = { paths: layer.paths.map((p) => ({ ...p, id: `c1:${p.id}` })) };
    if (kind !== 'only') for (const [x, y] of kind === 'cubic' ? [] : place(kind).slice(4, -4)) {
      const hit = /** @type {any} */ (hitTest(layer, { x, y }, { r: 0.01, rs: 0.5 }));
      assert.equal(hit?.id, 's3', `${kind} at ${x}, ${y}`);
      const found = segmentById(layer, 's3');
      assert.ok(found);
      const c = segmentCubics(found.path, found.seg)[hit.piece], at = cubicAt(c, hit.t);
      assert.ok(Math.hypot(at.x - x, at.y - y) < 0.5, `${kind}: piece ${hit.piece} at ${hit.t}`);
    }
    for (let x = -30; x < 440; x += 23) for (let y = -20; y < 340; y += 17) {
      const w = glyphWinding(layer, { x, y });
      assert.equal(w, glyphWinding(twin, { x, y }), `${kind} at ${x}, ${y}`);
      assert.equal(!!hitComponent(component, { x, y }, 0), w !== 0, `${kind} at ${x}, ${y}`);
    }
  }
});

test('lengths, stems, ink runs, the white beside a curve and the bounds of a selection are those of the exported outline', () => {
  for (const kind of ALL) {
    const layer = layerOf([made(kind), other]), twin = twinOf(layer), m = measureLayer(layer);
    if (kind !== 'only') {
      const pts = kind === 'cubic' ? null : sampled(runOf(kind)), long = m.segments.get('s3')?.length;
      if (pts) near(long, pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0), `${kind} length`, 0.5);
      assert.equal(m.segments.get('s3')?.type, kind === 'cubic' ? 'cubic' : 'quadratic', kind);
      const pieces = segmentsOf(twin.paths[0]).filter((s) => s.type === 'cubic').map((s) => faces(twin, s.id));
      assert.ok(pieces.includes(faces(layer, 's3')), `${kind}: ${pieces} and ${faces(layer, 's3')}`);
      const box = /** @type {any} */ (selectionBounds(layer, new Set(['n2', 'n3'])));
      if (pts) near(box.ink.xMax, Math.max(...pts.map((p) => p[0])), `${kind} selection`, 0.5);
    }
    for (let y = 10; y < 300; y += 29) {
      const a = inkRuns(layer, { y }).flat(), b = inkRuns(twin, { y }).flat();
      assert.equal(a.length, b.length, kind);
      a.forEach((v, i) => near(v, b[i], `${kind} ink at ${y}`, 1e-3));
    }
    const widths = (/** @type {Layer} */ l) => stems(l).map((/** @type {any} */ s) => Math.round(s.width * 100) / 100).sort();
    assert.deepEqual(widths(layer), widths(twin), kind);
  }
});

test('a curve that no other path crosses comes back as it was, and one that is crossed keeps its shape', () => {
  const across = /** @type {Path} */ (/** @type {unknown} */ ({ id: 'p4', closed: true, points: [N('n31', 100, 100), N('n32', 500, 120), N('n33', 500, 160), N('n34', 100, 160)] }));
  for (const kind of ALL) {
    const alone = layerOf([made(kind), other]);
    assert.equal(pathOps.union(alone.paths).changed, false, `${kind}: nothing overlaps`);
    assert.deepEqual(inkOutline(alone).layer.paths[0], made(kind), kind);
    const layer = layerOf([made(kind), across, other]), ink = inkOutline(layer), twin = inkOutline(twinOf(layer));
    assert.equal(pathOps.union(layer.paths).changed, true, `${kind}: an overlap`);
    const area = (/** @type {Layer} */ l) => l.paths.reduce((s, p) => s + pathArea(p), 0);
    near(area(ink.layer), area(twin.layer), `${kind} area of the ink`, 0.5);
    if (kind !== 'cubic') for (const [x, y] of place(kind)) if (y < 95 || y > 165) assert.ok(away([[x, y]], ink.layer.paths.map((p) => flattenPath(p, 64))) < NEAR, kind);
    const stored = new Set(layer.paths.flatMap((p) => p.points.map((q) => q.id)));
    for (const [id, from] of ink.source) assert.ok(stored.has(id) || from.junction || from.implied, `${kind} ${id}`);
  }
});

test('selectors and treatment targets name stored points alone, and list every handle of a curve', () => {
  const across = /** @type {Path} */ (/** @type {unknown} */ ({ id: 'p4', closed: true, points: [N('n31', 100, 100), N('n32', 500, 120), N('n33', 500, 160), N('n34', 100, 160)] }));
  for (const kind of ALL) for (const more of [[], [across]]) {
    const font = createSampleFont(), paths = [made(kind), ...more, other];
    for (const L of Object.values(font.glyphs.n.layers)) Object.assign(L, { paths: structuredClone(paths), components: [], treatments: [], anchors: [] });
    const layer = font.glyphs.n.layers['m-light'], stored = new Set(paths.flatMap((p) => [p.id, ...p.points.flatMap((q) => [q.id, `s${q.id.slice(1)}`])]));
    /** @type {Record<string, string[]>} */
    const got = {};
    for (const element of Object.keys(ELEMENTS).filter((e) => !['component', 'anchor', 'ending', 'stem'].includes(e))) {
      got[element] = selectInLayer(parseSelector(element), layer);
      for (const id of got[element]) assert.ok(stored.has(id), `${kind}: ${element} names ${id}`);
    }
    assert.deepEqual(got.handle.sort(), paths.flatMap((p) => p.points.filter((q) => q.kind === 'handle').map((q) => q.id)).sort(), kind);
    for (const t of treatmentTargets(layer)) assert.ok(t.target.junction ? /^nx/.test(t.target.junction) : stored.has(t.target.node), `${kind}: target ${JSON.stringify(t.target)}`);
    const h = measureLayer(layer).handles;
    if (kind === '2') assert.deepEqual(['h1', 'h2'].map((id) => [h.get(id)?.node, h.get(id)?.tension]), [['n2', null], ['n3', null]]);
    if (kind === '3') assert.deepEqual(['h1', 'h2', 'h3'].map((id) => h.get(id)?.node), ['n2', null, 'n3']);
  }
});

test('what a treatment reads of the outline is what the exported one gives it', () => {
  // A stroke whose sides bend, so that each side holds the curve: the skeleton and the strands follow the bend.
  const bent = (/** @type {string} */ kind) => {
    const hs = HANDLES[/** @type {'1'} */ (kind)].map(([x, y], i) => H(`h${i + 1}`, x, y)), back = [...HANDLES[/** @type {'1'} */ (kind)]].reverse().map(([x, y], i) => H(`h${i + 5}`, x * 0.75, y * 0.75)), mark = kind === 'cubic' ? {} : Q;
    return /** @type {Path} */ (/** @type {unknown} */ ({ id: 'p1', closed: true, points: [N('n2', 400, 0), ...hs, N('n3', 0, 300, mark), N('n4', 0, 225), ...back, N('n5', 300, 0, mark)] }));
  };
  for (const kind of ['cubic', '1', '2', '3']) {
    const layer = layerOf([bent(kind)]), twin = twinOf(layer), o = { spacing: 6, reach: 30 };
    const middle = (/** @type {Layer} */ l) => { const sk = /** @type {any} */ (skeletonOf(l.paths, o)); assert.ok(sk.branches, sk.reason); return sk.branches; };
    const middleOf = (/** @type {any} */ s) => s.a.map((/** @type {any} */ p, /** @type {number} */ i) => [(p.x + s.b[i].x) / 2, (p.y + s.b[i].y) / 2]);
    const a = middle(layer), b = middle(twin);
    assert.equal(a.length, b.length, kind);
    a.forEach((/** @type {any} */ s, /** @type {number} */ i) => assert.ok(away(middleOf(s), [middleOf(b[i]).map(([x, y]) => ({ x, y }))]) < 1, `${kind}: the middle of the stroke`));
    const flat = (/** @type {Path} */ p) => outlineOf(p, 16).flat;
    assert.ok(away(flat(layer.paths[0]).map((p) => [p.x, p.y]), [flat(twin.paths[0])]) < 0.02, kind);
    const stroke = strokeOf(layer.paths[0]);
    assert.ok(away(stroke.pts.map((/** @type {any} */ p) => [p.x, p.y]), [flat(twin.paths[0])]) < 0.5, kind);
    assert.deepEqual(stroke.ids.filter(Boolean).sort(), ['n2', 'n3', 'n4', 'n5'], `${kind}: only nodes the path has`);
    // Drawn live, the inline follows the bend and the curve stays.
    const live = liveLayer({ ...layer, treatments: [{ id: 't1', type: 'inline', target: { shape: '*' }, params: { width: 10 } }] });
    assert.deepEqual(live.applied.map((x) => x.id), ['t1'], live.skipped[0]?.reason);
    assert.deepEqual(live.layer.paths[0].points.slice(0, 4), layer.paths[0].points.slice(0, 4), kind);
  }
});

test('check all names the curves it did not check, says it of no cubic, and says the same in a worker', async () => {
  for (const kind of ALL) {
    const { session } = await setup({ font: createSampleFont() }), n = session.font.glyphs.n;
    for (const L of Object.values(n.layers)) Object.assign(L, { paths: [made(kind), structuredClone(other)], components: [], treatments: [], anchors: [] });
    const here = checkGlyph(n), said = here.filter((w) => w.code === 'curveNotChecked');
    assert.equal(said.length, kind === 'cubic' ? 0 : 2, kind);
    if (kind !== 'cubic') {
      assert.equal(said[0].message, `${kind === 'only' ? 'p1' : 's3'} is a quadratic curve, so its handles and extremes were not checked`);
      assert.ok(!here.some((w) => ['zeroHandle', 'handleTriangle', 'missingExtremum', 'zeroArea'].includes(w.code) && w.ids.some((id) => ['h1', 'h2', 'n3', 'p1'].includes(id))), JSON.stringify(here));
    }
    const { data } = encodeLayers(Object.values(n.layers).map((layer) => ({ glyph: 'n', master: layer.masterId, layer })));
    const sent = { name: 'n', layers: Object.fromEntries(data.map((r) => [r.master, decodeLayer(structuredClone(r))])) };
    assert.deepEqual(checkGlyph(/** @type {any} */ (sent)), here, `${kind}: through the snapshot`);
    const { results } = await checkInPool(null, session.font, ['n']);
    assert.deepEqual(results[0].warnings.map((/** @type {any} */ w) => w.message), here.map((w) => w.message), kind);
    const line = await runCommand(session, 'check n', { by: 'person' });
    assert.equal(JSON.stringify(line).includes('were not checked'), kind !== 'cubic', kind);
  }
  const many = layerOf(Array.from({ length: 7 }, (_, i) => /** @type {any} */ ({ id: `p${i}`, closed: true, points: [N(`n${i}1`, i * 100, 0), H(`h${i}`, i * 100 + 90, 50), N(`n${i}2`, i * 100, 90, Q)] })));
  assert.match(checkGlyph(/** @type {any} */ ({ name: 'x', layers: { a: many } })).find((w) => w.code === 'curveNotChecked')?.message ?? '', /^s02, s12, s22, s32, s42 and 2 more are quadratic curves, so their handles/);
});

test('masters where one has a quadratic curve and the other a cubic do not go together, and two alike do', () => {
  const layers = (/** @type {Path} */ a, /** @type {Path} */ b) => ({ name: 'n', layers: { 'm-light': layerOf([a]), 'm-bold': { ...layerOf([b]), masterId: 'm-bold' } } });
  const said = (/** @type {Path} */ a, /** @type {Path} */ b) => checkGlyph(/** @type {any} */ (layers(a, b))).filter((w) => w.code === 'incompatible').map((w) => w.message);
  const bare = (/** @type {Path} */ p) => ({ ...p, points: p.points.map(({ ufoType: _, ...q }) => q) });
  assert.deepEqual(said(made('2'), bare(made('2'))), ['Segment s3 is a quadratic curve in m-light and not in m-bold']);
  assert.deepEqual(said(bare(made('2')), made('2')), ['Segment s3 is a quadratic curve in m-bold and not in m-light']);
  assert.deepEqual(said(made('2'), made('2')), []);
  // One handle is quadratic with the mark and without it, and a mark on a node with no handles is a line.
  assert.deepEqual(said(made('1'), bare(made('1'))), []);
  const lined = /** @type {Path} */ (/** @type {unknown} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 400, 0, Q), N('n3', 0, 300)] }));
  assert.deepEqual(said(lined, bare(lined)), []);
});

test('drawn outlines pair by the pieces the export makes of them', () => {
  const pairs = (/** @type {string} */ a, /** @type {string} */ b) => pairingProblem([[made(a)], [made(b)]]);
  assert.deepEqual(ALL.map((kind) => pairs(kind, kind)), ALL.map(() => null));
  assert.equal(pairs('1', 'cubic'), null, 'both are one cubic in the exported font');
  for (const other of ['cubic', '3']) assert.match(String(pairs('2', other)), /path 1 has a line in one master where another has a curve, or more segments/);
});

/** Two curves that meet at a node, of three handles that swing out and in and of two, and a line: no two pieces of one run alike. @returns {Path} */
const wave = (/** @type {number[][]} */ over = [[560, 80], [250, 180], [480, 330]]) => /** @type {any} */ ({ id: 'p1', closed: true, points: [
  N('n1', 0, 0, Q), N('n2', 400, 0), ...over.map(([x, y], i) => H(`h${i + 1}`, x, y)), N('n3', 300, 420, Q), H('h8', 180, 520), H('h9', 60, 250)] });
const swing = [[400, 0], [560, 80], [250, 180], [480, 330], [300, 420]];

test('at a node the piece beside it is read: the turn, an extreme, the kind of joint and the quality rows', () => {
  const layer = layerOf([wave(), other]), twin = twinOf(layer), m = measureLayer(layer), at = (/** @type {{ x: number, y: number }} */ p) => `${p.x} ${p.y}`;
  const there = new Map([...measureLayer(twin).nodes.values()].map((n) => [at(n), n]));
  for (const id of ['n1', 'n2', 'n3']) {
    const a = /** @type {any} */ (m.nodes.get(id)), b = /** @type {any} */ (there.get(at(a)));
    for (const k of ['turnAngle', 'signedTurn', 'cornerAngle']) near(a[k], b[k], `${id} ${k}`);
    assert.deepEqual([a.side, a.isCorner, a.isExtremum], [b.side, b.isCorner, b.isExtremum], id);
  }
  assert.deepEqual(['h1', 'h2', 'h3', 'h8', 'h9'].map((id) => m.handles.get(id)?.node), ['n2', null, 'n3', 'n3', 'n1']);
  assert.deepEqual([measureLayer(layerOf([made('1')])).handles.get('h1')?.node, measureLayer(layerOf([made('1')])).handles.get('h1')?.length], [null, null]);
  // Two runs through a smooth node, whose far pieces bend another way: only what is beside the node counts.
  const smooth = (/** @type {number} */ far) => layerOf([/** @type {any} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0, Q), N('n2', 400, 0), H('h1', 500, far), H('h2', 400, 300), N('n3', 200, 300, { ...Q, nodeType: 'smooth' }), H('h3', 0, 300), H('h4', -100, far)] })]);
  for (const far of [40, 120]) {
    const a = smooth(far), row = (/** @type {Layer} */ l) => outlineQuality(l).rows.find((r) => r.check === 'nodes')?.value;
    assert.equal(measureLayer(a).nodes.get('n3')?.isExtremum, true);
    assert.equal(measureLayer(a).nodes.get('n3')?.continuity, [...measureLayer(twinOf(a)).nodes.values()].find((n) => n.x === 200 && n.y === 300)?.continuity);
    assert.equal(row(a), 0);
  }
  // An S through a smooth node that is no extreme: its bend changes sides there, so it is an inflection and counts as drawn.
  const s = layerOf([/** @type {any} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0), H('h1', 0, 100), H('h2', 60, 100), N('n2', 100, 140, { ...Q, nodeType: 'smooth' }), H('h3', 140, 180), H('h4', 200, 180), N('n3', 200, 300, Q), N('n4', 300, 300), N('n5', 300, 0)] })]);
  assert.equal(outlineQuality(s).rows.find((r) => r.check === 'nodes')?.value, 0);
});

test('a stroke ends where the pieces beside its end run back, and one drawn with handles only has its middle and its direction', () => {
  // Two sides of three handles that reach the end upright, and swing sideways before.
  const leg = layerOf([/** @type {any} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0, Q), N('n2', 80, 0), H('h1', 80, 60), H('h2', 260, 120), H('h3', 280, 400), N('n3', 260, 500, Q), N('n4', 180, 500), H('h4', 200, 400), H('h5', 180, 140), H('h6', 0, 60)] })]);
  const ends = (/** @type {Layer} */ l) => anatomyOf(l).endings.map((/** @type {any} */ e) => [Math.round(e.length), e.direction]).sort();
  assert.ok(ends(leg).length >= 1, 'the foot is an end');
  assert.deepEqual(ends(leg), ends(twinOf(leg)));
  // A bow, all of it one closed curve.
  const bow = layerOf([/** @type {any} */ ({ id: 'p1', closed: true, points: [[0, 0], [300, 0], [560, 200], [560, 500], [480, 500], [480, 240], [280, 80], [0, 80]].map(([x, y], i) => H(`h${i + 1}`, x, y)) })]);
  const middle = (/** @type {Layer} */ l) => /** @type {any} */ (skeletonOf(l.paths, { spacing: 6, reach: 30 })).branches.map((/** @type {any} */ b) => [b.a[0], b.b[0]].map((p) => [Math.round(p.x / 10), Math.round(p.y / 10)]));
  assert.ok(middle(bow).length);
  assert.deepEqual(middle(bow), middle(twinOf(bow)));
});

test('of a path that touches itself, a loop that is not all of it is not taken for the whole path', () => {
  // The curve leaves n2 and comes back to the same place, so the path falls into two loops, each of whole segments.
  const pinched = /** @type {any} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 300, 200), H('h1', 500, 100), H('h2', 600, 250), H('h3', 450, 400), N('n3', 300, 200, Q), N('n4', 0, 400)] });
  const area = (/** @type {Path[]} */ l) => l.reduce((a, p) => a + pathArea(p), 0);
  near(area(pathOps.union([pinched]).paths), area([pinched]), 'the ink', 0.5);
});

test('a selection box holds every piece, and the side of a curve that is white is asked where the curve is', () => {
  const pts = sampled(swing), layer = layerOf([wave()]), box = /** @type {any} */ (selectionBounds(layer, new Set(['n2', 'n3'])));
  near(box.ink.xMax, Math.max(...pts.map((p) => p[0])), 'right', 0.5); near(box.ink.xMin, Math.min(...pts.map((p) => p[0])), 'left', 0.5);
  // Its first piece faces the open white, and the two after it a bay that counts as a counter: two of the three places say so.
  const bay = layerOf([/** @type {any} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 400, 0), H('h1', 660, 40), H('h2', 160, 200), H('h3', 510, 350), N('n3', 400, 500, Q), N('n4', 0, 500)] })]);
  const twin = twinOf(bay);
  assert.deepEqual(segmentsOf(twin.paths[0]).filter((q) => q.type === 'cubic').map((q) => faces(twin, q.id)), ['outside', 'counter', 'counter']);
  assert.equal(faces(bay, 's3'), 'counter');
});

test('a curve that is crossed says where along all of it, and the nodes between its pieces are in no answer', () => {
  const bar = (/** @type {number} */ y) => /** @type {any} */ ({ id: 'p4', closed: true, points: [N('n31', 200, y), N('n32', 700, y + 10), N('n33', 700, y + 40), N('n34', 200, y + 40)] });
  const doubled = wave([[560, 80], [250, 180], [250, 180], [480, 330]]);
  for (const path of [wave(), doubled]) for (const y of [20, 60, 120, 200, 260, 330]) {
    const layer = layerOf([path, bar(y)]), ink = inkOutline(layer), of = (/** @type {string} */ id) => { const f = segmentById(layer, id); assert.ok(f, id); return segmentCubics(f.path, f.seg); };
    let crossed = 0, implied = 0;
    for (const [id, from] of ink.source) {
      const p = ink.layer.paths.flatMap((q) => q.points).find((q) => q.id === id);
      assert.ok(p);
      if (from.implied) { implied++; assert.match(from.implied, /^s[13]$/); assert.ok(away([[p.x, p.y]], [flattenPath(path, 64)]) < NEAR); }
      if (!from.junction) continue;
      for (const [seg, t] of [[from.junction.a, from.junction.ta], [from.junction.b, from.junction.tb]]) {
        const cubics = of(seg), k = Math.min(cubics.length - 1, Math.floor(t * cubics.length)), q = cubicAt(cubics[k], t * cubics.length - k);
        // On a handle that lies on its node a crossing is off for a cubic as well (#1358), so it says nothing of these curves.
        if (path !== doubled) assert.ok(Math.hypot(q.x - p.x, q.y - p.y) < 0.5, `${id}: ${seg} at ${t} is ${q.x}, ${q.y} and the node ${p.x}, ${p.y}`);
        if (seg === 's3') crossed++;
      }
    }
    assert.ok(crossed && implied, `y ${y}: crossed ${crossed}, implied ${implied}`);
    assert.equal(new Set(ink.layer.paths.flatMap((q) => q.points.map((r) => r.id))).size, ink.layer.paths.flatMap((q) => q.points).length, 'no id twice');
    const { data } = encodeLayers([{ glyph: 'n', master: 'm-light', layer }]);
    for (const selector of ['node', 'corner']) {
      const [r] = /** @type {any} */ (handleTask({ type: 'inkTargets', selector: parseSelector(selector), layers: data }));
      assert.ok(r.targets.length);
      for (const t of r.targets) assert.ok(t.junction ? ink.source.get(t.junction)?.junction : findPoint(layer, t.node), `${selector} names ${JSON.stringify(t)}`);
    }
    for (const t of treatmentTargets(layer)) assert.ok(t.target.junction ? ink.source.get(t.target.junction)?.junction : findPoint(layer, t.target.node), JSON.stringify(t.target));
  }
});

test('straight sides beside a curve of several handles are paired as in the exported outline, and the curve is none', () => {
  // A stem whose one side runs on into a nearly flat run, and one closed by a run that starts and ends upright.
  const stem = /** @type {Path} */ (/** @type {unknown} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 100, 0), N('n3', 100, 500), H('h1', 100, 600), H('h2', 0, 600), N('n4', 0, 500, Q)] }));
  const layer = layerOf([stem]), found = stems(layer), there = stems(twinOf(layer));
  assert.deepEqual(found.map((/** @type {any} */ s) => [Math.round(s.width), s.direction]), [[100, 'vertical']]);
  assert.equal(found.length, there.length);
  const flat = /** @type {Path} */ (/** @type {unknown} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 100, 0), H('h1', 100, 150), H('h2', 100, 350), N('n3', 100, 500, Q), N('n4', 0, 500)] }));
  assert.deepEqual(stems(layerOf([flat])), [], 'a side with handles is a curve, however flat its last piece');
});

test('a doubled handle, an inline that would open into a curve, and three handles without the mark', () => {
  // Two handles at one place: the implied node lies on them, and the stroke still names its own nodes alone.
  const twice = /** @type {any} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 400, 0), H('h1', 400, 300), H('h2', 400, 300), N('n3', 0, 300, Q)] });
  assert.deepEqual(strokeOf(twice).ids.filter(Boolean).sort(), ['n1', 'n2', 'n3']);
  const onNode = { ...twice, points: [N('n1', 0, 0), N('n2', 400, 0), H('h1', 400, 0), H('h2', 400, 0), H('h3', 400, 300), N('n3', 0, 300, Q)] };
  assert.deepEqual(strokeOf(onNode).ids.filter(Boolean).sort(), ['n1', 'n2', 'n3']);
  // A bar whose end is a run: a channel through it would turn the run into cubics.
  const bar = (/** @type {object} */ mark) => layerOf([/** @type {any} */ ({ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 600, 0), H('h1', 640, 30), H('h2', 640, 90), N('n3', 600, 120, mark), N('n4', 0, 120)] })]);
  const plan = (/** @type {Layer} */ l) => /** @type {any} */ (inline.plan(l, 'shape:*', { width: 20, end: 'through' }, { unitsPerEm: 1000, glyphs: {}, master: { id: 'm-light', name: 'Light' } }));
  assert.equal(plan(bar({})).ok, true, plan(bar({})).reason);
  assert.match(plan(bar(Q)).reason, /is a quadratic curve, which Stemma keeps as it is and does not edit; use end stop/);
  // Not valid in a UFO: read as before, by the export from the first two and by the canvas as a line.
  const three = /** @type {any} */ ({ ...made('3'), points: made('3').points.map(({ ufoType: _, ...p }) => p) });
  assert.deepEqual(flatPaths(layerOf([three]), { glyphs: {} }).closed[0].points.filter((/** @type {any} */ p) => p.kind === 'handle').map((/** @type {any} */ p) => [p.x, p.y]), HANDLES[3].slice(0, 2));
});

test('the inspector and the master comparison say quadratic curve, and give no length to a handle that belongs to no node', () => {
  const font = createSampleFont();
  for (const L of Object.values(font.glyphs.n.layers)) Object.assign(L, { paths: [wave()], components: [], treatments: [], anchors: [] });
  const info = /** @type {any} */ (infoModel({ font, glyph: 'n', master: 'm-light', layer: font.glyphs.n.layers['m-light'], selection: ['h2'], measure: measureLayer }));
  assert.deepEqual(info.rows.filter((/** @type {string[]} */ [k]) => k === 'length' || k === 'tension'), [['length', '—'], ['tension', '—']]);
  assert.doesNotMatch(JSON.stringify(inspection(font, 'n', { current: 'm-light', select: 'n3' })), /spline/);
  assert.match(JSON.stringify(inspection(font, 'n', { current: 'm-light', select: 'n3' })), /quadratic/);
});

test('Set side bearings gives the bearings asked for, measured on the outline that is exported', () => {
  for (const kind of ALL) {
    const layer = layerOf([made(kind), other]);
    const r = registry.get('setSidebearings').fn(layer, { left: 40, right: 60 }, {}), after = layerMetrics(twinOf(r.layer));
    near(after.left, 40, `${kind} left`, 0.51); near(after.right, 60, `${kind} right`, 1.01);
    assert.ok(findPoint(r.layer, 'h1'), kind);
  }
});
