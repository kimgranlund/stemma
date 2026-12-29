// An edit goes through the glyphs it changed and no others (#991): what a run says it touched, and the lists handed on from one font to
// the next, are the ones that going through every glyph gives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { replayScript } from '../src/agent/scriptFile.js';
import { runStepsOnFont } from '../src/core/compose.js';
import { carryGlyphLists, liveGlyphs, usersOfAll } from '../src/core/bindings.js';
import { everyLayer, layerInView, makeLayer } from '../src/core/model.js';
import { registry } from '../src/kernel/index.js';
import { profileFont } from './helpers.js';

/** @typedef {any} Any */

/** The profile font with a base, a mark, an accented letter bound to the base and one placed by hand. */
function accentedFont() {
  const font = profileFont(), box = { closed: true, points: [[0, 0], [100, 0], [100, 100], [0, 100]] };
  const add = (/** @type {string} */ name, /** @type {Any} */ parts) => {
    font.glyphs[name] = { name, unicodes: [], layers: Object.fromEntries(font.masters.map(({ id: m }) => [m, { ...makeLayer(name, m, 400, parts.paths ?? []), anchors: structuredClone(parts.anchors ?? []), components: structuredClone(parts.components ?? []) }])) };
  };
  const mark = (/** @type {Any} */ bind) => ({ id: 'c2', base: 'mark', transform: [1, 0, 0, 1, 0, 100], ...bind });
  add('U', { paths: [box], anchors: [{ id: 'a1', name: 'top', x: 50, y: 100 }] });
  add('mark', { paths: [box], anchors: [{ id: 'a1', name: '_top', x: 50, y: 0 }] });
  add('Ubound', { components: [{ id: 'c1', base: 'U', transform: [1, 0, 0, 1, 0, 0] }, mark({ bind: { mode: 'live', anchor: 'top' } })] });
  add('Uloose', { components: [{ id: 'c1', base: 'U', transform: [1, 0, 0, 1, 0, 0] }, mark({})] });
  return font;
}

/** The same font with a list of glyphs nobody has read, so every list about it is made anew. @param {Any} font */
const unread = (font) => ({ ...font, glyphs: { ...font.glyphs } });

/** @param {Any} font @param {string} when */
function listsStand(font, when) {
  assert.deepEqual([...liveGlyphs(font)].sort(), [...liveGlyphs(unread(font))].sort(), `who follows an anchor, ${when}`);
  assert.deepEqual([...usersOfAll(font)].map(([b, u]) => [b, u]).sort(), [...usersOfAll(unread(font))].sort(), `who places whom, ${when}`);
  assert.ok(Object.values(font.glyphs).every((/** @type {Any} */ g) => g.id), `every glyph has its id, ${when}`);
}

