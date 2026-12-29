// The two ways a glyph is blended (#1215): the font blend, which interpolate shows and an export builds, as fontmake does, and the
// edit blend, which the operations wrote until #1218 and an older script still gets (test/blendOlder.test.js). The font blend is held to static fonts of fontmake 3.12.2 (`static` in
// test/fixtures/export/expected-variable.json, written by scripts/make-variable-fixture.py); the edit blend to the
// numbers the operations gave at 658baa5c, before there were two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readSources, designAxes } from '../src/store/ufo.js';
import { componentsAt, glyphAt } from '../src/core/interpolate.js';
import { layerBounds, makeLayer } from '../src/core/model.js';
import { resolveExportTarget } from '../src/export/sources.js';
import { compileFonts } from '../src/export/compile.js';
import { compileVariable } from '../src/export/variable.js';
import { createSession } from '../src/agent/session.js';
import { registry } from '../src/kernel/index.js';
import { runStepsOnFont } from '../src/core/compose.js';
import { handleTask } from '../src/workers/tasks.js';
import { designspacePreview } from '../src/agent/designspacePreview.js';
import { shaper } from './support/harfbuzz.js';
import { compileVariableFonts } from '../src/export/variableFonts.js';
import { endsShort, SHORT } from './support/variableFont.js';
/** @import { Layer } from '../src/core/types.js' */

const FIXTURE = fileURLToPath(new URL('./fixtures/export/', import.meta.url));
const tree = new Map(readdirSync(FIXTURE, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => [`src/${join(e.parentPath, e.name).slice(FIXTURE.length)}`, new Uint8Array(readFileSync(join(e.parentPath, e.name)))]));
const EXPECTED = JSON.parse(readFileSync(join(FIXTURE, 'expected-variable.json'), 'utf8'));
const fixtureFont = () => readSources(tree, 'src/Exp.designspace').font;
const DESIGN = /** @type {Record<number, number>} */ ({ 400: 80, 600: 140, 750: 170, 900: 200, 950: 220, 1000: 240 });

/** Advance and bounds. @param {Layer | undefined} layer @returns {number[]} */
const sizeOf = (layer) => { assert.ok(layer); const b = layerBounds(layer); assert.ok(b); return [layer.width, b.xMin, b.yMin, b.xMax, b.yMax]; };
/** @param {number[]} a @param {number[]} b @param {number} within @param {string} what */
const alike = (a, b, within, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= within, `${what}: ${a} is not ${b}`));

for (const which of Object.keys(SHORT)) test(`a glyph that a master lacks is blended as fontmake's instances have it, shown and exported alike: ${which}`, async () => {
  const font = endsShort(fixtureFont(), which), axes = designAxes(font), s = createSession({ font: structuredClone(font), glyph: 'O' });
  const pooled = createSession({ font: structuredClone(font), glyph: 'O', pool: /** @type {any} */ ({ size: 1, run: async (/** @type {any} */ task) => handleTask(structuredClone(task)) }) });
  for (const want of EXPECTED.static[which]) {
    const location = { wght: DESIGN[want.location.wght], wdth: want.location.wdth }, where = JSON.stringify(want.location);
    const r = resolveExportTarget(font, { kind: 'instance', location });
    assert.deepEqual(r.problems, [], where);
    for (const g of ['O', 'H']) {
      const shown = sizeOf(glyphAt(font, g, location, { axes }).layer);
      alike(shown, want[g], 1.01, `${g} ${where} by fontmake`); // fontmake rounds each point
      alike(sizeOf(r.layers[g]), shown, 1e-6, `${g} ${where} exported`);
      for (const x of [s, pooled]) {
        const [place] = (await x.tools.interpolate(g, { at: want.location })).places;
        alike([place.width, place.bounds.xMin, place.bounds.yMin, place.bounds.xMax, place.bounds.yMax], shown, 0.01, `${g} ${where} by interpolate`);
      }
    }
  }
});

