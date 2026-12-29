// Editing live smart components: axes, smart layers, placement values and smart-layer addressing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { createProjectStore } from '../src/store/store.js';
import { createMemoryFS } from '../src/store/fs.js';
import { loadProject, saveProject } from '../src/store/project.js';
import { createSession } from '../src/agent/session.js';
import { registry } from '../src/kernel/index.js';
import { runCommand } from '../src/agent/cli.js';
import { replayScript } from '../src/agent/scriptFile.js';
import { openedMessage } from '../src/store/openingReport.js';
import { componentPaths, everyLayer, masterById } from '../src/core/model.js';
import { smartProblems } from '../src/core/smart.js';
import { writeGlyphs } from '../src/store/glyphsApp/writeGlyphs.js';
import { setup } from './support/files.js';

const FIX = fileURLToPath(new URL('fixtures/glyphs/GlyphsUnitTestSans3.glyphs', import.meta.url));

async function session(glyph = 'h') {
  const store = createProjectStore(createMemoryFS());
  const r = await store.importGlyphs({ bytes: await readFile(FIX), fileName: 'GlyphsUnitTestSans3.glyphs' });
  return createSession({ font: r.font, glyph });
}

const drawn = (font, name, masterId) => { const l = font.glyphs[name].layers[masterId]; return [...l.paths, ...componentPaths(l, font)]; };
const top = (paths) => Math.max(...paths.flatMap((p) => p.points.map((q) => q.y)));
const stemOf = (font, m) => font.glyphs.h.layers[m].components.find((c) => c.base === '_part.stem');

test('setComponentValues reshapes one placement in one master, and undo puts it back', async () => {
  const s = await session();
  const [light, regular] = s.font.masters.map((m) => m.id);
  const c = stemOf(s.font, light);
  const stemTop = (font, m) => top(componentPaths({ ...font.glyphs.h.layers[m], components: [stemOf(font, m)] }, font));
  const before = { light: stemTop(s.font, light), regular: stemTop(s.font, regular) };
  // _part.stem's height runs 0..100; the h's stem sits at 100. At 50 the stem is half way between the two shapes.
  const r = s.tools.edit([{ op: 'setComponentValues', args: { id: c.id, values: { height: 50 } } }], { glyph: 'h', why: 'shorten the stem' });
  assert.equal(r.applied, true);
  assert.deepEqual(stemOf(s.font, light).values, { height: 50 });
  assert.ok(stemTop(s.font, light) < before.light, 'the stem got shorter in Light');
  assert.equal(stemTop(s.font, regular), before.regular, 'Regular is untouched');
  s.tools.history('undo');
  assert.equal(stemTop(s.font, light), before.light);
  assert.throws(() => s.tools.edit([{ op: 'setComponentValues', args: { id: c.id, values: { width: 1 } } }], { glyph: 'h' }), /no axis width/);
});

test('setComponentValues in all masters; a value outside the range warns and extrapolates', async () => {
  const s = await session();
  const c = stemOf(s.font, s.font.masters[0].id);
  const r = s.tools.edit([{ op: 'setComponentValues', args: { id: c.id, values: { height: 120 } } }], { glyph: 'h', allMasters: true });
  for (const m of s.font.masters) assert.deepEqual(stemOf(s.font, m.id).values, { height: 120 });
  assert.match(r.warnings.join(' '), /outsideAxis/);
});

test('addGlyphAxis and addSmartLayer make a new part smart; editing the smart layer by address reshapes placements', async () => {
  const s = await session('A');
  const m = s.font.masters[0];
  s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: 'A', name: 'Tall', min: 0, max: 100 } }], { why: 'axis' });
  // The master layer sits at max (100); a smart layer at 0 starts as a copy, so nothing changes yet.
  const r = s.tools.edit([{ op: 'addSmartLayer', args: { glyph: 'A', location: { Tall: 0 } } }], { why: 'layer' });
  assert.equal(r.applied, true);
  const A = s.font.glyphs.A;
  assert.deepEqual(A.axes, [{ name: 'Tall', min: 0, max: 100 }]);
  assert.equal(Object.keys(A.smartLayers).length, s.font.masters.length);
  const sl = A.smartLayers[m.id][0];
  assert.equal(sl.smartId, 's1');
  assert.deepEqual(sl.location, { Tall: 0 });
  // Move every node of the smart layer in Light down 100 by address: A~s1.
  const ids = sl.paths.flatMap((p) => p.points.filter((q) => q.kind === 'node').map((q) => `A/${m.name}~s1/${p.id}/${q.id}`));
  s.tools.edit([{ op: 'moveNodes', args: { ids, dx: 0, dy: -100 } }], { why: 'squash' });
  assert.equal(top(s.font.glyphs.A.smartLayers[m.id][0].paths), top(A.layers[m.id].paths) - 100);
  assert.equal(top(s.font.glyphs.A.layers[m.id].paths), top(A.layers[m.id].paths), 'the master layer did not move');
  // A placement of A at Tall = 50 draws half way.
  s.tools.edit([{ op: 'createGlyph', args: { glyph: 'Asmall' } }, { op: 'addComponent', args: { base: 'A' } }], { why: 'place' });
  const comp = s.font.glyphs.Asmall.layers[m.id].components[0];
  assert.equal(top(drawn(s.font, 'Asmall', m.id)), top(A.layers[m.id].paths), 'no values: the master shape');
  s.tools.edit([{ op: 'setComponentValues', args: { id: comp.id, values: { Tall: 50 } } }], { glyph: 'Asmall' });
  assert.ok(Math.abs(top(drawn(s.font, 'Asmall', m.id)) - (top(A.layers[m.id].paths) - 50)) < 1e-9);
  assert.deepEqual(smartProblems(s.font), []);
});

test('a structural edit to a part runs in its smart layers too, so they stay compatible', async () => {
  const s = await session('_part.stem');
  const g0 = s.font.glyphs['_part.stem'];
  const m = s.font.masters[0];
  const seg = g0.layers[m.id].paths[0].points.find((q) => q.kind === 'node');
  s.tools.edit([{ op: 'insertNode', args: { segment: 's' + seg.id.slice(1), at: { arc: 0.5 } } }], { why: 'add a node' });
  const g = s.font.glyphs['_part.stem'];
  const count = (l) => l.paths.map((p) => p.points.length).join();
  for (const mm of s.font.masters) for (const sl of g.smartLayers[mm.id]) assert.equal(count(sl), count(g.layers[mm.id]), `${mm.name} ${sl.smartId}`);
  assert.deepEqual(smartProblems(s.font), []);
});

test('setGlyphAxis renames through locations and placements and clamps values; removeGlyphAxis is refused while a layer sits off the default', async () => {
  const s = await session();
  const c = stemOf(s.font, s.font.masters[0].id);
  s.tools.edit([{ op: 'setComponentValues', args: { id: c.id, values: { height: 120 } } }], { glyph: 'h' });
  assert.throws(() => s.tools.edit([{ op: 'setGlyphAxis', args: { glyph: '_part.stem', name: 'height', max: 80 } }]), /smart layer s1 sits at height = 100/);
  const r = s.tools.edit([{ op: 'setGlyphAxis', args: { glyph: '_part.stem', name: 'height', rename: 'Height', max: 110 } }], { why: 'rename' });
  assert.ok(r.applied, JSON.stringify(r));
  const g = s.font.glyphs['_part.stem'];
  assert.deepEqual(g.axes.map((a) => a.name), ['Height']);
  for (const m of s.font.masters) for (const sl of g.smartLayers[m.id] ?? []) assert.ok(!('height' in sl.location));
  assert.deepEqual(stemOf(s.font, s.font.masters[0].id).values, { Height: 110 });
  assert.match(r.warnings.join(' '), /valuesClamped/);
  assert.throws(() => s.tools.edit([{ op: 'deleteGlyphAxis', args: { glyph: '_part.stem', name: 'Height' } }]), /sits at Height/);
});

/** The font of these tests with an intermediate and a smart layer in h too, each placing the stem with a height of its own. */
async function everywhere() {
  const s = await session(), { h } = s.font.glyphs, m = s.font.masters[0].id;
  const at = (/** @type {number} */ height, /** @type {object} */ own) => ({ ...structuredClone(h.layers[m]), ...own, components: h.layers[m].components.map((/** @type {any} */ c) => (c.base === '_part.stem' ? { ...c, values: { height } } : c)) });
  const font = { ...s.font, designspace: { ...s.font.designspace, intermediates: [{ id: 'i1', name: '{500}', master: m, location: { wght: 500 } }] },
    glyphs: { ...s.font.glyphs, h: { ...h, intermediates: { i1: at(60, { masterId: m }) }, smartLayers: { [m]: [at(90, { masterId: m, smartId: 's7' })] } } } };
  const t = createSession({ font, glyph: 'h' });
  const values = () => { const g = t.font.glyphs.h; return [g.intermediates.i1, g.smartLayers[m][0]].map((l) => l.components.find((/** @type {any} */ c) => c.base === '_part.stem').values); };
  return { t, values, m };
}

