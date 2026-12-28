// What an accept takes back once a project was saved and opened again with rounding off: a file keeps six decimals of a coordinate, and the
// digits it drops are no change of the designer's (inFontDigits in src/store/savedProposals.js; src/agent/takenBack.js, #987).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { setup } from './support/files.js';

/** A project whose font does not round, so its numbers have more digits than a file keeps, with a proposal, saved and opened again. */
async function proposed({ first = [], propose, since = [], files = () => {} }) {
  const f = createSampleFont();
  const p = setup({ font: { ...f, settings: { ...f.settings, font: { ...f.settings?.font, rounding: { enabled: false, grid: 1 } } } } });
  for (const line of first) await p.run(line);
  p.session.tools.edit(propose, { why: 'Try', propose: true });
  for (const line of since) await p.run(line);
  await p.run('save');
  files(p.rootFS.files);
  await p.run(`open ${JSON.stringify((await p.run('projects'))[0].name)}`);
  const [id] = p.session.state.proposals.keys();
  /** What the accept says, or null where it lands. */
  const accept = async () => { try { await p.run(`accept ${id}`); return null; } catch (err) { return /** @type {Error} */ (err).message; } };
  return { p, accept, bold: (/** @type {string} */ g) => p.session.font.glyphs[g].layers['m-bold'] };
}
const step = (/** @type {string} */ op, /** @type {object} */ args, /** @type {string} */ glyph = 'H') => ({ op, args, glyph, master: 'm-bold', allMasters: false });

test('digits that a file drops are no later change: a width, and a component, whose numbers are a list', async () => {
  const w = await proposed({ first: ['draw H'], propose: [step('setWidth', { width: 700 })] });
  assert.equal(w.bold('H').width, 679.6, 'drawn 679.5999999999999 wide');
  assert.deepEqual([await w.accept(), w.bold('H').width], [null, 700]);

  const first = ['edit addComponent base=o x=300.12345678 y=0 --glyph v --master Bold -- Place'];
  const c = await proposed({ first, propose: [step('setComponentTransform', { id: 'c9', transform: [1, 0, 0, 1, 320, 0] }, 'v')] });
  assert.equal(c.bold('v').components[0].transform[4], 300.123457);
  assert.equal(await c.accept(), null);
});

test('a change by two millionths is a later change, and is not taken back', async () => {
  const nudge = 'edit setWidth width=679.600002 --glyph H --master Bold';
  for (const before of [false, true]) {
    const w = await proposed({ first: ['draw H'], propose: [step('setWidth', { width: 700 })], since: before ? [nudge] : [] });
    if (!before) await w.p.run(nudge);
    assert.match(String(await w.accept()), /the width of H changed since it was proposed/, `before the save: ${before}`);
    assert.equal(w.bold('H').width, 679.600002);
  }
});

test('an accept that would take a width back is refused also where the digits a file drops are in the number it works out', async () => {
  const s = await proposed({ first: ['draw H'], propose: [step('setSidebearings', { left: 80, right: 80 })] });
  await s.p.run('edit setWidth width=720 --glyph H --master Bold');
  assert.match(String(await s.accept()), /the width of H changed since it was proposed/);
  assert.equal(s.bold('H').width, 720);
  // A scale loses digits too, and each coordinate of the base multiplies them.
  for (const scale of [2 / 3, 5 / 7]) for (const width of [null, 2000]) {
    const c = await proposed({ first: [`edit addComponent base=o x=300 y=0 --glyph v --master Bold -- Place`, `edit setComponentTransform id=c9 transform=[${scale},0,0,${scale},300,0] --glyph v --master Bold -- Scale`], propose: [step('setSidebearings', { right: 50 }, 'v')] });
    if (width) await c.p.run(`edit setWidth width=${width} --glyph v --master Bold`);
    const said = await c.accept(), at = `${scale}, ${width}`;
    if (width) assert.match(String(said), /the width of v changed since it was proposed/, at); else assert.equal(said, null, at);
    assert.equal(c.bold('v').width === 2000, !!width, at);
  }
});

test('an item is told by its id, where one before it in the list was deleted before the save', async () => {
  const first = ['top', 'bottom'].map((name, i) => `edit addAnchor name=${name} x=${300 + i}.12345678 y=0 --glyph v --master Bold -- Place`);
  const a = await proposed({ first, propose: [step('setAnchor', { id: 'a10', x: 320 }, 'v')], since: ['edit deleteAnchor id=a9 --glyph v --master Bold'] });
  assert.deepEqual([await a.accept(), a.bold('v').anchors.map((/** @type {{ id: string, x: number }} */ q) => [q.id, q.x])], [null, [['a10', 320]]]);
});

test('a file with more digits than Stemma writes, as another program leaves it or a checkout puts back, is no later change either', async () => {
  const long = (/** @type {Map<string, any>} */ files) => {
    const [at, text] = /** @type {[string, any]} */ ([...files].map(([k, v]) => [k, typeof v === 'string' ? v : new TextDecoder().decode(v)]).find(([k, v]) => k.endsWith('/H_.glif') && v.includes('679.6')));
    files.set(at, new TextEncoder().encode(text.replaceAll('679.6', '679.5999999999999')));
  };
  const same = await proposed({ first: ['draw H'], files: long, propose: [step('setWidth', { width: 700 })] });
  assert.equal(same.bold('H').width, 679.5999999999999);
  assert.deepEqual([await same.accept(), same.bold('H').width], [null, 700]);
  const later = await proposed({ first: ['draw H'], files: long, propose: [step('setSidebearings', { left: 80, right: 80 })] });
  await later.p.run('edit setWidth width=720 --glyph H --master Bold');
  assert.match(String(await later.accept()), /the width of H changed since it was proposed/);
  assert.equal(later.bold('H').width, 720);
});