/** @param {number} x @param {number} w */
const box = (x, w) => ({ closed: true, points: [[x, 0], [x + w, 0], [x + w, 500], [x, 500]] });
const metrics = { ascender: 750, capHeight: 700, xHeight: 500, baseline: 0, descender: -250 };
/**
 * Light 300 (default), Semi 500 and Bold 700 on an axis to 900. o has no Bold; c places o, and both c and h have an intermediate
 * layer: c's at 600, between o's last drawing and the last master, and h's at 800, past it.
 * @returns {any}
 */
function shortFont() {
  const widths = /** @type {Record<string, number>} */ ({ Light: 60, Semi: 100, Bold: 160 });
  const at = (/** @type {string} */ name, /** @type {string[]} */ ids) => Object.fromEntries(ids.map((id) => [id, makeLayer(name, id, 400 + widths[id], [box(50, widths[id])])]));
  const placed = (/** @type {string} */ id, /** @type {number} */ dx) => ({ ...makeLayer('c', id, 500 + dx, []), components: [{ id: 'c1', base: 'o', transform: [1, 0, 0, 1, dx, 0] }] });
  const all = ['Light', 'Semi', 'Bold'];
  return {
    familyName: 'Short', unitsPerEm: 1000, rev: 0, defaultMaster: 'Light',
    masters: [['Light', 300], ['Semi', 500], ['Bold', 700]].map(([id, wght]) => ({ id, name: id, location: { wght }, metrics: { ...metrics } })),
    designspace: {
      axes: [{ id: 'axis1', tag: 'wght', name: 'Weight', minimum: 300, default: 300, maximum: 900, inner: '' }], instances: [], extra: [], extraSources: [],
      intermediates: [{ id: 'i1', name: '{600}', master: 'Semi', location: { wght: 600 } }, { id: 'i2', name: '{800}', master: 'Bold', location: { wght: 800 } }],
    },
    glyphs: {
      h: { name: 'h', unicodes: [0x68], layers: at('h', all), intermediates: { i2: makeLayer('h', 'Bold', 700, [box(50, 300)]) } },
      o: { name: 'o', unicodes: [0x6f], layers: at('o', ['Light', 'Semi']) },
      n: { name: 'n', unicodes: [0x6e], layers: at('n', all) },
      c: { name: 'c', unicodes: [0x63], layers: Object.fromEntries(all.map((id, i) => [id, placed(id, i * 10)])), intermediates: { i1: placed('Semi', 15) } },
    },
  };
}
const xs = (/** @type {Layer | undefined} */ layer) => (layer?.paths ?? []).flatMap((p) => [p.points[0].x, p.points[1].x]).map((x) => Math.round(x * 1000) / 1000);

