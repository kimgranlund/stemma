// What a file says is text in the page, never markup (#1322). A saved proposal brings whole glyphs as they were written: text in
// the place of a number is refused where it comes in, and the drawings named here write nothing but numbers and escaped text
// if one came in all the same. Not covered: explain's rings and the frame of a question's variant.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStage, renderFrame, anchorMarks } from '../src/canvas/render.js';
import { overlayMarkup } from '../src/canvas/overlay.js';
import { beforeAfterHtml, changedDrawings } from '../src/agent/glyphThumbs.js';
import { layerToSVG } from '../src/core/svgpath.js';
import { escapeHtml } from '../src/core/html.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { guideToSVG, inspectGuides } from '../src/canvas/inspectGuides.js';
import { cellHtml } from '../src/ui/glyphCells.js';
import { oddNumberIn } from '../src/core/glyphNumbers.js';
import { checkProposedOn, proposedOn } from '../src/core/proposedOn.js';
import { createMemoryFS } from '../src/store/fs.js';
import { setup } from './support/files.js';

const BAD = '"></title><img src=x onerror=alert(1)>';
const clean = (/** @type {string} */ html, /** @type {string} */ where) => { assert.ok(html.length > 20, `${where} drew something`); assert.doesNotMatch(html, /<img/, where); };

/** A layer whose numbers and names are markup, but for the points that keep names on the list, so that something is drawn. @param {any} layer @param {string} place */
function hostile(layer, place) {
  const l = structuredClone(layer), points = l.paths.flatMap((/** @type {any} */ p) => p.points);
  if (place === 'width') l.width = BAD;
  if (place === 'x') for (const p of points) p.x = BAD;
  if (place === 'y') for (const p of points) p.y = BAD;
  if (place === 'id') points.forEach((/** @type {any} */ p, /** @type {number} */ i) => { p.id = `${BAD}${i}`; });
  if (place === 'path') l.paths.forEach((/** @type {any} */ p, /** @type {number} */ i) => { p.id = `${BAD}${i}`; });
  if (place === 'anchor') l.anchors = [{ id: BAD, name: BAD, x: BAD, y: BAD }];
  return l;
}
const PLACES = ['width', 'x', 'y', 'id', 'path', 'anchor'];

/** Just enough of an element for the stage; what is written as markup is kept by element. @param {any[]} made */
function fakeDocument(made) {
  const doc = {
    createElementNS() {
      const el = /** @type {any} */ ({ innerHTML: '', dataset: {}, style: {}, children: [], ownerDocument: doc, setAttribute() {}, removeAttribute() {}, remove() {}, append() {}, prepend() {}, insertBefore() {}, appendChild(/** @type {any} */ c) { this.children.push(c); return c; } });
      made.push(el);
      return el;
    },
  };
  return /** @type {any} */ (doc);
}

test('the canvas writes what a layer holds as text and numbers', (t) => {
  const was = globalThis.document, made = /** @type {any[]} */ ([]);
  globalThis.document = fakeDocument(made);
  t.after(() => { globalThis.document = was; });
  const font = createSampleFont(), master = font.masters[0], layer = font.glyphs.n.layers[master.id];
  const view = { zoom: 1, tx: 0, ty: 0, matrix: 'matrix(1 0 0 -1 0 0)' };
  for (const place of PLACES) {
    const l = hostile(layer, place), stage = createStage(/** @type {any} */ (document.createElementNS('', 'svg')));
    // The top of the arch lies just past the edge of this zone, so that its node is named.
    renderFrame(stage, /** @type {any} */ ({
      view, layer: l, metrics: master.metrics, zones: { metrics: { xHeight: 500 }, zones: { xHeight: 3 } }, selection: new Set(),
      context: [{ layer: l, offset: place === 'width' ? l.width : 0 }], ghost: l, ghostMoved: l.paths[0].points, notes: [{ x: 0, y: 0, n: 1, question: place === 'id' ? BAD : 'q1' }],
    }));
    const html = made.map((el) => el.innerHTML).join('\n');
    if (place === 'id') assert.match(html, /zone-miss.*&lt;img/, 'a node outside a zone is named');
    clean(html, `canvas, ${place}`);
    made.length = 0;
  }
  const at = (/** @type {number} */ x, /** @type {number} */ y) => ({ x, y });
  clean(anchorMarks(hostile(layer, 'anchor').anchors, at), 'anchors');
  clean(overlayMarkup([{ kind: 'label', cls: 'a', p: { x: BAD, y: BAD }, text: BAD }], at), 'overlay');
});

