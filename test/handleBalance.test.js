// One curve's handles in two weights, side by side (#1138): measure handleBalance (src/measure/index.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { makeLayer } from '../src/core/model.js';
import { compareHandles, measures } from '../src/measure/index.js';
import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { vocab } from '../src/vocab/index.js';

/** A quarter curve from (0,0) going up to (100,100) going right, its handles a and b long, closed by two lines. Ids: n2 h3 h4 n5 n6. @param {number} a @param {number} b */
const quarter = (a, b) => makeLayer('q', 'm1', 200, [{ closed: true, points: [[0, 0], [0, a, 'o'], [100 - b, 100, 'o'], [100, 100], [100, 0]] }]);
const read = (/** @type {any} */ layer, id = 's5') => measures.handleBalance.fn(layer, id);
/** @param {Record<string, any>} layers */
const compared = (layers, id = 's5') => compareHandles(Object.fromEntries(Object.entries(layers).map(([n, l]) => [n, { [id]: read(l, id) }])), [id])[id];

test('one curve in two weights: length, tension and angle of each handle, and which way each leans', () => {
  assert.deepEqual(compared({ Light: quarter(60, 40), Bold: quarter(50, 75), Near: quarter(60.128, 60.412), Mid: quarter(55, 55) }), { match: true, perMaster: {
    Light: { start: { node: 'n2', handle: 'h3', length: 60, tension: 0.6, angle: 90 }, end: { node: 'n5', handle: 'h4', length: 40, tension: 0.4, angle: 180 }, leans: 'start' },
    Bold: { start: { node: 'n2', handle: 'h3', length: 50, tension: 0.5, angle: 90 }, end: { node: 'n5', handle: 'h4', length: 75, tension: 0.75, angle: 180 }, leans: 'end' },
    Near: { start: { node: 'n2', handle: 'h3', length: 60.13, tension: 0.6, angle: 90 }, end: { node: 'n5', handle: 'h4', length: 60.41, tension: 0.6, angle: 180 }, leans: 'even' },
    Mid: { start: { node: 'n2', handle: 'h3', length: 55, tension: 0.55, angle: 90 }, end: { node: 'n5', handle: 'h4', length: 55, tension: 0.55, angle: 180 }, leans: 'even' },
  } });
});

test('a curve whose handle lines never cross has no tension and leans no way; a handle on its node has no angle', () => {
  const s = makeLayer('s', 'm1', 200, [{ closed: true, points: [[0, 0], [0, 50, 'o'], [100, 50, 'o'], [100, 100], [200, 0]] }]);
  assert.deepEqual(read(s), { type: 'cubic', start: { node: 'n2', handle: 'h3', length: 50, tension: null, angle: 90 }, end: { node: 'n5', handle: 'h4', length: 50, tension: null, angle: 270 }, leans: null });
  assert.deepEqual([read(quarter(0, 40)).start.length, read(quarter(0, 40)).start.angle], [0, null]);
  // Just under the right, where 360 would be the same direction as 0.
  const low = makeLayer('l', 'm1', 200, [{ closed: true, points: [[0, 0], [5000, -0.1, 'o'], [6000, 50, 'o'], [6000, 100], [0, 100]] }]);
  assert.equal(read(low).start.angle, 0);
});

test('masters that do not match at a segment: where and why, and no number', () => {
  const line = structuredClone(quarter(60, 40));
  line.paths[0].points = line.paths[0].points.filter((/** @type {any} */ p) => p.kind === 'node');
  const other = structuredClone(quarter(60, 40));
  other.paths[0].points[1].id = 'h9';
  const elsewhere = structuredClone(quarter(60, 40));
  elsewhere.paths[0].points[0].id = 'n9';
  for (const [bold, why] of /** @type {[any, string][]} */ ([
    [line, 'in Bold it is a line'],
    [makeLayer('e', 'm1', 200, []), 'Bold has no segment s5'],
    [other, 'in Bold it runs from n2 to n5 with h9 and h4'],
    [elsewhere, 'in Bold it runs from n9 to n5 with h3 and h4'],
  ])) {
    assert.deepEqual(compared({ Light: quarter(60, 40), Bold: bold }), { match: false, why });
    // The first master is no more right than the others, and a line in it is said of it.
    if (bold !== other && bold !== elsewhere) assert.deepEqual(compared({ Bold: bold, Light: quarter(60, 40) }), { match: false, why });
  }
});

test('the command: by the measure\'s name and by a designer\'s word, for a set and for many glyphs, and the font stays as it is', async () => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' }), { font } = s;
  const one = await runCommand(s, 'measure handleBalance s10');
  assert.deepEqual([one.glyph, one.units], ['n', { length: 'fontUnit', tension: 'ratio', angle: 'degree' }]);
  assert.deepEqual(Object.entries(one.compared.s10.perMaster).map(([m, r]) => [m, /** @type {any} */ (r).leans]), [['Light', 'start'], ['Bold', 'end']]);
  for (const word of ['"uneven handles"', '"uneven tension"', '"handle balance"']) assert.deepEqual((await runCommand(s, `measure ${word} s10`)).compared, one.compared, word);
  const set = await runCommand(s, 'find n / all >> segment[type=cubic]');
  assert.deepEqual((await runCommand(s, `measure handleBalance ${set.handle}`)).compared.s10, one.compared.s10);
  const both = await s.tools.measure('handleBalance', ['n/Light/p1/s10', 'o/Light/p1/s5']);
  assert.deepEqual(both.perGlyph.n.s10, one.compared.s10);
  assert.equal(both.perGlyph.o.s5.match, true);
  assert.deepEqual((await runCommand(s, 'measure handleBalance n4')).compared, { n4: { match: false, why: 'Light has no segment n4; Bold has no segment n4' } });
  assert.equal(s.font, font);
});