test('asked for the older way, the operations give what they gave past the last drawing and where a master lacks it', () => {
  const out = /** @type {Record<string, any>} */ ({});
  const run = (/** @type {string} */ what, /** @type {any[]} */ steps, /** @type {(f: any) => any} */ read) => {
    try { out[what] = read(runStepsOnFont(registry, shortFont(), 'Light', steps, { defaultGlyph: 'o', allMasters: true, blend: 'older' }).font); } catch (err) { out[what] = /** @type {Error} */ (err).message.split('\n')[0]; }
  };
  const between = (/** @type {string} */ g) => (/** @type {any} */ f) => Object.values(f.glyphs[g].intermediates ?? {}).map((l) => [l.width, xs(l)]);
  for (const wght of [600, 700, 800, 900]) {
    run(`addMaster ${wght}`, [{ op: 'addMaster', args: { name: 'New', id: 'New', location: { wght: wght === 700 ? 650 : wght }, copy: 'interpolate' } }], (f) => ['h', 'o', 'n'].map((g) => [f.glyphs[g].layers.New?.width, xs(f.glyphs[g].layers.New)]));
    for (const g of ['o', 'n']) run(`addIntermediate ${g} ${wght}`, [{ op: 'addIntermediate', args: { glyph: g, master: 'Semi', location: { wght } } }], between(g));
  }
  run('addIntermediate h 850', [{ op: 'addIntermediate', args: { glyph: 'h', master: 'Bold', location: { wght: 850 } } }], between('h'));
  for (const orMaster of [false, true]) run(`setIntermediate blend, orMaster ${orMaster}`, [
    { op: 'addIntermediate', args: { glyph: 'o', master: 'Semi', location: { wght: 600 }, copy: 'master' } },
    { op: 'setIntermediate', args: { id: 'i1', blend: 'o', orMaster } },
  ], between('o'));
  run('decomposeComponents c~i1', [{ op: 'decomposeComponents', glyph: 'c', master: 'Semi~i1', args: {} }], between('c'));
  run('addComponent useWidth c~i1', [{ op: 'addComponent', glyph: 'c', master: 'Semi~i1', args: { base: 'o', useWidth: true } }], (f) => f.glyphs.c.intermediates.i1.width);
  run('addMissingAnchors c~i1', [{ op: 'addMissingAnchors', glyph: 'c', master: 'Semi~i1', args: {} }], (f) => (f.glyphs.c.intermediates.i1.anchors ?? []).map((/** @type {any} */ a) => [a.name, a.x, a.y]));
  run('setSidebearings c~i1', [{ op: 'setSidebearings', glyph: 'c', master: 'Semi~i1', args: { left: 20 } }], (f) => [f.glyphs.c.intermediates.i1.width, f.glyphs.c.intermediates.i1.components[0].transform]);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), EDIT_BLEND);
});

test('the proof heights an edit waits for are measured in the edit blend, and an operation takes the way of its run', () => {
  // o is 500 high in Light, 700 in Semi and missing in Bold. Tall moves past Bold: 500 high in the edit blend, 550 in the font blend, and Medium is 520.
  const before = shortFont();
  Object.assign(before.designspace.axes[0], { tag: 'HGHT', name: 'Height' });
  for (const m of before.masters) m.location = { HGHT: m.location.wght };
  before.designspace.intermediates = [];
  before.glyphs = { o: before.glyphs.o };
  for (const p of before.glyphs.o.layers.Semi.paths[0].points) if (p.y === 500) p.y = 700;
  before.designspace.instances = [['Medium', 320], ['Tall', 400]].map(([styleName, user], i) => ({ id: `inst${i}`, styleName, location: { HGHT: { user } } }));
  const after = structuredClone(before);
  after.designspace.instances[1].location.HGHT.user = 800;
  assert.match(designspacePreview(before, after, 'o')?.held.join('\n') ?? '', /^Tall .* measures 500 on o, shorter than Medium .* at 520/);
  // A call with no way gets the font blend, so in src/ops each one takes its run's, or the other to compare the two.
  const ops = fileURLToPath(new URL('../src/ops/', import.meta.url));
  const calls = readdirSync(ops).filter((f) => f.endsWith('.js')).flatMap((f) => readFileSync(join(ops, f), 'utf8').split('\n').filter((l) => /\b(glyphAt|sourcesAt|weightedSources|mastersAt|designModel)\(/.test(l)));
  assert.equal(calls.length, 6);
  for (const l of calls) assert.match(l, /, (way|wayOf\(ctx\.env\)|way === 'font' \? 'edit' : 'font')\)/);
});