test('the drawings in the chat and in an exported picture write what a layer holds as numbers', () => {
  for (const place of PLACES) {
    const before = createSampleFont(), after = structuredClone(before), id = after.masters[0].id;
    after.glyphs.n.layers[id] = hostile(after.glyphs.n.layers[id], place);
    if (place === 'width') after.glyphs.n.layers[id].paths[0].points[0].x += 5; // a move, so that the letter is drawn
    const changes = changedDrawings(before, after, id);
    if (['x', 'y', 'id', 'path', 'width'].includes(place)) assert.ok(changes?.glyphs.length, place);
    if (changes?.glyphs.length) clean(beforeAfterHtml(/** @type {any} */ ({ before, after, changes, escape: escapeHtml })), `chat, ${place}`);
    clean(layerToSVG(after.glyphs.n.layers[id], { desc: BAD }), `picture, ${place}`);
  }
});

test('the inspector\'s guides and the glyph cells write numbers', () => {
  const at = (/** @type {any} */ x, /** @type {any} */ y) => ({ id: 'n1', x, y });
  for (const [x, y] of [[BAD, 0], [0, BAD]]) for (const type of ['line', 'cubic', 'quadratic']) {
    const report = { reference: { id: 'a', name: 'A' }, sources: { a: [{ path: 'p1', order: 0, nodes: [], segments: [{ type, points: [at(x, y), at(x, y), at(x, y), at(x, y)] }] }] }, displaced: {} };
    const { guides } = inspectGuides(/** @type {any} */ (report), { inspect: { segments: true, landmarks: false }, master: 'a', entries: [], width: 500, widths: {} });
    assert.equal(guides.length, 1);
    clean(guideToSVG(guides[0], 1, escapeHtml), `guide, ${type}`);
  }
  for (const as of /** @type {const} */ (['cell', 'row', 'grid'])) clean(cellHtml({ name: BAD, glyph: /** @type {any} */ ({ unicodes: [BAD.toUpperCase()], label: BAD }), svg: '', as }).toLowerCase(), `cell, ${as}`);
});

/** The places of a glyph's record that are asked for a number, with text there instead. @type {Record<string, (g: any, l: any) => void>} */
const NUMBERS = {
  'width': (_, l) => { l.width = BAD; }, 'height': (_, l) => { l.height = BAD; }, 'x of a point': (_, l) => { l.paths[0].points[0].x = BAD; }, 'y of a point': (_, l) => { l.paths[0].points[0].y = BAD; },
  'x of an anchor': (_, l) => { l.anchors = [{ id: 'a1', name: 'top', x: BAD, y: 0 }]; }, 'y of an anchor': (_, l) => { l.anchors = [{ id: 'a1', name: 'top', x: 0, y: BAD }]; },
  'transform': (_, l) => { l.components = [{ id: 'c1', base: 'o', transform: [1, 0, 0, 1, BAD, 0] }]; }, 'transform, no list': (_, l) => { l.components = [{ id: 'c1', base: 'o', transform: BAD }]; },
  'id counter': (_, l) => { l.seq = BAD; },
  'code point': (g) => { g.unicodes = [BAD]; }, 'code points, no list': (g) => { g.unicodes = BAD; }, 'label': (g) => { g.label = BAD; },
  'a list for a number': (_, l) => { l.width = [BAD]; }, 'an intermediate layer': (g, l) => { g.intermediates = { i1: { ...structuredClone(l), width: BAD } }; }, 'a smart layer': (g, l) => { g.smartLayers = { [l.masterId]: [{ ...structuredClone(l), width: BAD }] }; },
};
/** @param {(g: any, l: any) => void} spoil */
function spoiled(spoil) {
  const font = createSampleFont(), g = structuredClone(font.glyphs.n);
  spoil(g, g.layers[font.masters[0].id]);
  return g;
}