test('an axis edit reaches the placements in intermediate and smart layers too, and undo gives them back', async () => {
  const { t, values, m } = await everywhere(), of = (/** @type {any} */ font) => font.glyphs.h.intermediates.i1.components.find((/** @type {any} */ c) => c.base !== '_part.stem');
  const own = structuredClone(t.font);
  of(own).values = { height: 5 };
  t.state.font = own;
  const other = () => of(t.font).values;
  const drawn = () => componentPaths(t.font.glyphs.h.intermediates.i1, t.font), before = drawn();
  assert.deepEqual(values(), [{ height: 60 }, { height: 90 }]);
  t.tools.edit([{ op: 'setGlyphAxis', args: { glyph: '_part.stem', name: 'height', rename: 'Tall' } }]);
  assert.deepEqual(values(), [{ Tall: 60 }, { Tall: 90 }]);
  assert.deepEqual(other(), { height: 5 }, 'the axis of that name of another part is left alone');
  assert.deepEqual(drawn(), before, 'the rename changes no shape');
  t.tools.history('undo');
  assert.deepEqual(values(), [{ height: 60 }, { height: 90 }]);
  // A range that starts above them clamps them, and the count says so for each layer.
  t.tools.edit([{ op: 'addGlyphAxis', args: { glyph: '_part.stem', name: 'Lean', min: 0, max: 100 } }]);
  const font = structuredClone(t.font), set = (/** @type {any} */ l) => { l.components.find((/** @type {any} */ c) => c.base === '_part.stem').values.Lean = 10; };
  set(font.glyphs.h.intermediates.i1); set(font.glyphs.h.smartLayers[m][0]);
  t.state.font = font;
  const r = t.tools.edit([{ op: 'setGlyphAxis', args: { glyph: '_part.stem', name: 'Lean', min: 20 } }]);
  assert.match(r.warnings.join(' '), /2 placement values were clamped to 20 to 100/);
  assert.deepEqual(values(), [{ height: 60, Lean: 20 }, { height: 90, Lean: 20 }]);
  t.tools.edit([{ op: 'deleteGlyphAxis', args: { glyph: '_part.stem', name: 'Lean' } }]);
  assert.deepEqual(values(), [{ height: 60 }, { height: 90 }], 'and a deleted axis leaves no value behind');
});

test('a waiting rename of an axis reaches a value set in an intermediate or a smart layer since', async () => {
  const { t, values, m } = await everywhere();
  const p = t.tools.edit([{ op: 'setGlyphAxis', args: { glyph: '_part.stem', name: 'height', rename: 'Tall' } }], { propose: true });
  const c = t.font.glyphs.h.intermediates.i1.components.find((/** @type {any} */ x) => x.base === '_part.stem');
  for (const [layer, height] of /** @type {[string, number][]} */ ([['i1', 75], ['s7', 85]])) t.tools.edit([{ op: 'setComponentValues', args: { id: c.id, values: { height } }, master: `${m}~${layer}` }], { glyph: 'h' });
  assert.deepEqual(values(), [{ height: 75 }, { height: 85 }]);
  t.tools.commit(p.proposal);
  assert.deepEqual(values(), [{ Tall: 75 }, { Tall: 85 }]);
});

test('a waiting delete of a part\'s axis does not take a value set on it since in a glyph it does not show (#1014)', async () => {
  const s = await session(), m = s.font.masters[0].id;
  s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: '_part.stem', name: 'Depth', min: 0, max: 100 } }]);
  const drop = s.tools.edit([{ op: 'deleteGlyphAxis', args: { glyph: '_part.stem', name: 'Depth' } }], { propose: true });
  assert.ok(!drop.glyphs.includes('A'));
  s.tools.edit([{ op: 'addComponent', args: { base: '_part.stem' } }], { glyph: 'A' });
  const { id } = s.font.glyphs.A.layers[m].components.find((c) => c.base === '_part.stem');
  s.tools.edit([{ op: 'setComponentValues', args: { id, values: { Depth: 70 } } }], { glyph: 'A' });
  assert.throws(() => s.tools.commit(drop.proposal), /the components of A changed since it was proposed/);
  s.tools.history('undo');
  s.tools.commit(drop.proposal);
  assert.ok(!s.font.glyphs['_part.stem'].axes.some((a) => a.name === 'Depth'));
});

test('a waiting rename of a part\'s axis lands, and a value set on it since follows, in a glyph it shows or not (#1014)', async () => {
  const s = await session(), m = s.font.masters[0].id, depth = (/** @type {string} */ glyph, /** @type {number} */ Depth) => {
    const { id } = s.font.glyphs[glyph].layers[m].components.find((c) => c.base === '_part.stem');
    s.tools.edit([{ op: 'setComponentValues', args: { id, values: { Depth } } }], { glyph });
  };
  s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: '_part.stem', name: 'Depth', min: 0, max: 100 } }]);
  depth('h', 40);
  const { proposal } = s.tools.edit([{ op: 'setGlyphAxis', args: { glyph: '_part.stem', name: 'Depth', rename: 'Tall' } }], { propose: true });
  s.tools.edit([{ op: 'addComponent', args: { base: '_part.stem' } }], { glyph: 'A' });
  depth('A', 70);
  depth('h', 60);
  s.tools.commit(proposal);
  const values = (/** @type {string} */ glyph) => s.font.glyphs[glyph].layers[m].components.find((c) => c.base === '_part.stem').values;
  assert.deepEqual([values('A').Tall, values('h').Tall, values('A').Depth, values('h').Depth], [70, 60, undefined, undefined]);
});

test('a waiting delete of one axis beside a rename of another is refused where both have a new value since, also where one gets the other\'s name (#1014)', async () => {
  const axis = (/** @type {string} */ op, /** @type {any} */ args) => ({ op, args: { glyph: '_part.stem', ...args } });
  for (const to of ['Reach', 'Tall']) for (const glyph of ['h', 'A']) {
    const s = await session(), m = s.font.masters[0].id, stem = () => s.font.glyphs[glyph].layers[m].components.find((c) => c.base === '_part.stem');
    const set = (/** @type {any} */ values) => ({ op: 'setComponentValues', args: { id: stem().id, values }, glyph });
    s.tools.edit([axis('addGlyphAxis', { name: 'Tall', min: 0, max: 100 }), axis('addGlyphAxis', { name: 'Depth', min: 0, max: 100 })]);
    if (glyph === 'h') s.tools.edit([set({ Tall: 40, Depth: 10 })]);
    const { proposal } = s.tools.edit([axis('removeGlyphAxis', { name: 'Tall' }), axis('setGlyphAxis', { name: 'Depth', rename: to })], { propose: true });
    if (glyph === 'A') s.tools.edit([{ op: 'addComponent', args: { base: '_part.stem' } }], { glyph });
    // Only the renamed one has a new value: it follows, and the accept lands.
    s.tools.edit([set({ Depth: 20 })]);
    assert.doesNotThrow(() => s.tools.commit(proposal, { trial: true }));
    s.tools.edit([set({ Tall: 70 })]);
    assert.throws(() => s.tools.commit(proposal), new RegExp(`the components of ${glyph} changed since it was proposed`), `${to} ${glyph}`);
    assert.equal(stem().values.Tall, 70);
  }
});

test('a waiting rename of a part\'s axis leaves the value of another part\'s axis of that name alone (#1014)', async () => {
  const s = await session(), m = s.font.masters[0].id, depth = (/** @type {string} */ glyph) => ({ op: 'addGlyphAxis', args: { glyph, name: 'Depth', min: 0, max: 100 } });
  s.tools.edit([depth('_part.stem'), depth('m'), { op: 'addComponent', args: { base: 'm' }, glyph: 'A' }]);
  const { id } = s.font.glyphs.A.layers[m].components.find((c) => c.base === 'm'), set = (/** @type {number} */ Depth) => [{ op: 'setComponentValues', args: { id, values: { Depth } }, glyph: 'A' }];
  s.tools.edit(set(40));
  const { proposal } = s.tools.edit([{ op: 'setGlyphAxis', args: { glyph: '_part.stem', name: 'Depth', rename: 'Tall' } }, { op: 'setWidth', args: { width: 700 }, glyph: 'A' }], { propose: true });
  s.tools.edit(set(70));
  s.tools.commit(proposal);
  assert.deepEqual([s.font.glyphs.A.layers[m].width, s.font.glyphs.A.layers[m].components.find((c) => c.base === 'm').values], [700, { Depth: 70 }]);
});

