// An accept of part of a proposal in which glyphs change names does not leave a component on another glyph (src/agent/takenBases.js, #1177).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createSession } from '../src/agent/session.js';
import { everyLayer } from '../src/core/model.js';
import { createSampleFont } from '../src/data/sampleFont.js';

const name = (/** @type {string} */ glyph, /** @type {string} */ to) => ({ op: 'renameGlyph', args: { glyph, to } });
const place = (/** @type {string} */ base, glyph = 'host') => ({ op: 'addComponent', glyph, args: { base, x: 0 } });
const SWAP = [name('n', 't'), name('o', 'n'), name('t', 'o')];

/** A session on the sample font with a glyph host, and what each of its components places, by id. */
function start(/** @type {any[]} */ ...steps) {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  s.tools.edit([{ op: 'createGlyph', args: { glyph: 'host' } }]);
  if (steps.length) s.tools.edit(steps, { allMasters: true });
  const placed = () => everyLayer(s.font.glyphs.host).flatMap(([, l]) => (l.components ?? []).map((c) => s.font.glyphs[c.base]?.id));
  return { s, placed };
}
const refusal = (/** @type {() => any} */ run) => { try { run(); } catch (err) { return /** @type {any} */ (err); } return assert.fail('it landed'); };

test('two glyphs that change names do not land without the glyph that places one of them (#1177)', () => {
  for (const pick of [{ exceptGlyphs: ['host'] }, { glyphs: ['n', 'o'] }]) {
    const { s, placed } = start(place('n')), was = placed(), before = s.font, { proposal } = s.tools.edit(SWAP, { propose: true });
    const err = refusal(() => s.tools.commit(proposal, pick));
    assert.match(err.message, /host, which this selection leaves out, places n \(c1\) in Light and Bold, and the selection gives that name to another glyph\. Include host, or revise your selection\. .* is still open/);
    assert.deepEqual([err.code, err.required], ['component-broken', ['host']]);
    assert.ok(s.font === before && s.state.proposals.has(proposal));
    s.tools.commit(proposal, { glyphs: ['n', 'o', 'host'] });
    assert.deepEqual(placed(), was);
  }
});

test('the same where only one master has the component, and where another glyph takes the name of one renamed (#1177)', () => {
  // A font read from files can have a component in one master alone.
  const font = start(place('n')).s.font, [light, bold] = font.masters.map((m) => m.id), host = font.glyphs.host;
  const one = createSession({ font: { ...font, glyphs: { ...font.glyphs, host: { ...host, layers: { ...host.layers, [light]: { ...host.layers[light], components: [] } } } } }, glyph: 'n' });
  assert.ok(one.font.glyphs.host.layers[bold].components?.length);
  const first = one.tools.edit(SWAP, { propose: true }).proposal;
  assert.match(refusal(() => one.tools.commit(first, { exceptGlyphs: ['host'] })).message, /places n \(c1\) in Bold,/);
  const two = start(place('n')), made = two.s.tools.edit([name('n', 't'), { op: 'createGlyph', args: { glyph: 'n' } }], { propose: true }).proposal;
  assert.match(refusal(() => two.s.tools.commit(made, { exceptGlyphs: ['host'] })).message, /gives that name to another glyph\. Include host/);
});

test('a component placed since the proposal was made asks for the whole of it, which lands (#1177)', () => {
  const { s, placed } = start(), { proposal } = s.tools.edit(SWAP, { propose: true });
  s.tools.edit([place('n')], { allMasters: true });
  const was = placed(), err = refusal(() => s.tools.commit(proposal, { glyphs: ['n', 'o'] }));
  assert.match(err.message, /host, which the proposal does not show, places n .* Accept the whole proposal, or revise your selection/);
  assert.deepEqual(err.required, []);
  s.tools.commit(proposal);
  assert.deepEqual(placed(), was);
});

test('a component that goes in the whole edit still counts, one that the edit gives the other glyph does not, and one of a third glyph stops nothing (#1177)', () => {
  const goes = start(place('n')), off = goes.s.tools.edit([{ op: 'deleteComponent', glyph: 'host', args: { id: 'c1' } }, ...SWAP], { propose: true, allMasters: true }).proposal;
  assert.match(refusal(() => goes.s.tools.commit(off, { exceptGlyphs: ['host'] })).message, /gives that name to another glyph/);
  // Placed again under the name, so the whole edit gives it the other glyph as well.
  const again = start(place('n')), own = again.s.font.glyphs.host.layers[again.s.font.masters[0].id].components?.[0].id;
  const both = again.s.tools.edit([...SWAP, { op: 'restoreGlyphs', args: { glyphs: { host: again.s.font.glyphs.host } } }], { propose: true }), base = () => again.s.font.glyphs.host.layers[again.s.font.masters[0].id].components?.find((c) => c.id === own)?.base;
  assert.deepEqual(again.s.tools.commit(both.proposal, { glyphs: ['n', 'o'] }).accepted.sort(), ['n', 'o']);
  assert.equal(base(), 'n');
  const other = start(place('v')), swap = other.s.tools.edit(SWAP, { propose: true }).proposal;
  assert.deepEqual(other.s.tools.commit(swap, { glyphs: ['n', 'o'] }).accepted.sort(), ['n', 'o']);
});