test('a static font names a glyph that a master lacks, a caller that wants whole fonts gets none, and one past the last master says so', async () => {
  const font = shortFont();
  font.designspace.instances = [['Mid', 600], ['Far', 800], ['End', 900], ['Low', 400]].map(([styleName, user], i) => ({ id: `inst${i}`, styleName, location: { wght: { user } } }));
  const build = (/** @type {string} */ only, whole = false) => compileFonts(font, { format: 'otf', only, whole, keepOverlaps: true });
  const said = async (/** @type {string} */ only) => (await build(only)).notes.filter((n) => n.startsWith(only));
  assert.deepEqual(await said('Mid'), ['Mid: 1 glyph has no drawing in a master this place draws from: o (Bold), so it is blended from the masters that do, as fontmake builds it. Draw it there too.']);
  assert.match((await said('Far'))[1], /^Far sits past the last master on wght, where every glyph goes back to what it is at the default of the axis, reached at the end of it, .*, except one with an intermediate layer further out\. Draw a master at the end, or end the axis at the last one\.$/);
  assert.match((await said('End')).join(), /^End sits past the last master on wght/, 'at the end every glyph is Light again, so no drawing of o is wanted');
  assert.deepEqual(await said('Low'), []);
  const strict = await build('Mid', true);
  assert.deepEqual([strict.fonts.length, strict.failed], [0, [{ font: 'Mid', reason: 'Mid: 1 glyph has no drawing in a master this place draws from: o (Bold). Draw it there' }]]);
  assert.match((await build('Far', true)).failed[0].reason, /o \(Bold\)/, 'past the last master too');
  assert.equal((await build('Low', true)).failed.length, 0);
  // An italic made from such an instance is built, says the same under its own name, and is refused where a whole font is wanted.
  font.settings = { ...font.settings, font: { ...font.settings?.font, derivedStyles: { 'instance:Mid': { angle: 9 } } } };
  const italic = await build('Mid Italic');
  assert.deepEqual([italic.failed, italic.fonts.map((f) => f.fileName)], [[], ['Short-MidItalic.otf']]);
  assert.deepEqual(italic.notes.filter((n) => /o \(Bold\)/.test(n)).map((n) => n.split(':')[0]), ['Mid Italic']);
  assert.match((await build('Mid Italic', true)).failed.map((f) => f.reason).join(), /^Mid Italic: 1 glyph has no drawing .*o \(Bold\)\. Draw it there$/);
  // Where the default master lacks the glyph there is nothing to go back to: refused, as before.
  const none = shortFont();
  none.glyphs.o.layers = { Semi: none.glyphs.o.layers.Semi };
  assert.equal(glyphAt(none, 'o', { wght: 400 }, { axes: designAxes(none) }).problem, 'missing in a master this location needs');
});

test('a composite with an intermediate layer is shown as an instance has it, and where a master lacks its base', async () => {
  const font = shortFont(), s = createSession({ font: structuredClone(font), glyph: 'c' });
  for (const wght of [550, 600, 650, 700, 800]) {
    const r = resolveExportTarget(font, { kind: 'instance', location: { wght } });
    assert.deepEqual(r.problems, []);
    const [dx] = [r.layers.c.components?.[0].transform[4] ?? 0], [x0, x1] = xs(r.layers.o);
    const [place] = (await s.tools.interpolate('c', { at: { wght } })).places;
    alike([place.width, place.bounds.xMin, place.bounds.xMax], [r.layers.c.width, x0 + dx, x1 + dx], 0.5, `c at ${wght}`);
  }
});

test('the two blends of one composite layer do not take each other\'s answer from the cache', () => {
  const font = shortFont(), base = (/** @type {'font' | 'edit'} */ way) => { const v = componentsAt(font, 'Semi~i1', font.glyphs.c.intermediates.i1, way); return [v.problems.length, xs(v.font.glyphs.o.layers.Semi)]; };
  for (const _ of [1, 2]) {
    assert.deepEqual(base('edit'), [1, [50, 150]], 'kept as Semi has it, since Bold lacks o');
    assert.deepEqual(base('font'), [0, [50, 140]], 'a quarter of the way back to Light at 600');
  }
});