test('and so where the edit, or the designer since, renames the part (#1014)', async () => {
  const stem = '_part.stem', bar = '_part.bar', step = (/** @type {string} */ op, /** @type {any} */ args) => ({ op, args });
  const height = (/** @type {string} */ glyph) => step('setGlyphAxis', { glyph, name: 'height', rename: 'Tall' });
  const one = step('renameGlyph', { glyph: stem, to: bar }), batch = step('renameGlyphs', { glyphs: [stem], find: 'stem', replace: 'bar' });
  const after = step('renameGlyph', { glyph: stem, to: '_part.post' });
  for (const [steps, since] of /** @type {[any[], any[]][]} */ ([[[one, height(bar)], []], [[after, step('renameGlyph', { glyph: '_part.post', to: bar }), height(bar)], []], [[batch, height(bar)], []], [[height(stem), one], []], [[height(stem)], [after]]])) for (const glyph of ['h', 'A']) {
    const s = await session(), m = s.font.masters[0].id, { id: partId } = s.font.glyphs[stem];
    const placed = () => s.font.glyphs[glyph].layers[m].components.find((/** @type {any} */ c) => s.font.glyphs[c.base]?.id === partId);
    // A width of h, so that the proposal shows it.
    const { proposal } = s.tools.edit([{ op: 'setWidth', args: { width: 700 }, glyph: 'h' }, ...steps], { propose: true });
    if (glyph === 'A') s.tools.edit([{ op: 'addComponent', args: { base: stem } }], { glyph });
    s.tools.edit([{ op: 'setComponentValues', args: { id: placed().id, values: { height: 70 } }, glyph }]);
    if (since.length) s.tools.edit(since);
    s.tools.commit(proposal);
    assert.deepEqual(placed().values, { Tall: 70 }, `${steps.map((x) => x.op)} ${glyph}`);
  }
  // Nor is one refused that also sets that value, where the designer has only renamed the part since.
  const r = await session(), first = r.font.masters[0].id, { id } = stemOf(r.font, first);
  r.tools.edit([{ op: 'setComponentValues', args: { id, values: { height: 40 } }, glyph: 'h' }]);
  const { proposal: waits } = r.tools.edit([height(stem), { op: 'setComponentValues', args: { id, values: { Tall: 55 } }, glyph: 'h' }], { propose: true });
  r.tools.edit([after]);
  r.tools.commit(waits);
  assert.deepEqual(r.font.glyphs.h.layers[first].components.find((/** @type {any} */ c) => c.id === id).values, { Tall: 55 });
  // A name that goes to another part means that one from there on: the value of the first is left alone.
  const s = await session(), m = s.font.masters[0].id;
  s.tools.edit([step('addGlyphAxis', { glyph: 'm', name: 'height', min: 0, max: 100 })]);
  const { proposal } = s.tools.edit([one, step('renameGlyph', { glyph: 'm', to: stem }), step('deleteGlyphAxis', { glyph: stem, name: 'height' })], { propose: true });
  s.tools.edit([{ op: 'setComponentValues', args: { id: stemOf(s.font, m).id, values: { height: 70 } }, glyph: 'h' }]);
  s.tools.commit(proposal);
  assert.equal(s.font.glyphs.h.layers[m].components.find((/** @type {any} */ c) => c.base === bar).values.height, 70);
});

test('a waiting rename of an axis does not take a value of another one that the designer has given that name since (#1014)', async () => {
  const s = await session(), m = s.font.masters[0].id, stem = '_part.stem', { id } = stemOf(s.font, m), set = (/** @type {any} */ values) => ({ op: 'setComponentValues', args: { id, values }, glyph: 'h' });
  s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: stem, name: 'Depth', min: 0, max: 100 } }, set({ height: 20, Depth: 20 })]);
  const { proposal } = s.tools.edit([{ op: 'restoreGlyphs', args: { glyphs: { [stem]: s.font.glyphs[stem] } } }, { op: 'setGlyphAxis', args: { glyph: stem, name: 'Depth', rename: 'Wide' } }], { propose: true });
  s.tools.edit([set({ height: 90 }), { op: 'setGlyphAxis', args: { glyph: stem, name: 'height', rename: 'Wide' } }]);
  assert.throws(() => s.tools.commit(proposal), /\bh\b/);
  assert.throws(() => s.tools.commit(proposal, { exceptGlyphs: [stem] }), /the components of h changed since it was proposed/);
  assert.deepEqual(stemOf(s.font, m).values, { Wide: 90, Depth: 20 });
});

test('a waiting edit that puts a part back and renames its axis lands where the designer has brought the part back too, and set a value (#1014)', async () => {
  const part = '_part.extra', step = (/** @type {string} */ op, /** @type {any} */ args) => ({ op, args });
  const rename = (/** @type {string} */ name, /** @type {string} */ to) => step('setGlyphAxis', { glyph: part, name, rename: to });
  for (const [steps, set, values] of /** @type {[any[], any, any][]} */ ([[[rename('Height', 'Tall')], { Height: 70 }, { Tall: 70 }], [[step('deleteGlyphAxis', { glyph: part, name: 'Height' }), rename('Depth', 'Height')], { Depth: 20 }, { Height: 20 }]])) {
    const s = await session(), m = s.font.masters[0].id;
    s.tools.edit([step('createGlyph', { glyph: part }), ...['Height', 'Depth'].map((name) => step('addGlyphAxis', { glyph: part, name, min: 0, max: 100 }))]);
    const record = s.font.glyphs[part];
    s.tools.edit([step('deleteGlyph', { glyph: part })]);
    const { proposal } = s.tools.edit([step('restoreGlyphs', { glyphs: { [part]: record } }), ...steps], { propose: true });
    s.tools.history('undo');
    s.tools.edit([step('addComponent', { base: part })], { glyph: 'A' });
    const placed = () => s.font.glyphs.A.layers[m].components.find((/** @type {any} */ c) => c.base === part);
    s.tools.edit([{ op: 'setComponentValues', args: { id: placed().id, values: set }, glyph: 'A' }]);
    s.tools.commit(proposal);
    assert.deepEqual(placed().values, values);
  }
  // Put back over itself and then renamed, it is still that part.
  const r = await session(), first = r.font.masters[0].id, stemId = stemOf(r.font, first).id;
  const { proposal: over } = r.tools.edit([{ op: 'setWidth', args: { width: 700 }, glyph: 'h' }, step('restoreGlyphs', { glyphs: { '_part.stem': r.font.glyphs['_part.stem'] } }), step('renameGlyph', { glyph: '_part.stem', to: '_part.bar' }), step('setGlyphAxis', { glyph: '_part.bar', name: 'height', rename: 'Tall' })], { propose: true });
  r.tools.edit([{ op: 'setComponentValues', args: { id: stemId, values: { height: 70 } }, glyph: 'h' }]);
  r.tools.commit(over);
  assert.deepEqual(r.font.glyphs.h.layers[first].components.find((/** @type {any} */ c) => c.id === stemId).values, { Tall: 70 });
  // Put back beside the glyph that holds its id, it is another part, and the axes of the first are left alone.
  const s = await session(), m = s.font.masters[0].id, stem = '_part.stem';
  const { proposal } = s.tools.edit([step('restoreGlyphs', { glyphs: { [part]: s.font.glyphs[stem] } }), rename('height', 'Tall'), { op: 'setWidth', args: { width: 700 }, glyph: 'h' }], { propose: true });
  s.tools.edit([{ op: 'setComponentValues', args: { id: stemOf(s.font, m).id, values: { height: 70 } }, glyph: 'h' }]);
  s.tools.commit(proposal);
  assert.equal(stemOf(s.font, m).values.height, 70);
});

test('a step of a waiting edit means the part that had the name then, also where the edit hands the name on (#1014)', async () => {
  const stem = '_part.stem', part = '_part.extra', more = '_part.more', step = (/** @type {string} */ op, /** @type {any} */ args) => ({ op, args });
  const name = (/** @type {string} */ glyph, /** @type {string} */ to) => step('renameGlyph', { glyph, to }), tall = (/** @type {string} */ glyph) => step('setGlyphAxis', { glyph, name: 'height', rename: 'Tall' });
  for (const shown of [false, true]) for (const kind of ['put back', 'made', 'beside']) {
    const s = await session(), m = s.font.masters[0].id, { id } = stemOf(s.font, m);
    const make = [step('createGlyph', { glyph: part }), step('addGlyphAxis', { glyph: part, name: 'height', min: 0, max: 100 })];
    let first = make;
    if (kind === 'put back') {
      s.tools.edit(make);
      first = [step('restoreGlyphs', { glyphs: { [part]: s.font.glyphs[part] } })];
      s.tools.edit([step('deleteGlyph', { glyph: part })]);
    }
    // The stem takes the name of the part, or a record of the stem its name: the axis that is renamed is never the stem's.
    const steps = kind === 'beside' ? [name(stem, more), step('restoreGlyphs', { glyphs: { [stem]: s.font.glyphs[stem] } }), tall(stem)] : [...first, name(part, more), name(stem, part), tall(more)];
    const { proposal } = s.tools.edit([...steps, ...(shown ? [{ op: 'setWidth', args: { width: 700 }, glyph: 'h' }] : [])], { propose: true });
    s.tools.edit([{ op: 'setComponentValues', args: { id, values: { height: 70 } }, glyph: 'h' }]);
    s.tools.commit(proposal);
    const { base, values } = s.font.glyphs.h.layers[m].components.find((/** @type {any} */ c) => c.id === id);
    assert.deepEqual([base, values.height, values.Tall], [kind === 'beside' ? more : part, 70, undefined], `${kind} ${shown}`);
  }
});

