// What a redraw would do to one letter, by ids and with nothing changed (#875; src/agent/redrawLetter.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { workOutLetter } from '../src/agent/redrawLetter.js';
import { BETWEEN_MARK, KEEP_MARK } from '../src/agent/scriptFile.js';

const NOW = { older: false, overHand: false, between: true };
const upper = (/** @type {unknown[]} */ strokes) => ({ case: 'upper', width: 0.7, sides: ['straight', 'straight'], strokes });
const L = [{ points: [['stem/2', 0], ['stem/2', 'H']], width: 'stem' }, { points: [['stem', 'stem/2'], ['W', 'stem/2']], width: 'thin' }];

/** A session with H drawn, then the lines. @param {...string} lines */
async function drawn(...lines) {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  await runCommand(s, 'draw H');
  for (const line of lines) await runCommand(s, line);
  return s;
}
/** @param {Awaited<ReturnType<typeof drawn>>} s @param {string} master */
const nodesOf = (s, master) => s.font.glyphs.H.layers[master].paths.flatMap((/** @type {{ points: { id: string, kind: string }[] }} */ p) => p.points).filter((/** @type {{ kind: string }} */ n) => n.kind === 'node');

test('each outcome has its kind, with masters and layers by id, and working it out changes nothing', async () => {
  const s = await drawn();
  const ask = (named = true, fresh = false, read = NOW) => workOutLetter(s.font, 'H', { named, read, fresh });
  assert.equal(ask().kind, 'unchanged');
  await runCommand(s, 'system set stem=61 --case upper');
  const before = JSON.stringify([s.font, s.state.script]);
  const plain = ask(false);
  assert.ok(plain.kind === 'draws' && plain.corrections === null && plain.steps[0].op === 'setDrawnOutline' && plain.opsAfresh.includes('addStroke'));
  assert.equal(JSON.stringify([s.font, s.state.script]), before);

  await runCommand(s, `edit moveNodes ids=${nodesOf(s, 'm-light')[0].id} dx=20 dy=0 --glyph H --master Light`);
  const left = ask(false), kept = ask(), over = ask(true, true), old = ask(true, false, { ...NOW, overHand: true });
  assert.deepEqual([left.kind, left.kind === 'leftOut' && [left.reason, left.layers]], ['leftOut', ['edited', ['m-light']]]);
  assert.deepEqual([kept, over, old].map((r) => r.kind === 'draws' && [r.corrections, r.keeps]), [['kept', true], ['drawnOver', false], ['drawnOver', false]]);
});

test('treatments that would stop drawing are named under a master whose id is a name every object has (#1277)', async () => {
  const font = JSON.parse(JSON.stringify(createSampleFont()).replaceAll('"m-bold"', '"constructor"')), s = createSession({ font, glyph: 'n' });
  await runCommand(s, 'draw H');
  await runCommand(s, 'system set spur=0 --case upper');
  s.tools.draw('H', { skeleton: upper([{ points: [['stem/2', 0], ['stem/2', 'H']], width: 'stem', cap: 'horizontal' }, { points: [['stem/2 + spur', 'H/2'], ['stem/2 + spur + 200', 'H/2']], width: 'thin', cap: 'butt' }]), replace: true });
  await runCommand(s, "apply inkTrap 'H / all >> corner[concave]' --depth 10");
  await runCommand(s, 'system set spur=200 --case upper');
  const r = workOutLetter(s.font, 'H', { named: false, read: NOW, fresh: false });
  assert.deepEqual(r.kind === 'leftOut' && [r.reason, Object.keys(r.treatments ?? {})], ['stops', ['m-light', 'constructor']]);
});

test('a letter with layers between masters is left out, cannot keep corrections, or is drawn with them', async () => {
  const s = await drawn('edit [{"op":"addIntermediate","args":{"glyph":"H","master":"Light","location":{"wght":500},"copy":"master"}}] -- Between', 'system set stem=61 --case upper');
  const ask = (named = true, fresh = false, read = NOW) => workOutLetter(s.font, 'H', { named, read, fresh });
  const left = ask(false), layer = `m-light~${Object.keys(s.font.glyphs.H.intermediates)[0]}`;
  assert.deepEqual(left.kind === 'leftOut' && [left.reason, left.layers], ['layers', [layer]]);
  assert.equal(ask().kind, 'cannot');
  assert.deepEqual([ask(true, true), ask(true, true, { ...NOW, between: false })].map((r) => [r.finishes, r.kind === 'draws' && r.steps.some((st) => st.op === 'setIntermediate')]), [[true, true], [false, false]]);
});

