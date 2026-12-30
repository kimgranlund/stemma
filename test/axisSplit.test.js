// The rule that keeps a part's axis and the values set on it together (src/agent/axisSplit.js, #1162), against a model that gives each
// axis an id: every run of up to three edits of two axes and of one placement's values, with each side accepted alone,
// and neither.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitAxes } from '../src/agent/axisSplit.js';

/** @typedef {{ n: string, id: number, min: number, max: number }} Axis */
/** @typedef {{ axes: Axis[], v: Record<string, number> | null }} State v: the placement's values, null when it is gone */
/** @typedef {[string, string?, any?, any?]} Edit */

/** @type {Axis[]} */
const START = [{ n: 'A', id: 1, min: 0, max: 100 }, { n: 'B', id: 2, min: 0, max: 100 }];
const NAMES = ['A', 'B', 'C'];
/** @type {Edit[]} */
const EDITS = [['gone'], ...NAMES.flatMap((a) => /** @type {Edit[]} */ ([
  ['delete', a], ['add', a], ['range', a, 0, 200], ['range', a, 30, 100], ['range', a, 0, 10], ['set', a, 60], ['clear', a], ...NAMES.filter((b) => b !== a).map((b) => ['rename', a, b]),
]))];

/** What an edit makes of the axes and the values, as the operations do; null where it is refused or does nothing. @param {State} state @param {Edit} edit @param {number} id @returns {State | null} */
function run({ axes, v }, [op, a = '', x, y], id) {
  const at = axes.find((q) => q.n === a), put = (/** @type {Partial<Axis>} */ more) => axes.map((q) => (q === at ? { ...q, ...more } : q));
  const without = () => v && Object.fromEntries(Object.entries(v).filter(([n]) => n !== a)), has = !!v && a in v;
  if (op === 'gone') return v && { axes, v: null };
  if (op === 'add') return at ? null : { axes: [...axes, { n: a, id, min: 0, max: 100 }], v };
  if (!at) return null;
  if (op === 'delete') return { axes: axes.filter((q) => q !== at), v: without() };
  if (op === 'clear') return has ? { axes, v: without() } : null;
  if (op === 'set') return v && { axes, v: { ...v, [a]: x } };
  if (op === 'range') return { axes: put({ min: x, max: y }), v: has ? { ...v, [a]: Math.min(y, Math.max(x, v[a])) } : v };
  if (axes.some((q) => q.n === x)) return null;
  return { axes: put({ n: x }), v: has ? { ...without(), [x]: v[a] } : v };
}

const named = (/** @type {Axis[]} */ axes, /** @type {string} */ n) => axes.find((q) => q.n === n);

/** Whether the part alone (the new axes, the old values) leaves a value on another axis, on none, or past a range made smaller. @param {Record<string, number>} had @param {State} end */
const partHarms = (had, { axes, v }) => Object.keys(had).some((k) => {
  const to = named(axes, k), from = /** @type {Axis} */ (named(START, k)), value = had[k];
  return to?.id !== from.id || (value !== v?.[k] && (value < to.min || value > to.max) && value >= from.min && value <= from.max);
});
/** Whether the host alone (the old axes, the new values) has a value on another axis or on none, or has lost one with its axis. @param {Record<string, number>} had @param {State} end */
const hostHarms = (had, { axes, v }) => !!v && (Object.keys(v).some((k) => named(START, k)?.id !== named(axes, k)?.id) || Object.keys(had).some((k) => !axes.some((q) => q.id === named(START, k)?.id)));

const layers = (/** @type {Record<string, number> | null} */ values) => ({ m: { components: values ? [{ id: 'c1', base: 'p', values }] : [] } });
const glyphs = (/** @type {State} */ { axes, v }) => /** @type {any} */ ({ p: { id: 'gp', layers: layers(null), axes: axes.map(({ n, min, max }) => ({ name: n, min, max })) }, h: { id: 'gh', layers: layers(v) } });
/** An edit of an axis as a step; an edit of values is a step on the glyph, which the rule reads from the fonts. @param {Edit} edit */
const step = ([op, a, x]) => ({ delete: [{ op: 'deleteGlyphAxis', args: { glyph: 'p', name: a } }], add: [{ op: 'addGlyphAxis', args: { glyph: 'p', name: a } }], range: [{ op: 'setGlyphAxis', args: { glyph: 'p', name: a } }], rename: [{ op: 'setGlyphAxis', args: { glyph: 'p', name: a, rename: x } }] }[op] ?? [{ op: 'setComponentValues', args: {} }]);