test('the lists handed on through a row of edits are the ones made anew (#991)', () => {
  const s = /** @type {Any} */ (createSession({ font: accentedFont(), glyph: 'U' }));
  const does = (/** @type {string} */ when, /** @type {() => unknown} */ act) => {
    usersOfAll(s.font); liveGlyphs(s.font); // kept for the font before, so there is something to hand on
    const was = s.font;
    act();
    assert.notEqual(s.font, was, `${when} changes the font`);
    listsStand(s.font, when);
  };
  const edit = (/** @type {Any[]} */ steps, /** @type {Any} */ more = {}) => s.tools.edit(steps, { why: 'Row', ...more });
  const x = () => s.font.glyphs.Ubound.layers[s.state.master].components[1].transform[4];
  const from = x();
  does('after a nudge', () => s.canvas.commitSteps([{ op: 'moveAnchor', args: { id: 'a1', dx: 7, dy: 0 } }], 'Nudge'));
  assert.equal(x() - from, 7, 'the bound accent follows');
  does('after an undo', () => s.tools.history('undo'));
  assert.equal(x(), from);
  does('after a redo', () => s.tools.history('redo'));
  does('after a glyph is made', () => edit([{ op: 'createGlyph', args: { glyph: 'fresh' } }]));
  does('after a component is put in', () => edit([{ op: 'addComponent', glyph: 'fresh', args: { base: 'U' } }], { allMasters: true }));
  assert.ok(usersOfAll(s.font).get('U')?.includes('fresh'));
  does('after it is taken out', () => edit([{ op: 'deleteComponent', glyph: 'fresh', args: { id: s.font.glyphs.fresh.layers[s.state.master].components[0].id } }], { allMasters: true }));
  assert.ok(!usersOfAll(s.font).get('U')?.includes('fresh'));
  does('after an intermediate layer is made', () => edit([{ op: 'addIntermediate', args: { glyph: 'fresh', master: 'Light', location: { wght: 500 }, copy: 'master' } }]));
  does('after axes and a smart layer are made', () => edit([{ op: 'addGlyphAxis', args: { glyph: 'fresh', name: 'Height', min: 0, max: 100 } }, { op: 'addSmartLayer', args: { glyph: 'fresh', location: { Height: 0 } } }]));
  for (const layer of ['m-light', 'm-light~i1', 'm-light~s1']) {
    // On the canvas a step can run in the layer in view alone, so this layer is all that says the glyph places the mark.
    Object.assign(s.state, { glyph: 'fresh', master: layer });
    const inOne = (/** @type {Any} */ step) => s.canvas.commitSteps([step], 'One layer', { allMasters: false });
    const list = () => layerInView(s.font.glyphs.fresh, layer)?.components ?? [], had = usersOfAll(s.font).get('mark')?.includes('fresh');
    assert.ok(!had);
    does(`after a component is put in ${layer} alone`, () => inOne({ op: 'addComponent', args: { base: 'mark' } }));
    assert.deepEqual(everyLayer(s.font.glyphs.fresh).flatMap(([at, l]) => (l.components?.length ? [at] : [])), [layer]);
    assert.ok(usersOfAll(s.font).get('mark')?.includes('fresh'));
    does(`after it is taken out of ${layer}`, () => inOne({ op: 'deleteComponent', args: { id: list()[0].id } }));
  }
  Object.assign(s.state, { glyph: 'U', master: 'm-light' });
  does('after a base is renamed', () => edit([{ op: 'renameGlyph', args: { glyph: 'U', to: 'Unew' } }]));
  assert.ok(usersOfAll(s.font).get('Unew')?.includes('Ubound') && !usersOfAll(s.font).has('U'));
  does('after a glyph is deleted', () => edit([{ op: 'deleteGlyph', args: { glyph: 'Uloose' } }]));
  does('after the delete is undone', () => s.tools.history('undo'));
  does('after a placement is bound live', () => edit([{ op: 'setComponentBinding', glyph: 'Uloose', args: { id: 'c2', mode: 'live', anchor: 'top' } }], { allMasters: true }));
  assert.ok(liveGlyphs(s.font).has('Uloose'));
  does('after it is let go', () => edit([{ op: 'setComponentBinding', glyph: 'Uloose', args: { id: 'c2', mode: 'none' } }], { allMasters: true }));
  assert.ok(!liveGlyphs(s.font).has('Uloose'));
  does('after the glyphs take another order', () => edit([{ op: 'restoreGlyphs', args: { glyphs: {}, order: Object.keys(s.font.glyphs).reverse() } }]));
  // A proposal made after a point holds that point's number, also when the point is taken back, so the next one starts past it (#1034).
  const halve = { op: 'insertNode', glyph: 'Unew', args: { segment: 's2', at: { t: 0.5 } } };
  const ids = () => s.font.glyphs.Unew.layers['m-light'].paths[0].points.map((/** @type {Any} */ x) => x.id), old = ids(), made = () => ids().filter((/** @type {string} */ id) => !old.includes(id));
  does('after a point is made', () => edit([halve], { allMasters: true }));
  const [first] = made();
  edit([halve], { propose: true, allMasters: true });
  does('after the point is taken back', () => s.tools.history('undo'));
  does('after an edit that makes a point while a proposal holds its number', () => edit([halve], { allMasters: true }));
  assert.ok(first && made().length === 1 && made()[0] !== first, 'the run was made on a raised copy');
  const { proposal } = edit([{ op: 'moveAnchor', glyph: 'Unew', args: { id: 'a1', dx: 5, dy: 0 } }], { propose: true });
  does('after an accept', () => s.tools.commit(proposal, { byPerson: true }));
});