test('a correction too small to show is named by its node, by master', async () => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  await runCommand(s, 'draw n --replace');
  s.tools.edit([{ op: 'moveNodes', glyph: 'n', master: 'm-light', allMasters: false, args: { ids: ['h32'], dx: 0, dy: 1 } }], { why: 'By hand' });
  await runCommand(s, 'system set stem=110 thin=110 roundStem=110 --case lower --master Light');
  const r = workOutLetter(s.font, 'n', { named: true, read: NOW, fresh: false });
  assert.deepEqual(r.kind === 'draws' && [r.corrections, r.small, r.slight], ['kept', { 'm-light': ['h32'] }, {}]);
});

test('treatments that would stop drawing are named by id, by master', async () => {
  const s = await drawn('system set spur=0 --case upper');
  const loose = upper([{ points: [['stem/2', 0], ['stem/2', 'H']], width: 'stem', cap: 'horizontal' }, { points: [['stem/2 + spur', 'H/2'], ['stem/2 + spur + 200', 'H/2']], width: 'thin', cap: 'butt' }]);
  s.tools.draw('H', { skeleton: loose, replace: true });
  await runCommand(s, "apply inkTrap 'H / all >> corner[concave]' --depth 10");
  // A drawing in place detaches nothing, so it asks for no review of that.
  await runCommand(s, 'system set spur=10 --case upper');
  const moved = workOutLetter(s.font, 'H', { named: false, read: NOW, fresh: false });
  assert.ok(moved.kind === 'draws' && moved.opsAfresh.includes('addStroke') && !moved.opsAfresh.includes('detachTreatment'));
  await runCommand(s, 'system set spur=200 --case upper');
  const r = workOutLetter(s.font, 'H', { named: false, read: NOW, fresh: false });
  assert.ok(r.kind === 'leftOut' && r.reason === 'stops');
  const ids = (/** @type {string} */ m) => s.font.glyphs.H.layers[m].treatments.map((/** @type {{ id: string }} */ t) => t.id);
  assert.deepEqual(r.treatments, { 'm-light': ids('m-light'), 'm-bold': ids('m-bold') });
  // Points of another kind: it is drawn afresh, and the treatments would stay without their targets.
  s.tools.edit([{ op: 'setSkeleton', args: { glyph: 'H', skeleton: upper(L) } }], { why: 'Another' });
  const afresh = workOutLetter(s.font, 'H', { named: false, read: NOW, fresh: false });
  assert.deepEqual(afresh.kind === 'leftOut' && [afresh.reason, afresh.layers], ['treatments', ['m-light', 'm-bold']]);
});

test('a skeleton that does not draw is refused with the reason, not thrown', async () => {
  const s = await drawn();
  s.tools.draw('H', { skeleton: { case: 'upper', width: '2*roundStem + counter', sides: ['round', 'round'], strokes: [{ part: 'round' }] }, replace: true });
  await runCommand(s, 'system set counter=0 --case upper');
  const r = workOutLetter(s.font, 'H', { named: true, read: NOW, fresh: false });
  assert.match(r.kind === 'refused' ? r.error : r.kind, /part round.*needs right - left/);
});

test('masters are told by id: two of one name are not taken for each other, and each list goes in the font\'s order', async () => {
  const s = await drawn();
  await runCommand(s, `edit moveNodes ids=${nodesOf(s, 'm-light')[0].id} dx=20 dy=0 --glyph H --master Light`);
  // No command gives two masters one name, but a file can.
  const twins = { ...s.font, masters: s.font.masters.map((/** @type {object} */ m) => ({ ...m, name: 'Regular' })) };
  const left = workOutLetter(twins, 'H', { named: false, read: NOW, fresh: false });
  assert.deepEqual(left.kind === 'leftOut' && left.layers, ['m-light']);
  const t = createSession({ font: twins, glyph: 'n' });
  assert.deepEqual((await runCommand(t, 'system redraw')).skipped, [{ glyph: 'H', masters: ['Regular'], reason: 'edited since drawn' }]);

  // An id that is a whole number comes first in an object, whatever its master's place.
  const u = createSession({ font: createSampleFont(), glyph: 'n' });
  u.tools.edit([{ op: 'addMaster', args: { name: 'Thin', id: '7', location: { wght: 200 }, from: 'Light' } }], { why: 'Thin' });
  await runCommand(u, 'draw n --replace');
  for (const master of ['m-light', '7']) u.tools.edit([{ op: 'moveNodes', glyph: 'n', master, allMasters: false, args: { ids: ['h32'], dx: 0, dy: 1 } }], { why: 'By hand' });
  await runCommand(u, 'system set stem=110 thin=110 roundStem=110 --case lower');
  assert.match(String((await runCommand(u, 'system redraw n')).warnings), /the correction of n h32 in Light; n h32 in Thin is smaller/);
});

