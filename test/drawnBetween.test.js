// Drawing a letter again reaches its intermediate and smart layers (#1206; docs/design/glyph-creation.md, 28 December 2026):
// an intermediate layer comes out as the masters blend there, and a smart layer is spaced as its master.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { glyphAt } from '../src/core/interpolate.js';
import { designAxes } from '../src/store/ufo.js';
import { layerMetrics, everyLayer } from '../src/core/model.js';
import { registry } from '../src/kernel/index.js';
import { replayScript, readScriptHeader, BETWEEN_MARK, BETWEEN_FORMAT } from '../src/agent/scriptFile.js';
/** @import { Font, Glyph, Layer } from '../src/core/types.js' */

/** @param {{ enabled: boolean, grid: number }} [rounding] */
function start(rounding = { enabled: true, grid: 1 }) {
  const f = /** @type {Font} */ (createSampleFont());
  return createSession({ font: { ...f, settings: { ...f.settings, font: { ...f.settings?.font, rounding } } }, glyph: 'n' });
}
const add = (/** @type {string} */ glyph, /** @type {number} */ wght, master = 'Light') => `edit [{"op":"addIntermediate","args":{"glyph":"${glyph}","master":"${master}","location":{"wght":${wght}}}}] -- Between`;
const placed = (/** @type {Layer | undefined} */ l) => l && [l.width, l.paths.map((p) => p.points.map((q) => [q.x, q.y, q.kind])), (l.anchors ?? []).map((a) => [a.name, a.x, a.y])];
const REDO = ['draw H --replace', 'system redraw H --fresh'];

for (const redo of REDO) for (const rounding of [{ enabled: true, grid: 1 }, { enabled: true, grid: 10 }, { enabled: false, grid: 1 }]) {
  test(`${redo}: an intermediate layer is the blend of the masters, rounding ${rounding.enabled ? rounding.grid : 'off'}`, async () => {
    const s = start(rounding);
    const run = async (/** @type {string[]} */ ...lines) => { let r; for (const l of lines) r = await runCommand(s, l); return r; };
    await run('draw H', add('H', 500), add('n', 500), add('H', 600, 'Bold'), add('o', 400), 'edit setIntermediate id=i1 name=Middle');
    for (const id of ['m-light~i1', 'm-bold~i2']) s.tools.edit([{ op: 'setWidth', glyph: 'H', master: id, args: { width: 900 } }, { op: 'setSidebearings', glyph: 'H', master: id, args: { left: 200 } }], { why: 'By hand', allMasters: false });
    await run('edit addAnchor name=top x=300 y=700 --glyph H', 'system set stem=50 sbStraight=61 --case upper --master Light');
    const was = s.font, other = JSON.stringify(s.font.glyphs.n);
    const r = await run(redo);
    const g = /** @type {Glyph} */ (s.font.glyphs.H);
    for (const [id, wght] of /** @type {const} */ ([['i1', 500], ['i2', 600]])) {
      const { intermediates: _own, ...alone } = g;
      const want = glyphAt({ ...s.font, glyphs: { ...s.font.glyphs, H: alone } }, 'H', { wght }, { axes: designAxes(s.font) }).layer;
      const got = placed(g.intermediates?.[id]), blend = placed(want);
      assert.ok(got && blend);
      assert.deepEqual(JSON.parse(JSON.stringify(got), near), JSON.parse(JSON.stringify(blend), near), id);
    }
    // The same layers, by id, name and point ids; nothing of another glyph; and it is said.
    assert.deepEqual(s.font.designspace?.intermediates, was.designspace?.intermediates);
    assert.deepEqual(g.intermediates?.i1.paths.map((p) => p.points.map((q) => q.id)), g.layers['m-light'].paths.map((p) => p.points.map((q) => q.id)));
    assert.deepEqual(Object.keys(g.intermediates ?? {}), ['i1', 'i2'], 'none that only another glyph has');
    assert.equal(g.intermediates?.i2.masterId, 'm-bold');
    assert.equal(JSON.stringify(s.font.glyphs.n), other);
    assert.deepEqual(r.warnings.filter((/** @type {string} */ w) => w.startsWith('intermediateRedrawn')).length, 2, String(r.warnings));
    await runCommand(s, 'undo');
    assert.equal(JSON.stringify(s.font.glyphs.H), JSON.stringify(was.glyphs.H));
  });
}