test('the first placement bound in a font with none bound goes to its anchor at once', () => {
  const font = accentedFont();
  delete font.glyphs.Ubound;
  const s = /** @type {Any} */ (createSession({ font, glyph: 'U' })), x = () => s.font.glyphs.Uloose.layers['m-light'].components[1].transform[4];
  assert.equal(liveGlyphs(s.font).size, 0);
  s.canvas.commitSteps([{ op: 'moveAnchor', args: { id: 'a1', dx: 7, dy: 0 } }], 'Nudge');
  assert.equal(x(), 0, 'nothing follows yet');
  s.tools.edit([{ op: 'setComponentBinding', glyph: 'Uloose', args: { id: 'c2', mode: 'live', anchor: 'top' } }], { why: 'Bind', allMasters: true });
  assert.equal(x(), 7);
  listsStand(s.font, 'after the first placement is bound');
});

test('the font a failed step was given to read stays as it was, where the run goes on and moves what follows', () => {
  /** @type {Any} */
  let read = null;
  const def = { scope: 'path', masters: 'one', effects: {}, fn: (/** @type {Any} */ _, /** @type {Any} */ __, /** @type {Any} */ env) => { read = env.font; throw new Error('reads and fails'); } };
  const fails = /** @type {Any} */ ({ ...registry, get: (/** @type {string} */ op) => (op === 'reads' ? def : registry.get(op)), admit: (/** @type {string} */ op) => (op === 'reads' ? undefined : registry.admit(op)) });
  const font = accentedFont(), x = (/** @type {Any} */ f) => f.glyphs.Ubound.layers['m-light'].components[1].transform[4];
  const r = runStepsOnFont(fails, font, 'm-light', [{ op: 'moveAnchor', args: { id: 'a1', dx: 7, dy: 0 } }, { op: 'reads', args: {} }], { defaultGlyph: 'U', onFail: () => {} });
  assert.deepEqual([x(r.font), x(read), read.glyphs === r.font.glyphs], [7, 0, false]);
});

test('the lists are made once and then handed on, from the first nudge', () => {
  const s = /** @type {Any} */ (createSession({ font: accentedFont(), glyph: 'U' })), nudge = () => s.canvas.commitSteps([{ op: 'moveAnchor', args: { id: 'a1', dx: 1, dy: 0 } }], 'Nudge');
  const first = s.font;
  for (let i = 0; i < 3; i++) nudge();
  assert.equal(usersOfAll(s.font), usersOfAll(first), 'the very list that the first nudge made');
});

test('the users are listed anew when the glyphs take another order', () => {
  const s = /** @type {Any} */ (createSession({ font: accentedFont(), glyph: 'U' }));
  usersOfAll(s.font);
  const names = Object.keys(s.font.glyphs), order = [...names.filter((n) => n !== 'Uloose'), 'Uloose'].reverse();
  s.tools.edit([{ op: 'restoreGlyphs', args: { glyphs: {}, order } }], { why: 'Order' });
  assert.deepEqual(Object.keys(s.font.glyphs), order);
  assert.deepEqual(usersOfAll(s.font).get('U'), ['Uloose', 'Ubound']);
});

test('a glyph that is made has the id the script tells, also when it is run again beside glyphs that have theirs', async () => {
  const s = /** @type {Any} */ (createSession({ font: accentedFont(), glyph: 'U' })), again = /** @type {Any} */ (createSession({ font: accentedFont(), glyph: 'U' }));
  for (const glyph of ['one', 'two']) await runCommand(s, `edit createGlyph glyph=${glyph} -- Make`);
  const { failures } = await replayScript(s.scriptText(), { registry, run: (/** @type {string} */ l, /** @type {Any} */ o) => runCommand(again, l, { record: false, ...o }) });
  assert.deepEqual(failures, []);
  assert.match(s.scriptText(), /createGlyph/);
  const made = (/** @type {Any} */ x) => ['one', 'two'].map((n) => x.font.glyphs[n].id);
  assert.ok(made(s).every(Boolean) && made(s)[0] !== made(s)[1]);
  assert.deepEqual(made(again), made(s));
});