test('a selection of points means the curves they are of: one handle, or both nodes; anything else says what to select', async () => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' }), one = (await runCommand(s, 'measure handleBalance s10')).compared.s10;
  const { start, end } = one.perMaster.Light;
  for (const ids of [[start.handle], [end.handle], [start.node, end.node], ['s10']]) {
    s.state.selection = new Set(ids);
    assert.deepEqual((await runCommand(s, 'measure handleBalance')).compared, { s10: one }, String(ids));
  }
  for (const ids of [[], [start.node]]) {
    s.state.selection = new Set(ids);
    await assert.rejects(async () => runCommand(s, 'measure handleBalance @selection'), /no curve is selected\. Select one of its handles or both its nodes/, String(ids));
  }
});

test('an intermediate layer counts, in one glyph and in several, with workers\' snapshots and without', async () => {
  const font = createSampleFont(), n = font.glyphs.n, [light] = font.masters;
  const middle = structuredClone(n.layers[light.id]);
  const path = middle.paths.find((/** @type {any} */ p) => p.points.some((/** @type {any} */ q) => q.id === 'n10')), at = path.points.findIndex((/** @type {any} */ q) => q.id === 'n10');
  path.points.splice(at - 2, 2);
  const withLayer = /** @type {any} */ ({ ...n, intermediates: { i1: middle } });
  const s = createSession({ font: { ...font, glyphs: { ...font.glyphs, n: withLayer } }, glyph: 'n' });
  const one = await runCommand(s, 'measure handleBalance s10');
  assert.equal(one.compared.s10.match, false);
  assert.match(one.compared.s10.why, /^in Light~i1 it is a line$/);
  const several = await s.tools.measure('handleBalance', ['n/Light/p1/s10', 'o/Light/p1/s5']);
  assert.deepEqual(several.perGlyph.n.s10, one.compared.s10);
  const x = await s.tools.measure('x', ['n/Light/p1/n10', 'o/Light/p1/n2']);
  assert.deepEqual(Object.keys(x.perGlyph.n), ['Light', 'Bold', 'Light~i1'], 'any measure');
});

test('one master: the numbers, and that there is nothing to compare', async () => {
  const font = createSampleFont(), light = font.masters[0];
  const glyphs = Object.fromEntries(Object.entries(font.glyphs).map(([n, g]) => [n, { ...g, layers: { [light.id]: g.layers[light.id] } }]));
  const r = await runCommand(createSession({ font: { ...font, masters: [light], glyphs }, glyph: 'n' }), 'measure handleBalance s10');
  assert.deepEqual([Object.keys(r.compared.s10.perMaster), /nothing to compare/.test(r.note)], [['Light'], true]);
});

test('a master that a glyph has no layer in is named, for one glyph and for several', async () => {
  const font = createSampleFont(), [light, bold] = font.masters, mid = { ...bold, id: 'm-mid', name: 'Mid' };
  const only = { ...font.glyphs.n, layers: { [light.id]: font.glyphs.n.layers[light.id] } };
  const s = createSession({ font: { ...font, masters: [light, bold, mid], glyphs: { ...font.glyphs, n: only } }, glyph: 'n' });
  const said = 'n has no layer in Bold, Mid, which is not compared. n has one layer, so there is nothing to compare it with.';
  assert.equal((await runCommand(s, 'measure handleBalance s10')).note, said);
  assert.equal((await s.tools.measure('handleBalance', ['n/Light/p1/s10', 'o/Light/p1/s5'])).note, `${said} o has no layer in Mid, which is not compared.`);
  assert.equal((await runCommand(createSession({ font, glyph: 'n' }), 'measure handleBalance s10')).note, undefined);
  // An intermediate layer is another one to compare with.
  const two = createSession({ font: { ...font, glyphs: { ...font.glyphs, n: /** @type {any} */ ({ ...only, intermediates: { i1: only.layers[light.id] } }) } }, glyph: 'n' });
  assert.equal((await runCommand(two, 'measure handleBalance s10')).note, 'n has no layer in Bold, which is not compared.');
});

test('no selector filters by a record, and nothing in the vocabulary promises a warning about uneven handles', async () => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  for (const p of ['handleBalance>0.1', 'uneven handles=1']) await assert.rejects(runCommand(s, `find n / all >> segment[${p}]`), /holds several numbers.*\n.*segment\[tension<0\.55\]/, p);
  await assert.rejects(runCommand(s, 'find n / all >> segment[nonsense>1]'), (/** @type {Error} */ e) => /select by: .*tension/.test(e.message) && !/handleBalance/.test(e.message));
  for (const w of ['uneven tension', 'uneven handle', 'uneven handles']) assert.equal(vocab.resolve(w, { log: false }), 'handleBalance');
  assert.equal(vocab.get('tensionRange') ?? null, null);
});