test('in a glyph the edit shows, a value on an axis it deletes is not taken unsaid, and one on the axis that gets its name follows (#1014)', async () => {
  const stem = '_part.stem', axis = (/** @type {string} */ op, /** @type {any} */ args) => ({ op, args: { glyph: stem, ...args } });
  /** The edit deletes Tilt and gives Depth its name, with h shown; the designer's values come before and after. @param {any} first @param {any} since */
  const held = async (first, since) => {
    const s = await session(), m = s.font.masters[0].id, { id } = stemOf(s.font, m), set = (/** @type {any} */ values) => ({ op: 'setComponentValues', args: { id, values }, glyph: 'h' });
    s.tools.edit([...['Tilt', 'Depth'].map((name) => axis('addGlyphAxis', { name, min: 0, max: 100 })), set({ height: null, ...first })]);
    const { proposal } = s.tools.edit([{ op: 'setWidth', args: { width: 700 }, glyph: 'h' }, axis('deleteGlyphAxis', { name: 'Tilt' }), axis('setGlyphAxis', { name: 'Depth', rename: 'Tilt' })], { propose: true });
    s.tools.edit([set(since)]);
    return { s, proposal, values: () => stemOf(s.font, m).values };
  };
  const lost = await held({ Tilt: 40, Depth: 10 }, { Tilt: 70, Depth: null });
  assert.throws(() => lost.s.tools.commit(lost.proposal), /the components of h changed since it was proposed/);
  assert.equal(lost.values().Tilt, 70);
  const kept = await held({ Tilt: 40 }, { Depth: 20 });
  kept.s.tools.commit(kept.proposal);
  assert.deepEqual(kept.values(), { Tilt: 20 });
});

test('an axis step on a glyph the edit makes under a name it freed is not one on the part that had the name (#1014)', async () => {
  const s = await session(), m = s.font.masters[0].id, stem = '_part.stem', step = (/** @type {string} */ op, /** @type {any} */ args) => ({ op, args });
  const width = { op: 'setWidth', args: { width: 700 }, glyph: 'h' };
  const axis = (/** @type {string} */ name, /** @type {string} */ rename) => step('setGlyphAxis', { glyph: stem, name, rename });
  // A chain of names, and the last of them on the new glyph too.
  const { proposal } = s.tools.edit([width, width, width, axis('height', 'Tall'), axis('Tall', 'Reach'), step('renameGlyph', { glyph: stem, to: '_part.bar' }), step('createGlyph', { glyph: stem }), step('addGlyphAxis', { glyph: stem, name: 'Reach', min: 0, max: 100 }), axis('Reach', 'Wide')], { propose: true });
  s.tools.edit([{ op: 'setComponentValues', args: { id: stemOf(s.font, m).id, values: { height: 70 } }, glyph: 'h' }]);
  s.tools.commit(proposal);
  assert.equal(s.font.glyphs.h.layers[m].components.find((/** @type {any} */ c) => c.base === '_part.bar').values.Reach, 70);
});

test('nor does a waiting value on a renamed axis, or on one that gets the freed name, go over a later one (#1014)', async () => {
  const s = await session(), m = s.font.masters[0].id, { id } = stemOf(s.font, m), part = { glyph: '_part.stem' };
  s.tools.edit([{ op: 'addGlyphAxis', args: { ...part, name: 'Depth', min: 0, max: 100 } }]);
  const set = (/** @type {any} */ values) => ({ op: 'setComponentValues', args: { id, values }, glyph: 'h' });
  s.tools.edit([set({ Depth: 10 })]);
  const { proposal } = s.tools.edit([{ op: 'setGlyphAxis', args: { ...part, name: 'Depth', rename: 'Reach' } }, set({ Reach: 55 })], { propose: true });
  s.tools.edit([set({ Depth: 70 })]);
  assert.throws(() => s.tools.commit(proposal), /the components of h changed since it was proposed/);
});

test('removeSmartLayer and setSmartLayerLocation; a part with no smart layers draws its master shape', async () => {
  const s = await session();
  const m = s.font.masters[0];
  const id = s.font.glyphs['_part.stem'].smartLayers[m.id][0].smartId;
  assert.throws(() => s.tools.edit([{ op: 'setSmartLayerLocation', args: { glyph: '_part.stem', id, location: { height: 500 } } }]), /outside/);
  s.tools.edit([{ op: 'deleteSmartLayer', args: { glyph: '_part.stem', id } }]);
  assert.equal(s.font.glyphs['_part.stem'].smartLayers, undefined);
  const stem = componentPaths({ ...s.font.glyphs.h.layers[m.id], components: [stemOf(s.font, m.id)] }, s.font);
  assert.equal(top(stem), top(s.font.glyphs['_part.stem'].layers[m.id].paths));
});

test('smart edits save and open again', async () => {
  const store = createProjectStore(createMemoryFS());
  const r = await store.importGlyphs({ bytes: await readFile(FIX), fileName: 'GlyphsUnitTestSans3.glyphs' });
  const s = createSession({ font: r.font, glyph: 'A' });
  s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: 'A', name: 'Tall', min: 0, max: 100 } }, { op: 'addSmartLayer', args: { glyph: 'A', location: { Tall: 0 } } }]);
  await store.save({ projectId: r.projectId, font: s.font });
  const back = await store.load({ projectId: r.projectId });
  assert.deepEqual(back.font.glyphs.A.axes, [{ name: 'Tall', min: 0, max: 100 }]);
  assert.deepEqual(back.font.glyphs.A.smartLayers[masterById(back.font, 'Light').id].map((l) => [l.smartId, l.location]), [['s1', { Tall: 0 }]]);
});

test('an accept that would part an axis from the values set on it is refused, on either side, and the proposal stays open (#1162)', async () => {
  const part = '_part.stem', step = (/** @type {string} */ op, /** @type {any} */ args) => ({ op, args: { glyph: part, ...args } });
  const rename = step('setGlyphAxis', { name: 'height', rename: 'Tall' });
  /** Depth is set in h and in no other glyph. */
  const deep = async () => { const s = await session(), m = s.font.masters[0].id; s.tools.edit([step('addGlyphAxis', { name: 'Depth', min: 0, max: 100 }), { op: 'setComponentValues', args: { id: stemOf(s.font, m).id, values: { Depth: 40 } }, glyph: 'h' }]); return s; };
  /** height is set in an intermediate layer of h alone, or in a smart layer of it alone. */
  const only = (/** @type {'i1' | 's7'} */ keep) => async () => {
    const { t, m } = await everywhere(), font = structuredClone(t.font), { h } = font.glyphs;
    const layers = { i1: h.intermediates.i1, s7: h.smartLayers[m][0] };
    for (const [id, l] of [...Object.entries(h.layers), ...Object.entries(layers)]) if (id !== keep) for (const c of l.components) if (c.base === part) delete c.values;
    for (const g of Object.values(font.glyphs)) if (g.name !== 'h') for (const l of Object.values(g.layers)) for (const c of l.components ?? []) if (c.base === part) delete c.values;
    t.state.font = font;
    return t;
  };
  for (const [what, make, steps, axis] of /** @type {[string, () => Promise<any>, any[], string][]} */ ([
    ['renamed', session, [rename], 'height'], ['deleted', deep, [step('deleteGlyphAxis', { name: 'Depth' })], 'Depth'],
    ['set in an intermediate layer', only('i1'), [rename], 'height'], ['set in a smart layer', only('s7'), [rename], 'height'],
  ])) {
    const s = await make(), { proposal, glyphs } = s.tools.edit([...steps, { op: 'setWidth', args: { width: 700 }, glyph: 'A' }], { propose: true }), before = s.font;
    const hosts = glyphs.filter((/** @type {string} */ n) => !n.startsWith('_part.') && n !== 'A'), stems = glyphs.filter((/** @type {string} */ n) => n.startsWith('_part.'));
    assert.ok(hosts.includes('h') && stems.length === 1, what);
    // Some glyphs shown place the part and set no value on the axis: they are not asked for.
    const setters = hosts.filter((/** @type {string} */ n) => [...everyLayer(before.glyphs[n])].some(([, l]) => (l.components ?? []).some((/** @type {any} */ c) => c.base === part && Object.hasOwn(c.values ?? {}, axis))));
    const refused = (/** @type {any} */ pick, /** @type {string[]} */ needs) => assert.throws(() => s.tools.commit(proposal, pick), (/** @type {any} */ err) => {
      assert.match(err.message, new RegExp(`was not accepted, because the axis (${axis}|Tall) of .*and the values set on it in .*h.* change together, .*Include .*, or revise your selection\\. Nothing changed; .* is still open\\.$`), what);
      assert.equal(err.code, 'component-broken');
      assert.deepEqual([...err.required].sort(), [...needs].sort(), what);
      return true;
    });
    refused({ glyphs: hosts }, stems); refused({ exceptGlyphs: hosts }, setters); refused({ glyphs: stems }, setters);
    assert.ok(s.font === before && s.state.proposals.has(proposal), 'nothing changed');
    // What has no part in the axis lands by itself, and so do the two together.
    assert.deepEqual(s.tools.commit(proposal, { glyphs: ['A'], trial: true }).accepted, ['A']);
    s.tools.commit(proposal, { exceptGlyphs: ['A'] });
    assert.deepEqual(smartProblems(s.font), smartProblems(before), what);
  }
});