test('a glyph with an intermediate layer that a master lacks is blended from what it has, and a layer at that master counts as its drawing', () => {
  const font = shortFont();
  delete font.glyphs.h.layers.Bold; // left: 60 wide at 300, 100 at 500 and 300 at 800
  const at = (/** @type {number} */ wght) => { const r = resolveExportTarget(font, { kind: 'instance', location: { wght } }); return [r.problems, r.layers.h?.width, r.lacking?.find((l) => l.glyph === 'h')?.masters]; };
  assert.deepEqual(at(650), [[], 600, ['Bold']], 'halfway between its drawings at 500 and 800');
  assert.deepEqual(at(800), [[], 700, undefined], 'on its own drawing no master is wanted');
  font.designspace.intermediates[1].location.wght = 700;
  assert.deepEqual(at(650).slice(1), [650, undefined], 'the layer stands where Bold does');
});

test('a line of text has the kerning of the masters, less and less past the last one', async () => {
  const font = shortFont();
  font.masters[1].kerning = { n: { n: -40 } };
  font.masters[2].kerning = { n: { n: -80 } };
  const s = createSession({ font, glyph: 'n' });
  const { places } = await s.tools.interpolate(undefined, { text: 'nn', at: [600, 700, 800, 900].map((wght) => ({ wght })) });
  assert.deepEqual(places.map((/** @type {any} */ p) => p.kerning[0]?.value ?? 0), [-60, -80, -40, 0]);
});

test('a static font has the kerning and metrics of the font blend past the last master, and past means on the side away from the default', () => {
  const font = shortFont(), at = (/** @type {number} */ wght) => resolveExportTarget(font, { kind: 'instance', location: { wght } });
  font.masters[2].kerning = { n: { n: -80 } };
  font.masters[2].metrics = { ...metrics, xHeight: 600 };
  assert.deepEqual([700, 800, 900].map((w) => [[...at(w).kerning.values()].map(Math.round), Math.round(at(w).metrics.xHeight)]), [[[-80], 600], [[-40], 550], [[], 500]]);
  font.designspace.axes[0].minimum = 100;
  assert.deepEqual(at(200).past, [], 'below the first master, which is the default, every glyph stays as it is');
  // The default on Bold, so the axis has a side below: Light is its last master there, and nothing is past Bold.
  font.designspace.axes[0].default = 700;
  font.defaultMaster = 'Bold';
  assert.deepEqual([200, 300, 500, 700, 800].map((w) => at(w).past), [['wght'], [], [], [], []]);
});

test('a worker blends from the default master wherever it stands in the list', async () => {
  const font = shortFont();
  font.masters.reverse(); // Bold, which has no o, comes first
  const place = async (/** @type {any} */ pool) => (await createSession({ font: structuredClone(font), glyph: 'o', ...(pool && { pool }) }).tools.interpolate('o', { at: { wght: 600 } })).places[0];
  const [here, there] = [await place(null), await place({ size: 1, run: async (/** @type {any} */ task) => handleTask(structuredClone(task)) })];
  assert.deepEqual([there.width, there.bounds, there.weights], [here.width, here.bounds, here.weights]);
  assert.equal(here.problem, undefined);
});

test('a base that cannot be blended at a master is no problem of the master, only of an intermediate layer', () => {
  const font = shortFont(), problems = (/** @type {string} */ target, /** @type {Layer} */ layer) => componentsAt(font, target, layer, 'font').problems.length;
  font.glyphs.o.layers = { Semi: font.glyphs.o.layers.Semi }; // not in the default master, so there is no blend
  assert.deepEqual([problems('Bold', font.glyphs.c.layers.Bold), problems('Semi~i1', font.glyphs.c.intermediates.i1)], [0, 1]);
});

test('a variable font cut off where no master stands goes back to the default by its own end, and says so', async () => {
  const font = shortFont();
  font.designspace.extra = ['<variable-fonts><variable-font name="Cut"><axis-subsets><axis-subset name="Weight" usermaximum="600"/></axis-subsets></variable-font></variable-fonts>'];
  const r = await compileVariableFonts(font);
  assert.deepEqual(r.failed, []);
  const wide = (/** @type {number} */ wght) => shaper(r.fonts[0].bytes, { wght }).shape('n')[0].xAdvance;
  assert.deepEqual([wide(300), wide(500), wide(550), wide(600)], [460, 500, 480, 460]);
  assert.match(r.notes.join('\n'), /No master stands at the end of the axis wght/);
});