test('a smart layer of a letter drawn again is spaced as its master, and its anchors go with the letter\'s left edge', async () => {
  for (const redo of REDO) for (const grid of [1, 10]) {
    const s = start({ enabled: true, grid });
    const by = (/** @type {string} */ op, /** @type {object} */ args) => ({ op, glyph: 'H', args: { glyph: 'H', ...args } });
    await runCommand(s, 'draw H');
    s.tools.edit([by('addGlyphAxis', { name: 'Fat', min: 0, max: 200 }), by('addSmartLayer', { location: { Fat: 0 } }), by('addSmartLayer', { location: { Fat: 50 } })], { why: 'Smart' });
    const layers = () => { const g = /** @type {Glyph} */ (s.font.glyphs.H); return Object.fromEntries(everyLayer(g)); };
    s.tools.edit(Object.keys(layers()).map((master) => ({ op: 'addAnchor', glyph: 'H', master, allMasters: false, args: { name: 'top', x: 300, y: 700 } })), { why: 'Anchors' });
    await runCommand(s, 'system set stem=50 sbStraight=60 --case upper --master Light');
    const was = Object.fromEntries(Object.entries(layers()).map(([t, l]) => [t, Number(layerMetrics(l, s.font).left)]));
    await runCommand(s, redo);
    const now = layers();
    assert.equal(Object.keys(now).length, 6);
    for (const [target, layer] of Object.entries(now)) {
      const [a, b] = [layer, now[target.split('~')[0]]].map((l) => layerMetrics(l, s.font));
      // The masters are rounded when the edit lands, and a smart layer is not.
      for (const k of /** @type {const} */ (['width', 'left', 'right'])) assert.ok(Math.abs(Number(a[k]) - Number(b[k])) <= grid / 2, `${redo}, ${grid}: ${target} ${k} ${a[k]}, ${b[k]}`);
      assert.equal(layer.anchors?.[0].x, 300 + Number(a.left) - was[target], `${redo}, ${grid}: the anchor in ${target}`);
    }
  }
});