/** A copy with the three names changed. @param {unknown} v */
const odd = (v) => JSON.parse(JSON.stringify(v).replaceAll('"A"', '"constructor"').replaceAll('"B"', '"__proto__"').replaceAll('"C"', '"toString"'));

test('of every run of three axis edits, exactly the accepts that part an axis from its values are refused (#1162)', () => {
  let sides = 0, refused = 0;
  /** @type {string[]} */
  const wrong = [];
  for (const had of /** @type {Record<string, number>[]} */ ([{ A: 20 }, { B: 40 }, { A: 20, B: 40 }, {}])) {
    const now = glyphs({ axes: START, v: had });
    const walk = (/** @type {State} */ state, /** @type {Edit[]} */ edits) => {
      for (const edit of EDITS) {
        const end = run(state, edit, 10 + edits.length), all = [...edits, edit];
        if (!end) continue;
        const whole = glyphs(end), proposal = { steps: all.flatMap(step), glyphsThen: now };
        for (const [side, picked, harms] of /** @type {[string, any, boolean][]} */ ([['part', { p: whole.p }, partHarms(had, end)], ['host', { h: whole.h }, hostHarms(had, end)], ['neither', {}, false]])) {
          sides++;
          if (harms) refused++;
          const found = splitAxes(now, whole, picked, proposal);
          // The same with the axes under names every object has (#1277), but for the longest runs.
          if (all.length < 3) assert.equal(JSON.stringify(splitAxes(.../** @type {[any, any, any, any]} */ (odd([now, whole, picked, proposal])))), JSON.stringify(odd(found)));
          if (found.length > 0 !== harms) wrong.push(`${side}, h set on ${JSON.stringify(had)}: ${all.map((e) => e.join(' ')).join(', ')} is ${harms ? 'missed' : 'refused'}`);
        }
        if (all.length < 3) walk(end, all);
      }
    };
    walk({ axes: START, v: had }, []);
  }
  assert.deepEqual(wrong.slice(0, 10), []);
  assert.ok(refused > 1000 && sides - refused > 1000, `${refused} of ${sides} are refused`);
});

test('a part is followed through its new names, and one restored has the axes it was saved with (#1162)', () => {
  const now = glyphs({ axes: START, v: { B: 40 } }), axis = (/** @type {string} */ op, /** @type {any} */ args) => ({ op, args }), same = structuredClone(now);
  const split = (/** @type {any[]} */ steps, /** @type {any[]} */ naming = []) => splitAxes(now, same, { p: same.p }, { steps, naming, glyphsThen: now }).map((x) => x.axis);
  same.h.layers.m.components[0].values = {};
  // B is deleted and made again: the fonts show only that the value went.
  assert.deepEqual(split([axis('deleteGlyphAxis', { glyph: 'p', name: 'B' }), axis('addGlyphAxis', { glyph: 'p', name: 'B' })]), ['B']);
  assert.deepEqual(split([axis('setComponentValues', {}), axis('deleteGlyphAxis', { glyph: 'p', name: 'B' }), axis('addGlyphAxis', { glyph: 'p', name: 'B' })]), ['B']);
  // The part has the name q by then, and p is another glyph's; a step on one glyph takes no place in the list of names.
  const renamed = [axis('setComponentValues', {}), axis('renameGlyph', { glyph: 'p', to: 'q' })], ids = [{ ids: { q: 'gp', p: undefined } }];
  assert.deepEqual(split([...renamed, axis('deleteGlyphAxis', { glyph: 'q', name: 'B' }), axis('addGlyphAxis', { glyph: 'q', name: 'B' })], ids), ['B']);
  assert.deepEqual(split([...renamed, axis('deleteGlyphAxis', { glyph: 'p', name: 'B' }), axis('addGlyphAxis', { glyph: 'p', name: 'B' })], ids), []);
  const edits = [axis('deleteGlyphAxis', { glyph: 'p', name: 'B' }), axis('addGlyphAxis', { glyph: 'p', name: 'B' })], none = Array(4).fill(axis('setComponentValues', {}));
  assert.deepEqual(split([...none, ...edits, axis('renameGlyph', { glyph: 'p', to: 'q' })], [{}, {}, ...ids]), ['B']);
  // Put back after that, B is the axis it was.
  assert.deepEqual(split([axis('deleteGlyphAxis', { glyph: 'p', name: 'B' }), axis('restoreGlyphs', { glyphs: { p: now.p } })]), []);
});