test('a glyph that the whole edit deletes counts too, before the names change, after it, and in a restore (#1177)', () => {
  const gone = { op: 'deleteGlyph', args: { glyph: 'host' } };
  for (const steps of [[...SWAP, gone], [gone, ...SWAP]]) {
    const { s, placed } = start(place('n')), was = placed(), { proposal } = s.tools.edit(steps, { propose: true });
    const err = refusal(() => s.tools.commit(proposal, { glyphs: ['n', 'o'] }));
    assert.match(err.message, /host, which this selection leaves out, places n .* Include host, or revise your selection/);
    assert.deepEqual([err.required, placed()], [['host'], was]);
    s.tools.commit(proposal, { glyphs: ['n', 'o', 'host'] });
    assert.ok(!s.font.glyphs.host);
  }
  // host was made since what is restored, and n and o changed names since.
  const { s, placed } = start(), { n, o } = s.font.glyphs;
  s.tools.edit([place('n')], { allMasters: true });
  s.tools.edit(SWAP);
  const was = placed(), { proposal } = s.tools.edit([{ op: 'restoreGlyphs', args: { glyphs: { n, o, host: null } } }], { propose: true });
  assert.deepEqual(refusal(() => s.tools.commit(proposal, { glyphs: ['n', 'o'] })).required, ['host']);
  assert.deepEqual(placed(), was);
});

test('a component that only an intermediate layer has counts (#1177)', () => {
  const { s } = start(place('n'));
  s.tools.edit([{ op: 'addIntermediate', args: { glyph: 'host', master: 'Light', location: { wght: 500 }, copy: 'master' } }]);
  const { font } = s, { host } = font.glyphs, bare = Object.fromEntries(Object.entries(host.layers).map(([m, l]) => [m, { ...l, components: [] }]));
  const one = createSession({ font: { ...font, glyphs: { ...font.glyphs, host: { ...host, layers: bare } } }, glyph: 'n' });
  assert.equal(everyLayer(one.font.glyphs.host).filter(([, l]) => l.components?.length).length, 1);
  const { proposal } = one.tools.edit(SWAP, { propose: true });
  assert.deepEqual(refusal(() => one.tools.commit(proposal, { glyphs: ['n', 'o'] })).required, ['host']);
});

test('no order of up to four renames leaves a component on another glyph, and each refusal lands with the glyphs it asks for (#1177)', () => {
  const NAMES = ['n', 'o', 'v', 't'];
  const all = NAMES.flatMap((a) => NAMES.filter((b) => b !== a).map((b) => /** @type {[string, string]} */ ([a, b])));
  /** Every run of renames that each find their glyph and a free name. @param {string[]} names @param {number} left @returns {[string, string][][]} */
  const runs = (names, left) => (left ? all.filter(([a, b]) => names.includes(a) && !names.includes(b)).flatMap(([a, b]) => [[/** @type {[string, string]} */ ([a, b])], ...runs(names.map((n) => (n === a ? b : n)), left - 1).map((rest) => [/** @type {[string, string]} */ ([a, b]), ...rest])]) : []);
  const base = start(place('n'), place('o')).s.font;
  const counts = { landed: 0, asked: 0, taken: 0 };
  for (const run of runs(['n', 'o', 'v'], 4)) {
    const s = createSession({ font: base, glyph: 'host' }), ids = () => (s.font.glyphs.host.layers[s.font.masters[0].id].components ?? []).map((c) => s.font.glyphs[c.base]?.id);
    const was = ids(), { proposal, glyphs } = s.tools.edit(run.map(([a, b]) => name(a, b)), { propose: true });
    if (!glyphs?.includes('host') || glyphs.length === 1) continue;
    const say = JSON.stringify(run);
    /** @type {string[]} */
    let pick = glyphs.filter((g) => g !== 'host');
    for (let tries = 0; ; tries++) {
      assert.ok(tries < 5, say);
      try { s.tools.commit(proposal, { glyphs: pick }); counts.landed++; break; } catch (e) {
        const err = /** @type {any} */ (e);
        counts.asked++;
        if (/to another glyph/.test(err.message)) counts.taken++;
        assert.ok(err.required?.length && err.required.some((/** @type {string} */ g) => !pick.includes(g)), `${say}: ${err.message}`);
        pick = [...new Set([...pick, ...err.required])];
      }
    }
    assert.deepEqual(ids(), was, say);
  }
  assert.ok(counts.landed > 20 && counts.taken > 5, JSON.stringify(counts));
});