test('an accept is refused where an axis name goes to another axis, or a value is left past a smaller range (#1162)', async () => {
  const part = '_part.stem', step = (/** @type {string} */ op, /** @type {any} */ args) => ({ op, args: { glyph: part, ...args } });
  const axis = (/** @type {string} */ name, /** @type {any} */ more) => step('setGlyphAxis', { name, ...more }), add = (/** @type {string} */ name, min = 0, max = 100) => step('addGlyphAxis', { name, min, max });
  const away = step('deleteGlyphAxis', { name: 'Depth' }), swap = [axis('height', { rename: 'x' }), axis('Depth', { rename: 'height' }), axis('x', { rename: 'Depth' })];
  const h = (/** @type {Record<string, number>} */ values, /** @type {any} */ s) => ({ op: 'setComponentValues', args: { id: stemOf(s.font, s.font.masters[0].id).id, values }, glyph: 'h' });
  /** The part with an axis Depth, 0 to 100, on which h sets 20. */
  const deep = async (/** @type {(s: any) => any[]} */ more = () => []) => { const s = await session(); s.tools.edit([add('Depth'), h({ Depth: 20 }, s)]); const own = more(s); if (own.length) s.tools.edit(own, { allMasters: true }); return s; };
  const drawnAt = (/** @type {any} */ s) => s.font.masters.map((/** @type {any} */ m) => JSON.stringify(drawn(s.font, 'h', m.id)));
  const refusal = /because the axis (height|Depth|Tall|Wide) of _part\.stem and the values set on it in .*h.* change together/;
  for (const [what, steps, parts, hosts, more] of /** @type {[string, any[] | ((s: any) => any[]), boolean, boolean, ((s: any) => any[])?][]} which side alone is refused, and what the font has besides */ ([
    // What the names and ranges alone cannot tell: h is set on the later of the two, on a new axis in the same place, or on neither.
    ['two axes change names with each other, and h is set on the later one', swap, true, true, (s) => [h({ height: null }, s)]],
    ['an axis goes and the one before it takes its name', [away, axis('height', { rename: 'Depth' })], true, true, (s) => [h({ height: null }, s)]],
    ['an axis made again, the same in every way', [away, add('Depth')], true, true],
    ['a value cleared and the other axis deleted', (s) => [h({ Depth: null }, s), step('deleteGlyphAxis', { name: 'Wide' })], false, false, () => [add('Wide')]],
    ['a value cleared and its range made wider', (s) => [axis('Depth', { max: 200 }), h({ Depth: null }, s)], false, false],
    ['a value cleared on an axis that is renamed', (s) => [h({ Depth: null }, s), axis('Depth', { rename: 'Wide' })], true, false],
    ['a new axis under the old name', [axis('height', { rename: 'Tall' }), add('height')], true, true],
    ['two axes change names with each other', swap, true, true],
    ['another axis under the name of one that goes', [away, add('Depth', 200, 300)], true, true],
    ['the same, with an axis after it', [away, add('Wide'), add('Depth')], true, true],
    ['the same, that differs at one end only', [away, add('Depth', -100, 100)], true, true],
    ['an axis that goes, where h places the part once more without a value', [away], true, true, () => [{ op: 'addComponent', args: { base: part, x: 300 }, glyph: 'h' }]],
    ['a smaller range, past which a value is left', [axis('Depth', { min: 50 })], true, false],
    ['a smaller range that holds every value', [axis('Depth', { min: 10 })], false, false],
    ['a smaller range, with the value set back past its end', (s) => [axis('Depth', { min: 50 }), h({ Depth: 20 }, s)], false, false],
    ['a smaller range, with a value past the old one already', [axis('Depth', { min: 10 })], false, false, (s) => [h({ Depth: -5 }, s)]],
    ['a value set on one axis as the one before it goes', (s) => [away, h({ Wide: 60 }, s)], false, false, (s) => [h({ Depth: null }, s), add('Wide')]],
    ['a value set past the end on purpose', (s) => [axis('Depth', { max: 200 }), h({ Depth: 150 }, s)], false, false],
    ['a value set on one axis as another is made', (s) => [add('Wide'), h({ Depth: 60 }, s)], false, false],
    ['a value set on one axis as the one after it goes', (s) => [add('Wide'), step('deleteGlyphAxis', { name: 'Wide' }), h({ Depth: 60 }, s)], false, false],
  ])) for (const [side, no] of /** @type {[string, boolean][]} */ ([['part', parts], ['hosts', hosts]])) {
    const s = await deep(more), { proposal, glyphs } = s.tools.edit([...(typeof steps === 'function' ? steps(s) : steps), { op: 'setWidth', args: { width: 700 }, glyph: 'A' }], { propose: true });
    const pick = glyphs.filter((/** @type {string} */ n) => n !== 'A' && (n === part) === (side === 'part'));
    const before = s.font;
    if (!pick.length) continue; // the edit changes no part, or no host
    if (no) assert.throws(() => s.tools.commit(proposal, { glyphs: pick }), refusal, `${what}: ${side}`); else s.tools.commit(proposal, { glyphs: pick });
    if (no) assert.ok(s.font === before && s.state.proposals.has(proposal), what); else assert.deepEqual(smartProblems(s.font), smartProblems(before), `${what}: ${side}`);
  }
  // Together the two keep the shape of h.
  for (const steps of [swap, [axis('height', { rename: 'Tall' }), add('height')]]) {
    const s = await deep(), shape = drawnAt(s), { proposal } = s.tools.edit(steps, { propose: true });
    s.tools.commit(proposal);
    assert.deepEqual(drawnAt(s), shape);
  }
});

test('a placement or a glyph that goes with the axis takes its values along: the glyph lands alone (#1162)', async () => {
  const part = '_part.stem', rename = { op: 'setGlyphAxis', args: { glyph: part, name: 'height', rename: 'Tall' } };
  for (const what of ['placement', 'glyph']) {
    const s = await session(), of = s.font.masters.map((/** @type {any} */ m) => stemOf(s.font, m.id).id);
    assert.equal(new Set(of).size, 1);
    const go = what === 'glyph' ? { op: 'deleteGlyph', args: { glyph: 'h' } } : { op: 'deleteComponent', args: { id: of[0] }, glyph: 'h' };
    const { proposal } = s.tools.edit([go, rename], { propose: true, allMasters: true }), before = s.font;
    // The axis alone would leave h's value on no axis.
    assert.throws(() => s.tools.commit(proposal, { glyphs: [part] }), /change together/, what);
    s.tools.commit(proposal, { glyphs: ['h'] });
    assert.equal(!!s.font.glyphs.h, what === 'placement');
    assert.deepEqual(smartProblems(s.font), smartProblems(before), what);
  }
});

test('two parts change names with each other and one has its axes swapped: the parts do not land without the glyph that places them (#1162)', async () => {
  const s = await session(), m = s.font.masters[0].id, step = (/** @type {string} */ op, /** @type {any} */ args, /** @type {string} */ glyph) => ({ op, args, ...(glyph ? { glyph } : {}) });
  const axis = (/** @type {string} */ name, /** @type {string} */ rename) => step('setGlyphAxis', { glyph: 'two', name, rename }, ''), name = (/** @type {string} */ glyph, /** @type {string} */ to) => step('renameGlyph', { glyph, to }, '');
  const placed = () => s.font.glyphs.host.layers[m].components ?? [];
  s.tools.edit([...['one', 'two', 'host'].map((glyph) => step('createGlyph', { glyph }, '')), ...['one', 'two'].flatMap((glyph) => ['A', 'B'].map((n) => step('addGlyphAxis', { glyph, name: n, min: 0, max: 100 }, ''))), step('addComponent', { base: 'two', x: 0 }, 'host')], { allMasters: true });
  s.tools.edit(placed().map((c) => step('setComponentValues', { id: c.id, values: { B: 40 } }, 'host')), { allMasters: true });
  const before = s.font, part = before.glyphs.two.id;
  // The axes swapped are those of the glyph that was called one, which host would then place.
  const { proposal } = s.tools.edit([name('one', 'x'), name('two', 'one'), name('x', 'two'), axis('A', 'x'), axis('B', 'A'), axis('x', 'B')], { propose: true });
  assert.throws(() => s.tools.commit(proposal, { exceptGlyphs: ['host'] }), /the axis [AB] of .* and the values set on it in host.* change together/);
  assert.ok(s.font === before && s.state.proposals.has(proposal));
  s.tools.commit(proposal);
  assert.deepEqual(placed().map((c) => [s.font.glyphs[c.base].id, c.values]), [[part, { B: 40 }]]);
});