test('a bend too slight to show is named by its node, by master id', async () => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  for (const line of ['system set stem=80 thin=40 roundStem=80 --case lower --master Light', 'draw n --replace']) await runCommand(s, line);
  s.tools.edit([{ op: 'moveNodes', glyph: 'n', master: 'm-light', allMasters: false, args: { ids: ['h30'], dx: 0, dy: 15 } }], { why: 'By hand' });
  await runCommand(s, 'system set stem=150 thin=140 roundStem=150 --case lower --master Light');
  const r = workOutLetter(s.font, 'n', { named: true, read: NOW, fresh: false });
  assert.deepEqual(r.kind === 'draws' && r.slight, { 'm-light': ['n31'] });
});

test('a refused line keeps its marks, and a plan has none', async () => {
  const marks = async (/** @type {Awaited<ReturnType<typeof drawn>>} */ s, /** @type {string} */ line) => {
    const was = s.scriptText().split('\n').length;
    let said = 'ran';
    try { await runCommand(s, line); } catch (err) { said = /** @type {Error} */ (err).message; }
    return { said, marks: s.scriptText().split('\n').slice(was - 1).filter((/** @type {string} */ l) => [KEEP_MARK, BETWEEN_MARK].includes(l)) };
  };
  const BETWEEN = 'edit [{"op":"addIntermediate","args":{"glyph":"H","master":"Light","location":{"wght":500},"copy":"master"}}] -- Between';
  const HAND = (/** @type {Awaited<ReturnType<typeof drawn>>} */ s) => runCommand(s, `edit moveNodes ids=${nodesOf(s, 'm-light')[0].id} dx=20 dy=0 --glyph H --master Light`);

  // Corrections that cannot be kept, for its own layers.
  const a = await drawn(); await HAND(a); await runCommand(a, BETWEEN); await runCommand(a, 'system set stem=61 --case upper');
  const cannot = await marks(a, 'system redraw H');
  assert.match(cannot.said, /intermediate or smart layers/); assert.deepEqual(cannot.marks, [KEEP_MARK]);
  const after = async (/** @type {Awaited<ReturnType<typeof drawn>>} */ s, /** @type {string} */ plan) => [await marks(s, plan), await marks(s, 'system set thin=50 --case upper')].map((x) => [x.said, x.marks]);
  assert.deepEqual(await after(a, 'system redraw H --fresh --plan'), [['ran', []], ['ran', []]]);
  assert.deepEqual((await marks(a, 'system redraw H --fresh')).marks, [BETWEEN_MARK]);

  const kept = await drawn(); await HAND(kept); await runCommand(kept, 'system set stem=61 --case upper');
  assert.deepEqual(await after(kept, 'system redraw H --plan'), [['ran', []], ['ran', []]]);
  assert.deepEqual((await marks(kept, 'system redraw H')).marks, [KEEP_MARK]);

  // Live treatments that a fresh drawing would leave without their targets.
  const c = await drawn(); await runCommand(c, BETWEEN); await runCommand(c, "apply inkTrap 'H / all >> corner[concave]' --depth 10");
  const treated = await marks(c, 'system redraw H --fresh');
  assert.match(treated.said, /live treatments/); assert.deepEqual(treated.marks, [BETWEEN_MARK]);
  // A refused plan's line stays in the script, without a mark.
  const planned = await marks(c, 'system redraw H --fresh --plan');
  assert.deepEqual([planned.said, planned.marks], [treated.said, []]);

  // A skeleton that does not draw any more.
  const b = await drawn();
  b.tools.draw('H', { skeleton: { case: 'upper', width: '2*roundStem + counter', sides: ['round', 'round'], strokes: [{ part: 'round' }] }, replace: true });
  await HAND(b); await runCommand(b, 'system set counter=0 --case upper');
  const refused = await marks(b, 'system redraw H');
  assert.match(refused.said, /does not draw/); assert.deepEqual(refused.marks, [KEEP_MARK]);
  const tried = await marks(b, 'system redraw H --plan');
  assert.deepEqual([tried.said, tried.marks], [refused.said, []]);
});