test('a glyph\'s record with text for a number is not put in the font, and nothing else of the step is', () => {
  for (const [what, spoil] of Object.entries(NUMBERS)) {
    const s = setup().session, before = s.font;
    assert.throws(() => s.tools.edit([{ op: 'restoreGlyphs', args: { glyphs: { v: null, n: spoiled(spoil) } } }]), /not a number, so nothing was put back/, what);
    assert.equal(s.font, before, what);
  }
  assert.match(oddNumberIn(spoiled((_, l) => { l.width = Infinity; })) ?? '', /the width/, 'no finite number is no number either');
  const s = setup().session;
  s.tools.edit([{ op: 'restoreGlyphs', args: { glyphs: { n: spoiled((_, l) => { l.width = 612; }) } } }]);
  assert.equal(s.font.glyphs.n.layers['m-light'].width, 612);
});

test('what a font\'s own files bring as text is no reason to refuse its restore, nor a proposal saved on it', async () => {
  // Each as a file edited by hand can hold it; Stemma writes them as numbers.
  const kept = { metricsKeys: { left: { value: '60' } }, axes: [{ name: 'Height', min: '0', max: '100' }] };
  const rootFS = createMemoryFS(), a = setup({ rootFS }), s = a.session, n = s.font.glyphs.n;
  const part = (/** @type {any} */ l) => ({ ...l, location: { Height: '100' }, metricsKeys: { right: { value: 'wide' } } });
  s.state.font = { ...s.font, glyphs: { ...s.font.glyphs, n: { ...n, ...kept, layers: Object.fromEntries(Object.entries(n.layers).map(([m, l]) => [m, part(l)])) } } };
  await a.run('save');
  const b = setup({ rootFS }), id = (await b.run('projects'))[0].id;
  assert.deepEqual((await b.run(`open ${id}`)).problems, []);
  assert.deepEqual(b.session.font.glyphs.n.metricsKeys, kept.metricsKeys);
  await b.run('checkpoint base');
  b.session.tools.edit([{ op: 'setWidth', args: { width: 777 } }], { glyph: 'n' });
  await b.run('restore base');
  assert.equal(b.session.font.glyphs.n.layers['m-light'].width, n.layers['m-light'].width);
  b.session.tools.edit([{ op: 'setWidth', args: { width: 612 } }], { glyph: 'n', propose: true });
  await b.run('save');
  const c = setup({ rootFS }), opened = await c.run(`open ${id}`);
  assert.deepEqual(opened.problems, []);
  assert.equal(c.session.state.proposals.size, 1);
});

test('text for a number is not read in the font that a saved proposal says it was made on, or in that font\'s masters', () => {
  const s = setup().session;
  s.tools.edit([{ op: 'setMaster', args: { master: 'Light', metrics: { xHeight: 510 } } }, { op: 'setWidth', args: { width: 600 } }], { propose: true, glyph: 'n' });
  const p = [...s.state.proposals.values()][0], on = () => structuredClone(proposedOn(p)), id = s.font.glyphs.n.id;
  checkProposedOn(on());
  for (const [what, spoil] of Object.entries(NUMBERS)) {
    const bad = on();
    spoil(bad.glyphs[id], bad.glyphs[id].layers['m-light']);
    assert.throws(() => checkProposedOn(bad), /not a number/, what);
  }
  for (const k of ['location', 'metrics', 'zones']) {
    const bad = on();
    /** @type {any} */ (bad.masters)[0][k] = { xHeight: BAD };
    assert.throws(() => checkProposedOn(bad), /the master Light: .*not a number/, k);
  }
});

test('a saved proposal with text for a number does not open, is named, and stays on disk', async () => {
  const rootFS = createMemoryFS(), a = setup({ rootFS }), s = a.session;
  s.tools.edit([{ op: 'restoreGlyphs', args: { glyphs: { n: spoiled((_, l) => { l.width = 612; }) } } }], { propose: true });
  await a.run('save');
  const [path, bytes] = [...rootFS.files].find(([p]) => p.includes('/proposals/')) ?? assert.fail('no saved proposal');
  const text = new TextDecoder().decode(bytes), hostile = text.replace(/"width": ?612/, () => `"width": ${JSON.stringify(BAD)}`);
  assert.notEqual(hostile, text);
  rootFS.files.set(path, new TextEncoder().encode(hostile));
  const b = setup({ rootFS }), opened = await b.run(`open ${(await b.run('projects'))[0].id}`);
  assert.equal(b.session.state.proposals.size, 0);
  assert.match(JSON.stringify(opened), /not a number/);
  assert.ok(rootFS.files.has(path));
});