test('a range that changes as h or its placement goes parts nothing; nor do a restored part\'s axes in another order (#1162)', async () => {
  const part = '_part.stem', axis = (/** @type {string} */ name, /** @type {any} */ more) => ({ op: 'setGlyphAxis', args: { glyph: part, name, ...more } });
  const deep = async () => {
    const s = await session(), id = stemOf(s.font, s.font.masters[0].id).id;
    s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: part, name: 'Depth', min: 0, max: 100 } }, { op: 'setComponentValues', args: { id, values: { Depth: 40 } }, glyph: 'h' }], { allMasters: true });
    return { s, id };
  };
  const whole = { op: 'deleteGlyph', args: { glyph: 'h' } }, one = (/** @type {string} */ id) => ({ op: 'deleteComponent', args: { id }, glyph: 'h' });
  for (const [change, go] of /** @type {[any, (id: string) => any][]} */ ([[axis('Depth', { max: 200 }), () => whole], [axis('Depth', { max: 200 }), one], [axis('Depth', { min: 10 }), () => whole], [axis('height', { max: 200 }), () => whole]])) {
    const { s, id } = await deep(), { proposal } = s.tools.edit([change, go(id)], { propose: true, allMasters: true });
    assert.deepEqual(s.tools.commit(proposal, { glyphs: [part] }).accepted, [part], JSON.stringify(change));
  }
  const { s, id } = await deep(), was = structuredClone(s.font.glyphs[part]);
  was.axes.reverse();
  const { proposal } = s.tools.edit([{ op: 'restoreGlyphs', args: { glyphs: { [part]: was } } }, { op: 'setComponentValues', args: { id, values: { height: 60 } }, glyph: 'h' }], { propose: true, allMasters: true });
  for (const glyphs of [[part], ['h']]) assert.deepEqual(s.tools.commit(proposal, { glyphs, trial: true }).accepted, glyphs);
});

test('a restore of a part in which two axes had each other\'s names does not land without the glyph that places it (#1177)', async () => {
  const part = '_part.stem', axis = (/** @type {string} */ name, /** @type {any} */ more) => ({ op: 'setGlyphAxis', args: { glyph: part, name, ...more } });
  const swap = [axis('height', { rename: 'x' }), axis('Depth', { rename: 'height' }), axis('x', { rename: 'Depth' })];
  const drawnAt = (/** @type {any} */ s) => s.font.masters.map((/** @type {any} */ m) => JSON.stringify(drawn(s.font, 'h', m.id)));
  const add = (/** @type {string} */ name) => ({ op: 'addGlyphAxis', args: { glyph: part, name, min: 0, max: 100 } }), gone = (/** @type {string} */ name) => ({ op: 'deleteGlyphAxis', args: { glyph: part, name } });
  const place = (/** @type {number} */ height) => ({ op: 'setSmartLayerLocation', args: { glyph: part, id: 's1', location: { height } } });
  const cut = { op: 'deleteSmartLayer', args: { glyph: part, id: 's1' } };
  const h = (/** @type {Record<string, number | null>} */ values) => (/** @type {string} */ id) => ({ op: 'setComponentValues', args: { id, values }, glyph: 'h' });
  /** The proposal of a restore over what came `since`, of a part with these axes after height and these `layers` more, on which h sets these values. */
  const restored = async (/** @type {string[]} */ axes, /** @type {Record<string, number>} */ values, /** @type {any[]} */ since, /** @type {any[]} */ layers = []) => {
    const t = setup({ font: structuredClone((await session()).font) }), s = t.session, id = stemOf(s.font, s.font.masters[0].id).id;
    s.tools.edit([...axes.map(add), ...layers, h({ height: null, ...values })(id)], { allMasters: true });
    const shape = drawnAt(s);
    await t.run('checkpoint Good');
    s.tools.edit(since.map((step) => (typeof step === 'function' ? step(id) : step)), { allMasters: true });
    const { proposal, changed } = await t.files.restore({ checkpoint: 'Good', caller: 'mcp' });
    return { s, shape, proposal, part: [part], hosts: changed.filter((/** @type {string} */ n) => n !== part) };
  };
  const chain = [axis('height', { rename: 'Tall' }), axis('Depth', { rename: 'height' })], turn = [axis('height', { rename: 'x' }), axis('Depth', { rename: 'height' }), axis('Wide', { rename: 'Depth' }), axis('x', { rename: 'Wide' })];
  const wide = { op: 'addSmartLayer', args: { glyph: part, location: { Wide: 0 } } }, trade = [axis('Depth', { rename: 'x' }), axis('Wide', { rename: 'Depth' }), axis('x', { rename: 'Wide' })];
  for (const [what, axes, values, since, layers] of /** @type {[string, string[], Record<string, number>, any[], any[]?][]} */ ([
    ['swapped, both set', ['Depth'], { height: 60, Depth: 20 }, swap], ['swapped, the first set', ['Depth'], { height: 60 }, swap], ['swapped, the second set', ['Depth'], { Depth: 20 }, swap],
    ['three in a round', ['Depth', 'Wide'], { height: 60, Depth: 20, Wide: 10 }, turn],
    ['the next one takes the name', ['Depth'], { Depth: 20 }, chain],
    ['the same, and a new axis under the name that is free', ['Depth'], { Depth: 20 }, [...chain, add('Depth')]],
    ['swapped, and a new axis', ['Depth'], { Depth: 20 }, [...swap, add('Wide')]],
    ['one deleted, and the one before takes its name', ['Depth'], { height: 60 }, [gone('Depth'), axis('height', { rename: 'Depth' })]],
    ['one deleted, and the one after takes its name', ['Depth'], { Depth: 20 }, [place(0), gone('height'), axis('Depth', { rename: 'height' })]],
    ['the same, with the layer that told them apart deleted', ['Depth'], { Depth: 20 }, [cut, gone('height'), axis('Depth', { rename: 'height' })]],
    ['swapped, with the layer that told them apart deleted', ['Depth'], { Depth: 20 }, [cut, ...swap]],
    ['two alike but for a layer, which is deleted, and swapped', ['Depth', 'Wide'], { Depth: 20 }, [{ op: 'deleteSmartLayer', args: { glyph: part, id: 's2' } }, ...trade], [wide]],
    ['one before it deleted, and a layer made on it, which may tell them apart', ['Mid', 'Depth'], { Depth: 20 }, [gone('Mid'), { op: 'addSmartLayer', args: { glyph: part, location: { Depth: 50 } } }, h({ Depth: 40 })]],
  ])) {
    const { s, shape, proposal, ...sides } = await restored(axes, values, since, layers), before = s.font;
    assert.ok(sides.hosts.includes('h'), what);
    for (const [side, glyphs] of [['hosts', sides.hosts], ['part', sides.part]]) {
      assert.throws(() => s.tools.commit(proposal, { glyphs }), /because the axis (height|Depth|Wide) of _part\.stem and the values set on it in .*h.* change together/, `${what}: ${side}`);
      assert.ok(s.font === before && s.state.proposals.has(proposal), 'nothing changed');
    }
    s.tools.commit(proposal, { glyphs: [...sides.hosts, part] });
    assert.deepEqual(drawnAt(s), shape, what);
  }
  // An axis that is the one it was: each side lands alone, though the value on it changed too.
  for (const [what, axes, values, since] of /** @type {[string, string[], Record<string, number>, any[]][]} */ ([
    ['its range changed', ['Depth'], { height: 60 }, [axis('height', { max: 200 }), h({ height: 80 })]],
    ['a layer has another place on it', ['Depth'], { height: 60 }, [place(90), h({ height: 80 })]],
    ['one before it deleted', ['Mid', 'Depth'], { Depth: 20 }, [gone('Mid'), h({ Depth: 40 })]],
    ['one before it deleted, and a layer that sits on neither', ['Mid', 'Depth'], { Depth: 20 }, [gone('Mid'), cut, h({ Depth: 40 })]],
    ['one before it deleted and another made', ['Mid', 'Depth'], { Depth: 20 }, [gone('Mid'), add('Other'), h({ Depth: 40 })]],
  ])) {
    const { s, proposal, part: of, hosts } = await restored(axes, values, since);
    for (const glyphs of [hosts, of]) assert.deepEqual(s.tools.commit(proposal, { glyphs, trial: true }).accepted, glyphs, what);
  }
});