test('the users are not handed on past a glyph that came or went', () => {
  const font = accentedFont(), { Uloose, ...rest } = font.glyphs, less = { ...font, glyphs: rest };
  for (const [was, is, want] of /** @type {[Any, Any, string[]][]} */ ([[font, less, ['Ubound']], [less, font, ['Ubound', 'Uloose']]])) {
    const prev = unread(was), next = unread(is);
    usersOfAll(prev);
    carryGlyphLists(next, prev, ['Uloose']);
    assert.deepEqual(usersOfAll(next).get('U'), want);
  }
});

test('a drag says a placement can no longer follow once, not at each step after', () => {
  const s = /** @type {Any} */ (createSession({ font: accentedFont(), glyph: 'U' }));
  const { warnings } = s.canvas.commitSteps([{ op: 'deleteAnchor', args: { id: 'a1' } }], 'Delete');
  assert.match(warnings.map((/** @type {Any} */ w) => w.message ?? w).join('\n'), /Ubound c2: nothing placed before mark has a top anchor/);
  assert.deepEqual(s.canvas.commitSteps([{ op: 'setWidth', args: { width: 410 } }], 'Width').warnings, []);
});

/** The names whose record differs, by going through every glyph. @param {Any} a @param {Any} b */
const differ = (a, b) => [...new Set([...Object.keys(b.glyphs), ...Object.keys(a.glyphs)])].filter((n) => a.glyphs[n] !== b.glyphs[n]);

/** Every glyph with an id, which the counters are kept by. @param {Any} font */
const withIds = (font) => ({ ...font, glyphs: Object.fromEntries(Object.entries(font.glyphs).map(([n, g]) => [n, { .../** @type {Any} */ (g), id: `id-${n}` }])) });

test('a run names every glyph whose record is another one than in the font it was given', () => {
  const font = withIds(accentedFont()), master = font.masters[0].id;
  Object.freeze(font.glyphs); // a run writes into copies of its own, never into this
  const move = (/** @type {string} */ glyph, dx = 3) => ({ op: 'moveAnchor', glyph, args: { id: 'a1', dx, dy: 0 } });
  for (const [steps, want] of /** @type {[Any[], string[]][]} */ ([[[move('U')], ['U', 'Ubound']], [[move('mark', 5), move('U')], ['U', 'mark', 'Ubound']], [[], []]])) {
    const r = /** @type {Any} */ (runStepsOnFont(registry, font, master, steps, { allMasters: true }));
    assert.deepEqual(r.touched, want);
    assert.deepEqual(r.touched, differ(font, r.font));
  }
  const whole = /** @type {Any} */ (runStepsOnFont(registry, font, master, [move('U'), { op: 'renameGlyph', args: { glyph: 'mark', to: 'dot' } }], { allMasters: true }));
  assert.equal(whole.touched, null, 'an operation on the font can change any glyph');
});

test('a glyph raised before a run that is made again is named, also where its step fails the second time', () => {
  // No operation of today works on a glyph and fails on its raised copy, so this one is made up: it works in the first run, on the glyph and on its
  // raised copy, and not in the second.
  let runs = 0, layers = Infinity;
  const once = { ...registry.get('insertNode'), fn: (/** @type {Any[]} */ ...a) => { if (runs++ >= layers) throw new Error('Only the first run'); return /** @type {Any} */ (registry.get('insertNode')).fn(...a); } };
  const own = /** @type {Any} */ ({ ...registry, get: (/** @type {string} */ op) => (op === 'insertNode' ? once : registry.get(op)) });
  const font = withIds(accentedFont()), master = font.masters[0].id, seg = font.glyphs.U.layers[master].paths[0].points[1].id.replace('n', 's');
  /** @type {Any[]} */
  const failed = [], lifts = [];
  layers = 2; // one layer, tried as it is and raised
  // A start known already lies above the layer's own counter, which asks for a second run.
  const r = /** @type {Any} */ (runStepsOnFont(own, font, master, [{ op: 'insertNode', glyph: 'U', args: { segment: seg, at: { t: 0.5 } } }], {
    allMasters: false, floor: () => ({ [master]: 50 }), seeds: () => ({ [master]: 60 }), onFail: (step) => { failed.push(step.op); }, onLift: (gid, target, n) => { lifts.push([gid, target, n]); },
  }));
  assert.deepEqual(failed, ['insertNode']);
  assert.ok(lifts.length, 'the start was told');
  assert.deepEqual(r.touched, ['U']);
  assert.deepEqual(r.touched, differ(font, r.font));
});