test('a rule swap and the variable font take such a glyph, and a path of one that collapses at an instance stops the variable font', async () => {
  const font = shortFont();
  font.designspace.instances = [{ id: 'inst1', styleName: 'Far', location: { wght: { user: 600 } } }];
  const swapping = { ...font, designspace: { ...font.designspace, extra: ['<rules><rule name="R"><conditionset><condition name="Weight" minimum="550"/></conditionset><sub name="n" with="o"/></rule></rules>'] } };
  const plain = resolveExportTarget(font, { kind: 'instance', location: { wght: 600 } }), swapped = resolveExportTarget(swapping, { kind: 'instance', location: { wght: 600 } });
  assert.deepEqual(swapped.problems, []);
  assert.deepEqual(xs(swapped.layers.n), xs(plain.layers.o));
  const r = await compileVariable(font, {});
  assert.ok(r.notes.some((n) => n.includes('1 glyph is missing from some masters and varies only between the masters that have it: o (Bold).')), r.notes.join('\n'));
  // The path runs the other way round in Semi, so between it and Light it has no area.
  const turned = shortFont();
  turned.designspace.instances = [{ id: 'inst1', styleName: 'Near', location: { wght: { user: 400 } } }];
  turned.glyphs.o.layers.Semi.paths = structuredClone(turned.glyphs.o.layers.Light.paths);
  const pts = turned.glyphs.o.layers.Semi.paths[0].points, [a, b, c, d] = pts.map((/** @type {any} */ p) => ({ x: p.x, y: p.y }));
  [c, d, a, b].forEach((p, i) => Object.assign(pts[i], p));
  await assert.rejects(compileVariable(turned, {}), /collapse between the masters .*o Near/);
});

/** What the operations gave at 658baa5c. */
const EDIT_BLEND = {
  'addMaster 600': [[530, [50, 180]], [460, []], [530, [50, 180]]],
  'addIntermediate o 600': "addIntermediate: o is missing in a master this location needs; use copy \"master\" to start from Semi's drawing",
  'addIntermediate n 600': [[530, [50, 180]]],
  'addMaster 700': [[545, [50, 195]], [460, []], [545, [50, 195]]],
  'addIntermediate o 700': 'addIntermediate: {700} is where the master Bold sits; an intermediate layer goes between masters. Edit Bold itself',
  'addIntermediate n 700': 'addIntermediate: {700} is where the master Bold sits; an intermediate layer goes between masters. Edit Bold itself',
  'addMaster 800': [[700, [50, 350]], [460, [50, 110]], [460, [50, 110]]],
  'addIntermediate o 800': [[460, [50, 110]]],
  'addIntermediate n 800': [[460, [50, 110]]],
  'addMaster 900': [[460, [50, 110]], [460, [50, 110]], [460, [50, 110]]],
  'addIntermediate o 900': [[460, [50, 110]]],
  'addIntermediate n 900': [[460, [50, 110]]],
  'addIntermediate h 850': [[700, [50, 350]], [460, [50, 110]]],
  'setIntermediate blend, orMaster false': "setIntermediate: o can't be blended at {600} (a master has no layer of it); use orMaster true to draw the layer as Semi",
  'setIntermediate blend, orMaster true': [[500, [50, 150]]],
  'decomposeComponents c~i1': [[515, [65, 165]]],
  'addComponent useWidth c~i1': 'addComponent: o has no layer in this master',
  'addMissingAnchors c~i1': [['top', 115, 500], ['bottom', 115, 0]],
  'setSidebearings c~i1': [470, [1, 0, 0, 1, -30, 0]],
};