test('and so is one that would land a value without the axis it is for; a value that had no axis before stops nothing (#1162)', async () => {
  const s = await session(), m = s.font.masters[0].id, part = '_part.stem';
  const { proposal } = s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: part, name: 'Depth', min: 0, max: 100 } }, { op: 'setComponentValues', args: { id: stemOf(s.font, m).id, values: { Depth: 40 } }, glyph: 'h' }], { propose: true });
  assert.throws(() => s.tools.commit(proposal, { glyphs: ['h'] }), /the axis Depth of _part\.stem and the values set on it in h change together/);
  s.tools.commit(proposal, { glyphs: [part] }); // the axis alone parts nothing
  assert.equal(stemOf(s.font, m).values.Depth, undefined);

  const t = await session(), font = structuredClone(t.font);
  stemOf(font, m).values.Gone = 5;
  t.state.font = font;
  const { proposal: wide } = t.tools.edit([{ op: 'setWidth', args: { width: 700 }, glyph: 'h' }, { op: 'setWidth', args: { width: 700 }, glyph: 'A' }], { propose: true });
  assert.deepEqual(t.tools.commit(wide, { glyphs: ['h'] }).accepted, ['h']);
  // Nor where the edit takes that placement away and h is left out, nor where it does so and only h is picked: the axis is not changed.
  const cut = { op: 'deleteComponent', args: { id: stemOf(t.font, m).id }, glyph: 'h' }, { proposal: gone } = t.tools.edit([cut, { op: 'setWidth', args: { width: 710 }, glyph: 'A' }], { propose: true, allMasters: true });
  assert.deepEqual(t.tools.commit(gone, { glyphs: ['A'], trial: true }).accepted, ['A']);
  assert.deepEqual(t.tools.commit(gone, { glyphs: ['h'], trial: true }).accepted, ['h']);
  // Nor one that the whole edit makes too, as a restore of a glyph that had it.
  const u = await session(), had = structuredClone(u.font.glyphs.h);
  had.layers[m].components.find((/** @type {any} */ c) => c.base === part).values.Gone = 5;
  const { proposal: back } = u.tools.edit([{ op: 'restoreGlyphs', args: { glyphs: { h: had } } }, { op: 'setWidth', args: { width: 710 }, glyph: 'A' }], { propose: true });
  assert.deepEqual(u.tools.commit(back, { glyphs: ['h'] }).accepted, ['h']);
});

test('a stale rename of an axis offers no accept that would part it from its values, and a placement made since is asked for with the whole (#1162)', async () => {
  const part = '_part.stem', rename = { op: 'setGlyphAxis', args: { glyph: part, name: 'height', rename: 'Tall' } }, wide = (/** @type {number} */ width) => ({ op: 'setWidth', args: { width }, glyph: 'h' });
  const s = await session(), { proposal } = s.tools.edit([rename, wide(700)], { propose: true });
  s.tools.edit([wide(650)]);
  assert.throws(() => s.tools.commit(proposal), (/** @type {any} */ err) => { assert.match(err.message, /the width of h changed since .*\. Undo the later change first/); assert.doesNotMatch(err.message, /Accept it without/); return true; });

  const t = await session(), { proposal: waits, glyphs } = t.tools.edit([rename], { propose: true });
  t.tools.edit([{ op: 'addComponent', args: { base: part } }], { glyph: 'A' });
  const { id } = t.font.glyphs.A.layers[t.font.masters[0].id].components.find((/** @type {any} */ c) => c.base === part);
  t.tools.edit([{ op: 'setComponentValues', args: { id, values: { height: 70 } } }], { glyph: 'A' });
  assert.ok(!glyphs.includes('A'));
  assert.throws(() => t.tools.commit(waits, { glyphs }), /in A change together, .*Accept the whole proposal, or revise your selection/);
  t.tools.commit(waits);
  assert.deepEqual(smartProblems(t.font), []);
});

const PART = '_part.stem';
/** The steps that lead to a part with smart layers and no axis (#1222): the layer goes where the master sits, and then the last axis can go. */
const LOSE = [{ op: 'setSmartLayerLocation', args: { glyph: PART, id: 's1', location: { height: 0 } } }, { op: 'deleteGlyphAxis', args: { glyph: PART, name: 'height' } }];
/** Run them on a session, each as an act, and give what each warns of. @param {any} s @returns {string[]} */
const lose = (s) => LOSE.map((step) => (s.tools.edit([step], { why: step.op }).warnings ?? []).join(' '));

test('a smart layer put where the master layer sits is told, at once and on opening, and a script or proposal with that move gives the font it gave', async () => {
  const s = await session(), at = (/** @type {any} */ t) => t.font.masters.map((/** @type {any} */ m) => t.font.glyphs[PART].smartLayers[m.id][0].location);
  const move = (/** @type {number} */ height, /** @type {any} */ opts = {}) => s.tools.edit([{ op: 'setSmartLayerLocation', args: { glyph: PART, id: 's1', location: { height } } }], { why: 'move', ...opts });
  assert.doesNotMatch((move(50).warnings ?? []).join(' '), /smartPart/, 'a place of its own is taken');
  assert.deepEqual([at(s), smartProblems(s.font)], [s.font.masters.map(() => ({ height: 50 })), []]);
  assert.match(move(0).warnings.join(' '), /smartPart: _part\.stem cannot use its smart layers: smart layer s1 sits where the master layer does \(Light, Regular, Bold\)\. .*setSmartLayerLocation.*deleteSmartLayer/);
  assert.deepEqual(at(s), s.font.masters.map(() => ({ height: 0 })));
  const [p, ...more] = smartProblems(s.font);
  assert.deepEqual([p.problem, more], ['smart layer s1 sits where the master layer does (Light, Regular, Bold)', []]);
  assert.match(p.fix, /a place of its own \(setSmartLayerLocation\), or remove it \(deleteSmartLayer\)/);
  const small = await session(), axis = small.font.glyphs[PART].axes[0], placed = small.font.glyphs[PART].smartLayers[small.font.masters[0].id][0].location.height;
  const less = small.tools.edit([{ op: 'setGlyphAxis', args: { glyph: PART, name: 'height', min: placed, max: placed + 50 } }], { why: 'a smaller range' });
  assert.notEqual(axis.min, placed);
  assert.match(less.warnings.join(' '), /smartPart.*smart layer s1 sits where the master layer does/);
  // A file can hold two smart layers at one place, which no operation makes.
  const twice = structuredClone((await session()).font), first = twice.masters[0].id, layers = twice.glyphs[PART].smartLayers[first];
  layers.push({ ...structuredClone(layers[0]), smartId: 's2' });
  assert.deepEqual(smartProblems(twice).map((x) => x.problem), ['smart layers s1 and s2 sit at one place (Light)']);
  // The move waits as a proposal, another edit lands, and the accept runs it again: it lands as it always did.
  const t = await session(), { proposal } = t.tools.edit([LOSE[0]], { propose: true });
  t.tools.edit([{ op: 'setFamilyName', args: { familyName: 'Another' } }]);
  assert.deepEqual(t.tools.commit(proposal).accepted, [PART]);
  assert.deepEqual(at(t), at(s));
  const line = `edit ${JSON.stringify([LOSE[0]])} --why "s1 to the master"`, u = await session();
  const { failures } = await replayScript(['# stemma-script 3', line].join('\n'), { registry, run: (/** @type {string} */ l, /** @type {any} */ opts) => runCommand(u, l, opts) });
  assert.deepEqual([failures, at(u)], [[], at(s)]);
});

test('a part with two faults has a problem and a fix for each, and check says what an open says, in the font and in a proposal', async () => {
  const s = await session(), font = structuredClone(s.font), [light, regular, bold] = font.masters.map((m) => m.id), layers = font.glyphs[PART].smartLayers;
  const said = (/** @type {any[]} */ list) => list.filter((w) => w.code === 'smartPart');
  assert.deepEqual([said((await s.tools.check(PART)).warnings), said((await s.tools.check('all')).warnings)], [[], []], 'a healthy part has none');
  layers[light][0].location = { height: font.glyphs[PART].axes[0].max };
  layers[regular][0].paths[0].points.pop();
  layers[bold][0].paths[0].points.pop();
  font.glyphs[PART].layers[light].location = { height: font.glyphs[PART].axes[0].max };
  const found = smartProblems(font);
  assert.deepEqual(found.map((p) => [p.problem, p.places.map((x) => x.master)]), [
    ['smart layer s1 sits where the master layer does (Light)', [light]],
    ['the smart layers of _part.stem are not compatible with its master layer (Regular, Bold)', [regular, bold]],
  ]);
  assert.match(found[0].fix, /a place of its own/);
  assert.match(found[1].fix, /the same paths and nodes/);
  const open = createSession({ font, glyph: PART }), lines = found.map((p) => `${p.problem}. ${p.fix}`);
  for (const list of [open.tools.check(), (await open.tools.check(PART)).warnings, (await open.tools.check('all')).warnings]) {
    assert.deepEqual(said(list).map((w) => [w.glyph, w.message]), lines.map((l) => [PART, l]));
  }
  // A proposal is read as it would leave the part, and the font as it is.
  const t = await session();
  t.tools.edit([LOSE[0]], { why: 'to the master' });
  const { proposal } = t.tools.edit([LOSE[1]], { propose: true });
  assert.match(said(t.tools.check(proposal)).map((w) => w.message).join(), /^has smart layers and no axis, so nothing says what they are for \(Light, Regular, Bold\)\. .*addGlyphAxis/);
  assert.match(said((await t.tools.check(PART)).warnings).map((w) => w.message).join(), /^smart layer s1 sits where the master layer does/);
  const u = await session(), moved = u.tools.edit([LOSE[0]], { propose: true });
  assert.match(said(u.tools.check(moved.proposal)).map((w) => w.message).join(), /^smart layer s1 sits where the master layer does/, 'the other parts of the font it needs are the proposal\'s own');
  assert.deepEqual(said((await u.tools.check(PART)).warnings), []);
});