test('a letter that is drawn over is drawn, also where its layer cannot be the blend', async () => {
  // A master made at the layer's place, which is how a layer becomes a master.
  for (const redo of REDO) {
    const s = start();
    for (const line of ['draw H', add('H', 500), 'edit addMaster name=Regular location.wght=500 copy=interpolate', redo]) await runCommand(s, line);
    const g = /** @type {Glyph} */ (s.font.glyphs.H), regular = s.font.masters.find((/** @type {{ name: string }} */ m) => m.name === 'Regular');
    assert.equal(g.intermediates?.i1.width, g.layers[regular.id].width, redo);
  }
  // Two masters at one place, so nothing blends.
  const t = start();
  for (const line of ['draw H', add('H', 500)]) await runCommand(t, line);
  const twice = createSession({ font: { ...t.font, masters: t.font.masters.map((/** @type {object} */ m) => ({ ...m, location: { wght: 300 } })) }, glyph: 'H' });
  assert.match(String((await runCommand(twice, 'draw H --replace')).warnings), /drawn again as Light, since the masters do not blend there/);
  assert.equal(twice.font.glyphs.H.intermediates?.i1.width, twice.font.glyphs.H.layers['m-light'].width);
  // Masters that do not blend: the layer takes its own master's drawing, and says so; asked for without orMaster it is refused.
  const s = start(), blend = (/** @type {object} */ more) => s.tools.edit([{ op: 'setIntermediate', args: { id: 'i1', blend: 'n', ...more } }], { why: 'Again' });
  await runCommand(s, add('n', 500));
  s.tools.edit([{ op: 'deletePath', glyph: 'n', master: 'm-bold', args: { path: 'p1' } }], { why: 'Uneven', allMasters: false });
  assert.throws(() => blend({}), /n can't be blended at \{500\} \(.+\); use orMaster true to draw the layer as Light/);
  assert.throws(() => blend({ blend: undefined, orMaster: true }), /orMaster goes with blend/);
  assert.match(String(blend({ orMaster: true }).warnings), /drawn again as Light, since the masters do not blend there/);
  assert.equal(s.font.glyphs.n.intermediates?.i1.width, s.font.glyphs.n.layers['m-light'].width);
});

test('setIntermediate with blend draws the one layer again, where it then is, and leaves the list alone', async () => {
  const s = start(), i1 = () => /** @type {Layer} */ (s.font.glyphs.n.intermediates?.i1);
  const blend = (/** @type {object} */ more) => s.tools.edit([{ op: 'setIntermediate', args: { id: 'i1', blend: 'n', ...more } }], { why: 'Again' });
  for (const g of ['n', 'o']) await runCommand(s, add(g, 500));
  const was = JSON.stringify(i1()), list = s.font.designspace, o = JSON.stringify(s.font.glyphs.o);
  s.tools.edit([{ op: 'setWidth', glyph: 'n', master: 'm-light~i1', args: { width: 900 } }], { why: 'By hand', allMasters: false });
  blend({});
  assert.equal(JSON.stringify(i1()), was);
  assert.equal(s.font.designspace, list);
  blend({ location: { wght: 400 } });
  const [light, bold] = ['m-light', 'm-bold'].map((id) => s.font.glyphs.n.layers[id].width);
  assert.equal(i1().width, light + (bold - light) / 4);
  assert.equal(JSON.stringify(s.font.glyphs.o), o);
  assert.throws(() => blend({ blend: 'v' }), /v has no layer in the intermediate/);
});

test('the layer has the anchors that all masters have', async () => {
  for (const [only, own] of [['m-light', 'Light'], ['m-bold', 'Light'], ['m-light', 'Bold'], ['m-bold', 'Bold']]) {
    const s = start();
    for (const line of ['draw H', add('H', 500, own), 'edit addAnchor name=top x=300 y=700 --glyph H --all-masters']) await runCommand(s, line);
    s.tools.edit([only, `${own === 'Light' ? 'm-light' : 'm-bold'}~i1`].map((master, i) => ({ op: 'addAnchor', glyph: 'H', master, allMasters: false, args: { name: ['bottom', 'side'][i], x: 100, y: 0 } })), { why: 'Uneven' });
    await runCommand(s, 'draw H --replace');
    assert.deepEqual(s.font.glyphs.H.intermediates?.i1.anchors?.map((/** @type {{ name: string }} */ a) => a.name), ['top'], `${only} ${own}`);
    const t = start();
    for (const line of ['draw H', add('H', 500, own)]) await runCommand(t, line);
    t.tools.edit([{ op: 'addAnchor', glyph: 'H', master: only, allMasters: false, args: { name: 'bottom', x: 100, y: 0 } }], { why: 'One' });
    await runCommand(t, 'draw H --replace');
    assert.deepEqual(t.font.glyphs.H.intermediates?.i1.anchors ?? [], [], `alone: ${only} ${own}`);
  }
});

test('a held drawing finishes the layer where it is when it is accepted, and makes none', async () => {
  const s = start();
  const run = (/** @type {string} */ line) => runCommand(s, line);
  await run('draw H'); await run(add('H', 500)); await run(add('n', 500));
  const held = (await run('draw H --replace --propose')).proposal;
  await run('edit setIntermediate id=i1 location.wght=400');
  await run(`accept ${held}`);
  const g = /** @type {Glyph} */ (s.font.glyphs.H), [light, bold] = ['m-light', 'm-bold'].map((id) => g.layers[id].width);
  assert.deepEqual(Object.keys(g.intermediates ?? {}), ['i1']);
  assert.equal(g.intermediates?.i1.width, light + (bold - light) / 4);
  // The layer is gone by then: the drawing is stale, as it is where a layer was added, and nothing brings the layer back.
  const next = (await run('draw H --replace --propose')).proposal;
  await run('edit deleteIntermediate id=i1 glyph=H');
  const last = s.font, r = await run(`accept ${next}`);
  assert.deepEqual([r.accepted, r.stale], [[], ['H']]);
  assert.equal(s.font.glyphs.H, last.glyphs.H);
  assert.equal(s.font.designspace?.intermediates.length, 1);
  // The same for a smart layer.
  s.tools.edit([{ op: 'addGlyphAxis', args: { glyph: 'H', name: 'Fat', min: 0, max: 200 } }, { op: 'addSmartLayer', args: { glyph: 'H', location: { Fat: 0 } } }], { why: 'Smart' });
  const smart = (await run('draw H --replace --propose')).proposal;
  s.tools.edit([{ op: 'deleteSmartLayer', args: { glyph: 'H', id: 's1' } }], { why: 'Gone' });
  assert.deepEqual((await run(`accept ${smart}`)).stale, ['H']);
});

test('a script from before those layers were finished gives the font it gave, and a new one says that they were', async () => {
  const mend = 'edit [{"op":"moveNodes","glyph":"H","master":"m-light~i1","allMasters":false,"args":{"ids":["n17","n18"],"dx":65,"dy":0}}] -- Mended';
  const replay = async (/** @type {string} */ text) => {
    const t = start();
    const { failures } = await replayScript(text, { registry, run: (/** @type {string} */ line, /** @type {object} */ opts) => runCommand(t, line, { record: false, ...opts }) });
    assert.deepEqual(failures, []);
    return /** @type {Glyph} */ (t.font.glyphs.H);
  };
  for (const redo of REDO) {
    const s = start();
    for (const line of ['draw H', add('H', 500), redo, mend, 'draw H --replace --plan']) await runCommand(s, line);
    const { text, committed } = /** @type {{ text: string, committed: string }} */ (await s.scriptFile({}));
    for (const file of [text, committed]) assert.equal(file.split('\n').filter((l) => l === BETWEEN_MARK).length, 1);
    assert.equal(readScriptHeader(text)?.format, BETWEEN_FORMAT);
    assert.deepEqual((await replay(text)).intermediates, s.font.glyphs.H.intermediates);
    // Without the line the strokes stay at the origin, as they were left then, and the line after it moves them from there.
    const old = await replay(text.replace(`${BETWEEN_MARK}\n`, '')), stem = old.intermediates?.i1.paths[0].points.map((p) => p.x) ?? [];
    assert.deepEqual([Math.min(...stem), Math.max(...stem)], [0, 105]);
    assert.deepEqual(old.layers, s.font.glyphs.H.layers);
    // Another comment between the line and its act ends it.
    assert.deepEqual((await replay(text.replace(BETWEEN_MARK, `${BETWEEN_MARK}\n# a note`))).intermediates, old.intermediates);
  }
  // The line is for the one act after it: a draw without it, from an older part of the script, leaves the layer.
  const two = start();
  for (const line of ['draw H', add('H', 500), 'draw H --replace -- First', 'draw H --replace -- Second']) await runCommand(two, line);
  const parts = (await two.scriptFile({})).text.split(`${BETWEEN_MARK}\n`);
  assert.equal(parts.length, 3);
  const mixed = await replay(`${parts[0]}${BETWEEN_MARK}\n${parts[1]}${parts[2]}`);
  assert.equal(Math.min(...(mixed.intermediates?.i1.paths[0].points.map((p) => p.x) ?? [])), 0);
  // A letter with its masters alone needs no line.
  const plain = start();
  for (const line of ['draw H', 'draw H --replace']) await runCommand(plain, line);
  assert.ok(!(await plain.scriptFile({})).text.includes(BETWEEN_MARK));
});

/** Coordinates to thousandths, as a layer added there has them. @param {string} _k @param {unknown} v */
function near(_k, v) { return typeof v === 'number' ? Math.round(v * 1000) / 1000 : v; }
