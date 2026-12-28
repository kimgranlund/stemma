// What a held redraw does besides drawing, in the lines of its card (#875; src/core/redrawShown.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { respacedIn } from '../src/core/redrawShown.js';
import { proposalLines } from '../src/core/projectFields.js';
/** @import { Font } from '../src/core/types.js' */
/** @import { RedrawShown } from '../src/core/redrawShown.js' */

const lines = (/** @type {Font} */ font, /** @type {Partial<RedrawShown>} */ shown) => proposalLines(font, { before: {}, after: {}, redraw: { shown: { corrected: [], respaced: [], leftOut: [], ...shown } } });

test('a card says what a redraw does with corrections, spacing and the letters it leaves out, by the names they have now', async () => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  const id = (/** @type {string} */ name) => s.font.glyphs[name].id;
  const [n, o, v] = ['n', 'o', 'v'].map(id);
  const [N, O, V] = [{ glyph: n, name: 'n' }, { glyph: o, name: 'o' }, { glyph: v, name: 'v' }];
  /** @type {Partial<RedrawShown>} */
  const shown = {
    corrected: [
      { ...N, corrections: 'kept', small: { 'm-light': ['n3', 'n4'], 'm-bold': ['n3'] }, slight: { 'm-light': [], 'm-bold': ['n7'] } },
      { ...O, corrections: 'drawnOver' },
      { ...V, corrections: 'kept', small: {}, slight: { 'm-light': [] } },
    ],
    respaced: [
      { ...N, layer: 'm-bold', before: { width: 740, left: 80, right: 80 }, after: { width: 680, left: 50, right: 50 } },
      { ...N, layer: 'm-light~i1', before: { width: 700, left: 50.04, right: -20.26 }, after: { width: 700, left: 60, right: 10 } },
      { ...O, layer: 'm-light', before: { width: 600, left: 40, right: 40 }, after: { width: 612.5, left: 40, right: 40 } },
      { ...O, layer: 'm-bold', before: { width: 600, left: null, right: null }, after: { width: 600, left: 0, right: 5 } },
    ],
    leftOut: [
      { ...N, reason: 'edited', layers: ['m-light', 'm-bold'] }, { ...N, reason: 'treatments', layers: ['m-light'] },
      { ...O, reason: 'stops', layers: ['m-bold'], treatments: { 'm-bold': ['t2'] } }, { ...O, reason: 'stops', layers: ['m-bold'], treatments: { 'm-bold': ['t2', 't3'] } },
      { ...V, reason: 'layers', layers: ['m-light~i1'] },
    ],
  };
  // An intermediate layer is named as people read it.
  const font = { ...s.font, designspace: { ...s.font.designspace, intermediates: [{ id: 'i1', master: 'm-light', name: '{500}', location: { wght: 500 } }] } };
  assert.deepEqual(lines(/** @type {Font} */ (font), shown), [
    'n keeps the corrections made by hand, except n3, n4 in Light; n3 in Bold: too small to show on the new drawing',
    'n has a smooth curve from now on at n7 in Bold: the bend there is too slight to show on the new drawing',
    'o loses the corrections made by hand: it is drawn over them',
    'v keeps the corrections made by hand',
    'n is left out: it was corrected by hand in Light, Bold. Asked for by its name, it keeps the corrections',
    'n is left out: a redraw would leave its live treatments in Light without their targets',
    'o is left out: a redraw would stop its live treatment t2 in Bold from drawing',
    'o is left out: a redraw would stop its live treatments t2, t3 in Bold from drawing',
    'v is left out: a redraw would draw over its intermediate or smart layers (Light {500})',
    'n in Bold: width 740 to 680, sidebearings 80 80 to 50 50',
    'n in Light {500}: sidebearings 50 -20.3 to 60 10',
    'o in Light: width 600 to 612.5',
    'o in Bold: sidebearings none none to 0 5',
  ]);
  // A glyph and a master that got other names; another glyph with the old name is not taken for it.
  await runCommand(s, 'edit renameGlyph glyph=n to=eng');
  await runCommand(s, 'edit createGlyph glyph=n');
  await runCommand(s, 'edit setMaster master=Bold name=Black');
  const now = lines(s.font, shown);
  assert.equal(now[4], 'eng is left out: it was corrected by hand in Light, Black. Asked for by its name, it keeps the corrections');
  assert.equal(now[9], 'eng in Black: width 740 to 680, sidebearings 80 80 to 50 50');
  assert.deepEqual(lines(s.font, {}), []);
  assert.deepEqual(proposalLines(s.font, { before: {}, after: {} }), [], 'a proposal that is no redraw');
  await runCommand(s, 'edit deleteGlyph glyph=v');
  assert.equal(lines(s.font, shown)[3], 'v keeps the corrections made by hand', 'a glyph that is gone has the name it had');
  // After what the proposal changes in the font itself.
  const fields = [{ key: 'familyName', before: 'A', after: 'B' }];
  assert.deepEqual(proposalLines(s.font, { fields, before: {}, after: {}, redraw: { shown: { corrected: [{ ...O, corrections: 'kept' }], respaced: [], leftOut: [] } } }).slice(1), ['o keeps the corrections made by hand']);
});

test('the layers a redraw spaced again are kept by id, with their numbers as they are', async () => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  await runCommand(s, 'draw H');
  await runCommand(s, 'edit setSidebearings left=80 right=80 --glyph H --master Bold');
  const from = s.font;
  await runCommand(s, 'system redraw H');
  assert.deepEqual(respacedIn(from, s.font, ['H', 'n', 'gone']), [{ glyph: s.font.glyphs.H.id, name: 'H', layer: 'm-bold', before: { width: 740, left: 80, right: 80 }, after: { width: 680, left: 50, right: 50 } }]);
  // Under a tenth of a unit nothing would show, so it is no change; a glyph made or deleted has none.
  const at = (/** @type {number} */ width) => ({ ...from, glyphs: { ...from.glyphs, H: { ...from.glyphs.H, layers: { ...from.glyphs.H.layers, 'm-bold': { ...from.glyphs.H.layers['m-bold'], width } } } } });
  assert.deepEqual(respacedIn(from, at(740.04), ['H']), []);
  assert.equal(respacedIn(from, at(740.3125), ['H'])[0].after.width, 740.3125, 'not as the line prints it');
  const { H: _gone, ...rest } = from.glyphs;
  assert.deepEqual([respacedIn({ ...from, glyphs: rest }, from, ['H']), respacedIn(from, { ...from, glyphs: rest }, ['H'])], [[], []]);
});