test('an edit that deletes the last axis of a part says that the values are gone, whatever it does to the part after', async () => {
  const values = (/** @type {any} */ s) => Object.values(s.font.glyphs).flatMap((/** @type {any} */ g) => Object.values(g.layers).flatMap((/** @type {any} */ l) => (l.components ?? []).filter((/** @type {any} */ c) => c.base === PART).map((/** @type {any} */ c) => c.values?.height ?? null))).filter((v) => v !== null);
  const lost = (/** @type {any} */ r) => (r.warnings ?? []).filter((/** @type {string} */ w) => w.startsWith('noAxisLeft'));
  const remove = { op: 'deleteSmartLayer', args: { glyph: PART, id: 's1' } }, again = { op: 'addGlyphAxis', args: { glyph: PART, name: 'height', min: 0, max: 100 } };
  for (const [last, smart] of /** @type {[any, number][]} */ ([[remove, 0], [again, 1]])) {
    const s = await session();
    assert.ok(values(s).length, 'the placements set the axis');
    const r = s.tools.edit([...LOSE, last], { why: 'the axis goes' });
    assert.deepEqual(values(s), []);
    assert.equal(lost(r).length, 1, last.op);
    assert.equal(r.warnings.filter((/** @type {string} */ w) => w.startsWith('smartPart')).length, smart, last.op);
    s.tools.history('undo');
    assert.ok(values(s).length, 'an undo brings them back');
    // A proposal says it, so the accept that runs its steps again does not; one that did not say it does.
    for (const told of [true, false]) {
      const t = await session(), { proposal } = t.tools.edit([...LOSE, last], { propose: true });
      if (!told) t.state.proposals.get(proposal).warned = [];
      t.tools.edit([{ op: 'setFamilyName', args: { familyName: 'Another' } }]);
      assert.equal(lost(t.tools.commit(proposal)).length, told ? 0 : 1);
    }
  }
  // An axis that leaves another, and one of a part with no smart layer, are what the person asked for.
  const s = await session();
  s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: PART, name: 'width', min: 0, max: 100 } }]);
  assert.deepEqual(lost(s.tools.edit([{ op: 'deleteGlyphAxis', args: { glyph: PART, name: 'width' } }])), []);
  assert.deepEqual(lost(s.tools.edit([remove, LOSE[1]])), []);
});

test('an edit warns of the part it ends with, not of its steps, and an accept that runs them again says it only where the proposal did not', async () => {
  const to = (/** @type {number} */ height) => ({ op: 'setSmartLayerLocation', args: { glyph: PART, id: 's1', location: { height } } }), other = { op: 'setFamilyName', args: { familyName: 'Another' } };
  const s = await session(), said = (/** @type {any} */ r) => (r.warnings ?? []).filter((/** @type {string} */ w) => w.startsWith('smartPart'));
  assert.deepEqual(said(s.tools.edit([to(0), to(50)], { why: 'there and on' })), [], 'the last step mends it');
  assert.deepEqual(said(s.tools.edit([to(0), { op: 'deleteSmartLayer', args: { glyph: PART, id: 's1' } }], { why: 'there and gone' })), []);
  // With no axis there is no place to give, so the way out begins with an axis. An undo is no way out of what an earlier edit did.
  const t = await session();
  lose(t);
  const [none, ...more] = said(t.tools.edit([{ op: 'setSmartLayerLocation', args: { glyph: PART, id: 's1', location: {} } }], { why: 'nowhere' }));
  assert.match(none, /_part\.stem has smart layers and no axis.*Add the axis again \(addGlyphAxis\) and put each layer/);
  assert.doesNotMatch(none, /only an undo/);
  assert.deepEqual(more, []);
  // Every layer that sits on the master is named. Only a file can hold two there.
  const twice = structuredClone((await session()).font), first = twice.masters[0].id, layers = twice.glyphs[PART].smartLayers[first];
  layers.push({ ...structuredClone(layers[0]), smartId: 's2' });
  twice.glyphs[PART].layers[first].location = { ...layers[0].location };
  assert.match(smartProblems(twice)[0].problem, /^smart layers s1, s2 sit where the master layer does \(Light\)$/);
  // The proposal said it: the accept, which runs again, does not say it twice.
  const v = await session(), shown = v.tools.edit([to(0)], { propose: true });
  assert.equal(said(shown).length, 1);
  v.tools.edit([other]);
  assert.deepEqual(said(v.tools.commit(shown.proposal)), []);
  // One that waited since before the warning had these words did not show it, so its accept says it.
  const w = await session(), waits = w.tools.edit([to(0)], { propose: true });
  w.state.proposals.get(waits.proposal).warned = [];
  w.tools.edit([other]);
  assert.match(said(w.tools.commit(waits.proposal)).join(), /^smartPart: _part\.stem cannot use its smart layers/);
});

test('an axis given back says that the smart layers have no place on it, and an open lists a part with smart layers and no axis', async () => {
  const s = await session(), said = lose(s);
  assert.match(said[1], /smartPart: _part\.stem has smart layers and no axis.*Add the axis again .*deleteSmartLayer/);
  assert.match(said[1], /noAxisLeft: _part\.stem lost its last axis, height: only an undo brings back the places on it and the values of the placements/);
  const [p, ...more] = smartProblems(s.font);
  assert.deepEqual([p.glyph, more], [PART, []]);
  assert.match(p.problem, /^has smart layers and no axis, so nothing says what they are for \(Light, Regular, Bold\)$/);
  assert.deepEqual(p.places.map((x) => x.master), s.font.masters.map((m) => m.id));
  const fs = createMemoryFS();
  await saveProject(fs, s.font);
  const { report } = await loadProject(fs);
  assert.match(openedMessage({ opened: 'p', from: 'here', notes: [], problems: report.problems }), /_part\.stem has smart layers and no axis/);
  const r = s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: PART, name: 'height', min: 0, max: 100 } }], { why: 'back' });
  assert.match(r.warnings.join(' '), /smartPart.*smart layer s1 sits where the master layer does.*setSmartLayerLocation/);
  const fresh = s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: 'A', name: 'Tall', min: 0, max: 100 } }], { why: 'new' });
  assert.doesNotMatch((fresh.warnings ?? []).join(' '), /smartPart/, 'a glyph with no smart layer has nothing to put in place');
  const second = (await session()).tools.edit([{ op: 'addGlyphAxis', args: { glyph: PART, name: 'Tall', min: 0, max: 100 } }, { op: 'deleteGlyphAxis', args: { glyph: PART, name: 'Tall' } }], { why: 'one more axis' });
  assert.doesNotMatch((second.warnings ?? []).join(' '), /smartPart/, 'a layer with a place on another axis has lost nothing');
});

test('a part whose smart axis is gone but not its smart layers is refused by name in a .glyphs export, and both ways out that it names work', async () => {
  const part = '_part.stem', s = await session();
  const written = (/** @type {any} */ font) => writeGlyphs(font, new Map(), 'sources').doc.glyphs.find((/** @type {any} */ g) => g.glyphname === part).layers;
  const poles = () => written(s.font).filter((/** @type {any} */ l) => l.associatedMasterId).map((/** @type {any} */ l) => l.partSelection);
  const edit = (/** @type {string} */ op, /** @type {any} */ args) => s.tools.edit([{ op, args: { glyph: part, ...args } }], { allMasters: true, why: op });
  const id = s.font.glyphs[part].smartLayers[s.font.masters[0].id][0].smartId, before = poles();
  assert.ok(before.length && before.every(Boolean));
  edit('addGlyphAxis', { name: 'Tall', min: 0, max: 100 });
  assert.deepEqual(poles(), before, 'a layer with a place on one axis of two is written');
  s.tools.history('undo');
  assert.equal(id, 's1');
  lose(s);
  const refused = /^Error: _part\.stem has smart layers but no smart axis, .*addGlyphAxis.*setSmartLayerLocation.*deleteSmartLayer/;
  assert.throws(poles, refused);
  assert.throws(() => written({ ...s.font, glyphs: { ...s.font.glyphs, [part]: { ...s.font.glyphs[part], axes: [] } } }), refused);
  edit('addGlyphAxis', { name: 'height', min: 0, max: 100 });
  // The axis is back and the places are not, so the layer would be read back as a plain one.
  assert.throws(poles, /^Error: _part\.stem: smart layer s1 has no place on height, .*setSmartLayerLocation.*deleteSmartLayer.*Nothing was written/);
  edit('setSmartLayerLocation', { id, location: { height: 0 } });
  assert.ok(poles().every((/** @type {any} */ p) => p.height === 1), 'the master is at the top now, so the bottom is free');
  s.tools.history('undo');
  assert.throws(poles, /has no place on height/);
  s.tools.history('undo');
  assert.throws(poles, refused);
  edit('deleteSmartLayer', { id });
  assert.deepEqual(poles(), []);
});
