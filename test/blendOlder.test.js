// A new layer is drawn as the font has it, and a script or a proposal saved before that keeps what it gave (#1218;
// docs/design/masters-and-axes.md, "Drawing a new layer as the font has it"). The fonts and the acts are in test/support/blendCases.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../src/agent/session.js';
import { runCommand, runToolLine } from '../src/agent/cli.js';
import { registry } from '../src/kernel/index.js';
import { replayScript, readScriptHeader, BLEND_MARK, NEWEST_FORMAT } from '../src/agent/scriptFile.js';
import { glyphAt } from '../src/core/interpolate.js';
import { designAxesOf } from '../src/core/designspace.js';
import { resolveExportTarget } from '../src/export/sources.js';
import { layerBounds } from '../src/core/model.js';
import { spacingModel } from '../src/ui/panels/spacingModel.js';
import { createMemoryFS } from '../src/store/fs.js';
import { FONTS, ACTS, STORIES, told, digestOf } from './support/blendCases.js';
import { setup } from './support/files.js';
/** @import { Font, Layer } from '../src/core/types.js' */

/** What each act left the font as, by digest, or why it was refused, run on commit 150407fa, before new layers were drawn as the font has them. @type {Record<string, Record<string, string>>} */
const BEFORE = {
  'a master lacks the glyph': {
    start: 'b4969ca9761f',
    'addMaster copy interpolate': 'ab37a73c2d34',
    addIntermediate: 'refused: addIntermediate: bar is missing in a master this location needs; use copy "master" to start from Medium\'s drawing',
    'setIntermediate blend': '19a15ca6e8c0',
    draw: 'refused: Glyph H has no layer for master m-bold',
    'system redraw': 'refused: Glyph H has no layer for master m-bold',
    setSidebearings: '96110a36798d',
    'addComponent useWidth': '64666e4b76b5',
    decomposeComponents: '4bad4ab0f60b',
    addMissingAnchors: 'f1646eff38fb',
  },
  'the axis runs past the last drawing': {
    start: '55eefff93bf4',
    'addMaster copy interpolate': '6264300873c8',
    addIntermediate: 'f2bc476337b5',
    'setIntermediate blend': '92e1cd8bff63',
    draw: 'dfef8afa9a96',
    'system redraw': 'b2236786a35c',
    setSidebearings: '1a92aa3295ae',
    'addComponent useWidth': 'ae9e7183c435',
    decomposeComponents: 'ec4a6f3c62f0',
    addMissingAnchors: '55d066075189',
  },
  'it does for the masters, and one glyph has a layer at its end': {
    start: '6e15d0abedb5',
    'addMaster copy interpolate': '08d73dba8c76',
    addIntermediate: '9db0dc544ebb',
    'setIntermediate blend': 'b3465fb5cc90',
    draw: '634b821e5842',
    'system redraw': 'e591e475151d',
    setSidebearings: 'f8aad8c8728f',
    'addComponent useWidth': '27552b8d4ebf',
    decomposeComponents: '7b838d1d70fc',
    addMissingAnchors: 'ba576d2fe50f',
  },
  'the act itself makes the axis longer': {
    start: '5aac89f94dc6',
    'addMaster copy interpolate': '6205b6bc23a6',
    addIntermediate: 'bcada8d7d84e',
    'setIntermediate blend': '84326e3aac70',
    draw: '4690288193b3',
    'system redraw': '985ec924885b',
    setSidebearings: '3efa86661cff',
    'addComponent useWidth': '074134a4eae6',
    decomposeComponents: '0946a467bbe6',
    addMissingAnchors: 'ff6e43a2d434',
  },
  'the master of the layer lacks the glyph': {
    start: '9851521cc3ac',
    'addMaster copy interpolate': 'f29db3c3ec04',
    addIntermediate: 'refused: addIntermediate: bar has no layer in Medium, so it has nothing to start the intermediate from',
    'setIntermediate blend': 'refused: setIntermediate: box has no layer in Medium, so it has nothing to start the intermediate from',
    draw: 'refused: Glyph H has no layer for master m-mid',
    'system redraw': 'refused: Glyph H has no layer for master m-mid',
    setSidebearings: 'refused: setSidebearings: c draws nothing in this master, so it has no sidebearings; set its width with setWidth',
    'addComponent useWidth': 'refused: addComponent: bar has no layer in this master',
    decomposeComponents: '1ae197704265',
    addMissingAnchors: '9851521cc3ac',
  },
  'a composite places a composite': {
    start: 'b88e36b37559',
    'addMaster copy interpolate': 'c506547c65f4',
    addIntermediate: '515bcf7bd1e3',
    'setIntermediate blend': 'df26cf2c7d9a',
    draw: '69df622902cb',
    'system redraw': 'f72fda718fcf',
    setSidebearings: 'ada542b2c783',
    'addComponent useWidth': '2685930c5296',
    decomposeComponents: 'feef5f5beedd',
    addMissingAnchors: 'd4a38081cff7',
  },
  'none of this': {
    start: 'fa9b3a3cb326',
    'addMaster copy interpolate': '3efa33af2130',
    addIntermediate: 'e3c460653b07',
    'setIntermediate blend': 'c8b09417e5de',
    draw: '4e7bbcb13e19',
    'system redraw': '2b3a4efdaddf',
    setSidebearings: '5d5075a570f2',
    'addComponent useWidth': '93f3370f97e6',
    decomposeComponents: 'b5734ca3a7c2',
    addMissingAnchors: '83acbb3debef',
  },
};

const open = (/** @type {Font} */ font) => createSession({ font: structuredClone(font), glyph: 'n' });
/** @param {ReturnType<typeof open>} s @param {string[]} lines */
const lines = async (s, ...lines) => { let r; for (const l of lines) r = await runCommand(s, l); return r; };
/** @param {string} text @param {Font} font */
async function replay(text, font) {
  const to = open(font), { failures } = await replayScript(text, { registry, run: (line, o) => runCommand(to, line, o) });
  assert.deepEqual(failures, []);
  return to;
}
/** The script as an older Stemma wrote it: no line says how it blends. @param {string} text */
const asBefore = (text) => text.replaceAll(`${BLEND_MARK}\n`, '').replace(/^# stemma-script 12$/m, '# stemma-script 11');
/** The same act, held for the designer: a system redraw waits when an MCP client asks for it. @param {ReturnType<typeof open>} s @param {string} line @returns {Promise<any>} */
const hold = (s, line) => (line.startsWith('system') ? runToolLine(s, line, { by: 'mcp' }) : runCommand(s, line.startsWith('edit ') ? line.replace('edit', 'propose') : line.replace(' -- ', ' --propose -- ')));

for (const [name, c] of Object.entries(FONTS)) for (const [act, lineOf] of Object.entries(ACTS)) {
  const was = BEFORE[name][act];
  test(`${act}, ${name}: a script says it where it made a difference, and one from before gives what it gave`, async () => {
    const font = await c.make(), line = lineOf(c);
    assert.equal(digestOf(font), BEFORE[name].start, 'the font itself');
    for (const how of ['applied', 'held']) {
      const s = open(font);
      const run = async () => { const r = how === 'held' ? await hold(s, line) : await lines(s, line); if (r.proposal) await lines(s, `accept ${r.proposal}`); };
      /** @type {string | null} */
      let refused = null;
      try { await run(); } catch (err) { refused = `refused: ${/** @type {Error} */ (err).message.split('\n')[0]}`; }
      const now = refused ?? digestOf(s.font), { text, committed } = await s.scriptFile();
      if (refused) { assert.equal(refused, was, 'refused as before'); assert.ok(!text.includes(BLEND_MARK)); continue; }
      // No line, and so no report, means the same drawing.
      assert.equal(text.includes(`${BLEND_MARK}\n`), now !== was, `${how}: ${now} ${was}`);
      assert.equal(readScriptHeader(text)?.format === NEWEST_FORMAT, now !== was);
      for (const t of [text, committed]) {
        const to = await replay(t, font);
        assert.equal(digestOf(to.font), now);
        assert.equal(digestOf((await replay((await to.scriptFile()).text, font)).font), now, 'saved again');
        await lines(to, 'undo');
        assert.equal(digestOf(to.font), BEFORE[name].start);
        await lines(to, 'redo');
        assert.equal(digestOf(to.font), now);
      }
      if (was.startsWith('refused')) {
        // As it was saved then: the act failed, and fails again.
        const old = asBefore(text).split('\n').map((l) => (l.startsWith(line.split(' ')[0]) || l.startsWith('propose') ? `# failed (person): ${l}` : l)).filter((l) => !/^accept/.test(l)).join('\n');
        assert.equal(digestOf((await replay(old, font)).font), BEFORE[name].start);
        continue;
      }
      const old = await replay(asBefore(text), font);
      assert.equal(digestOf(old.font), was, `${how}, from before`);
      const again = (await old.scriptFile()).text;
      assert.ok(!again.includes(BLEND_MARK), 'it did not blend the font way, so it does not say so');
      assert.equal(digestOf((await replay(again, font)).font), was, 'and saved again');
      await lines(old, 'undo', 'redo');
      assert.equal(digestOf(old.font), was);
    }
  });
}

const shape = (/** @type {Layer | undefined} */ l, by = 1000) => l && [l.width, ...l.paths.flatMap((p) => p.points.flatMap((q) => [q.x, q.y]))].map((v) => Math.round(v * by) / by);
for (const [name, c] of Object.entries(FONTS)) test(`${name}: the new layer is what interpolate draws there`, async () => {
  const start = open(await c.make());
  if (c.extra) await lines(start, `edit ${JSON.stringify(c.extra)} -- First`);
  const font = /** @type {Font} */ (start.font), axes = designAxesOf(font), bare = { ...c, extra: undefined };
  const there = (/** @type {string} */ g, wght = c.at, /** @type {Font} */ f = font) => glyphAt(f, g, { wght }, { axes }).layer;
  const after = async (/** @type {string} */ act) => { const s = open(font); await lines(s, ACTS[act](bare)); return /** @type {Font} */ (s.font); };
  const master = await after('addMaster copy interpolate');
  for (const g of ['n', 'H', 'box', 'bar']) assert.deepEqual(shape(master.glyphs[g].layers['m-new']), shape(there(g)), `addMaster: ${g}`);
  const { places: [place] } = await start.tools.interpolate(undefined, { text: 'nn', at: { wght: c.at } });
  const made = master.masters.find((m) => m.id === 'm-new');
  assert.equal(made?.kerning?.n?.n ?? 0, place.kerning[0]?.value ?? 0, 'its kerning');
  const between = await after('addIntermediate'), id = between.designspace?.intermediates.at(-1)?.id ?? '';
  assert.deepEqual(shape(between.glyphs.bar.intermediates?.[id]), shape(there('bar')), 'addIntermediate');
  // A layer drawn again is the blend of what is there without it.
  const { intermediates: _own, ...alone } = font.glyphs.box, i1 = font.designspace?.intermediates[0].location.wght;
  const again = await after('setIntermediate blend');
  assert.deepEqual(shape(again.glyphs.box.intermediates?.i1), shape(there('box', i1, { ...font, glyphs: { ...font.glyphs, box: alone } })), 'setIntermediate');
});

/** What each story of blendCases.js ended with on the same commit. @type {Record<string, string>} */
const TOLD = {
  'a proposal accepted after an edit that makes the way matter': '45adb0ed599f',
  'a proposal accepted in part after such an edit': '1193916a96f9',
  'a proposal refused after such an edit, and tried again': '0984cd93a909',
  'a gesture on a composite\'s own layer': '1a92aa3295ae',
  'a named donor that lacks the glyph, away from the place': 'e28222279d2f',
  'a proposal accepted after such an edit, its glyph changed and renamed': '9bd7266f85c0',
  'the masters\' weights differ in their last bit, and a height is rounded': '7154410590b2',
  'a base\'s weights differ in their last bit': '2fbc4596a09f',
  'layers that do not match, past the last drawing': '624a735d845c',
  'a base that has its own layer there and places one that has none': 'd1ddc86bd24b',
};
for (const [name, story] of Object.entries(STORIES)) test(`${name}: said at the act where it mattered, and from before as it was`, async () => {
  const s = await told(story), font = await story.make(), now = digestOf(s.font), { text } = await s.scriptFile();
  assert.notEqual(now, TOLD[name]);
  const all = text.trim().split('\n'), last = all.at(-1) ?? '';
  assert.equal(all.at(-2), BLEND_MARK, `before ${last}`);
  assert.equal(all.filter((l) => l === BLEND_MARK).length, /refused/.test(name) ? 2 : 1, text);
  for (const [t, want] of [[text, now], [asBefore(text), TOLD[name]]]) {
    const to = await replay(t, font);
    assert.equal(digestOf(to.font), want);
    await lines(to, 'undo', 'redo');
    assert.equal(digestOf(to.font), want, 'after an undo and a redo');
    assert.equal(digestOf((await replay((await to.scriptFile()).text, font)).font), want, 'saved again');
  }
  // The line on the act that proposed, or on another act, says nothing of the accept.
  if (last.startsWith('accept')) {
    const moved = all.filter((l) => l !== BLEND_MARK).flatMap((l) => (l.startsWith('propose') ? [BLEND_MARK, l] : [l])).join('\n');
    assert.equal(digestOf((await replay(moved, font)).font), now, 'a proposal made the font way is accepted the font way');
    assert.equal(digestOf((await replay(text.replace(`${BLEND_MARK}\n${last}`, `${BLEND_MARK}\n# a note\n${last}`), font)).font), TOLD[name], 'a comment between ends it');
  }
});

test('an older proposal still open after the replay is accepted the older way, and the answer says so where it matters', async () => {
  const story = STORIES['a proposal accepted after an edit that makes the way matter'], font = await story.make(), said = /olderBlend: a layer it draws between masters is drawn as an earlier Stemma blended it/;
  const [propose, inward] = story.lines, live = open(font);
  await lines(live, propose);
  const { text } = await live.scriptFile();
  const s = await replay(asBefore(text), font);
  assert.match(String((await lines(s, inward, 'accept')).warnings), said);
  assert.equal(digestOf(s.font), TOLD['a proposal accepted after an edit that makes the way matter']);
  assert.ok(!(await s.scriptFile()).text.includes(BLEND_MARK));
  // Where it makes no difference it is not said, nor for a proposal made now.
  assert.doesNotMatch(String((await lines(await replay(asBefore(text), font), 'accept')).warnings), said);
  assert.doesNotMatch(String((await lines(live, inward, 'accept')).warnings), said);
});

/** Save, change the saved proposals, and open again. @param {any} t @param {any} rootFS @param {(record: any) => any} change */
async function reopen(t, rootFS, change) {
  await t.run('save');
  for (const [p, b] of [...rootFS.files]) if (/\/proposals\/[^/]+\.json$/.test(p)) rootFS.files.set(p, new TextEncoder().encode(JSON.stringify(change(JSON.parse(new TextDecoder().decode(b))))));
  const next = setup({ rootFS });
  return { t: next, opened: await next.run(`open ${(await next.run('projects'))[0].id}`) };
}
for (const act of ['addMaster copy interpolate', 'system redraw']) test(`a saved proposal keeps the way it was made with, and one from before says so when it is opened: ${act}`, async () => {
  const name = 'the axis runs past the last drawing', c = FONTS[name], line = ACTS[act](c);
  /** What was drawn: the whole font as saved has more in it than the one it was made from. @param {any} font */
  const drawn = (font) => (act === 'system redraw' ? shape(font.glyphs.H.intermediates.i1) : ['H', 'box', 'bar'].map((g) => shape(font.glyphs[g].layers['m-new'])));
  /** @type {any[]} */
  const got = [];
  const made = open(await c.make());
  await hold(made, line);
  const { text } = await made.scriptFile();
  // One from before is made by a script from before, so it shows what it showed then.
  for (const [before, change] of /** @type {[boolean, (r: any) => any][]} */ ([[false, (r) => r], [true, (r) => r], [true, ({ on: _on, ...r }) => r]])) {
    const rootFS = createMemoryFS(), first = setup({ rootFS, font: await c.make() });
    const { failures } = await replayScript(before ? asBefore(text) : text, { registry, run: (l, o) => runCommand(first.session, l, o) });
    assert.deepEqual(failures, []);
    let r = await reopen(first, rootFS, (x) => { assert.equal(x.blend, before ? undefined : 'font'); return change(x); });
    r = await reopen(r.t, rootFS, (x) => x); // twice, so what it says of itself is in the record it is written back as
    const note = r.opened.proposals[0].note ?? '';
    // As the page and the stemma program open one, with no command: the line would then stand before the next act.
    const bare = setup({ rootFS });
    await bare.files.open({ project: (await bare.run('projects'))[0].id });
    assert.equal(bare.session.state.proposals.size, 1);
    await bare.session.act('edit', { steps: [{ op: 'setWidth', args: { width: 655 } }], why: 'Wider' });
    assert.ok(!(await bare.session.scriptFile()).text.includes(BLEND_MARK));
    const { warnings } = await r.t.run('accept');
    got.push([/saved by an earlier Stemma: .*a layer it draws between masters is drawn as that Stemma blended it/.test(note), /olderBlend/.test(String(warnings)), drawn(r.t.session.font)]);
  }
  const now = open(await c.make()), then = open(await c.make());
  await lines(now, line);
  const old = await replay(`# stemma-script 11\nglyph n\n${act === 'system redraw' ? '# redraw reads the whole record\n# draws the layers between masters\n' : ''}${line}\n`, await c.make());
  assert.notDeepEqual(drawn(now.font), drawn(old.font));
  assert.equal(digestOf(then.font), BEFORE[name].start);
  assert.deepEqual(got, [[false, false, drawn(now.font)], [true, true, drawn(old.font)], [true, true, drawn(old.font)]]);
});

test('a plan writes no line, and the act after a comment or another act does not have it', async () => {
  const c = FONTS['the axis runs past the last drawing'], font = await c.make(), line = ACTS['addMaster copy interpolate'](c), was = BEFORE['the axis runs past the last drawing']['addMaster copy interpolate'];
  const s = open(font);
  // A command clears what an act before it noted; a gesture of the canvas does not, so it follows each plan.
  const wider = () => s.act('edit', { steps: [{ op: 'setWidth', args: { width: (s.font.glyphs.n.layers['m-light'].width ?? 0) + 5 } }], why: 'Wider' });
  s.tools.edit([{ op: 'addMaster', args: { name: 'New', location: { wght: 850 }, copy: 'interpolate' } }], { plan: true });
  await wider();
  for (const plan of ['draw H --replace --plan', 'system redraw H --fresh --plan']) { await lines(s, plan); await wider(); }
  await s.tools.draw('H', { replace: true, plan: true });
  await wider();
  assert.ok(!(await s.scriptFile()).text.includes(BLEND_MARK));
  for (const between of ['# a note', 'metrics n', '# failed (person): edit setWidth width=1 --glyph zz -- No']) assert.equal(digestOf((await replay(`# stemma-script 12\nglyph n\n${BLEND_MARK}\n${between}\n${line}\n`, font)).font), was, between);
});

test('a picture that only one of the two ways can draw is refused on replay where it was when it was saved, and the acts after it land', async () => {
  // bar has a layer at the place of Bold, which it lacks: only the older way takes both for one place.
  const font = /** @type {any} */ (await FONTS['a master lacks the glyph'].make());
  font.designspace.intermediates.push({ id: 'i3', name: '{700}', master: 'm-mid', location: { wght: 700 } });
  font.glyphs.bar.intermediates = { i3: { ...structuredClone(font.glyphs.bar.layers['m-mid']), masterId: 'm-mid' } };
  const acts = ['glyph c', 'master m-mid~i1', 'render', 'edit setWidth width=655 --glyph n --master Light -- Wider'];
  const old = await replay(`# stemma-script 11\nglyph n\nglyph c\nmaster m-mid~i1\n# failed (person): render\n${acts[3]}\n`, font);
  assert.equal(old.font.glyphs.n.layers['m-light'].width, 655);
  const s = open(font);
  await lines(s, ...acts);
  const { text } = await s.scriptFile();
  assert.ok(text.includes(`${BLEND_MARK}\nrender\n${acts[3]}`), text);
  assert.equal(digestOf((await replay(text, font)).font), digestOf(s.font));
  // Where both can draw it, nothing is written.
  const plain = open(await FONTS['none of this'].make());
  await lines(plain, ...acts);
  assert.ok(!(await plain.scriptFile()).text.includes(BLEND_MARK));
});

test('an explain and a plan go the way of their line, so a replay fails where it failed and runs where it ran, and the acts after it land', async () => {
  const at700 = /** @type {any} */ (await FONTS['a master lacks the glyph'].make());
  at700.designspace.intermediates.push({ id: 'i3', name: '{700}', master: 'm-mid', location: { wght: 700 } });
  at700.glyphs.bar.intermediates = { i3: { ...structuredClone(at700.glyphs.bar.layers['m-mid']), masterId: 'm-mid' } };
  const composite = ['glyph c', 'master m-mid~i1'], past = await STORIES['layers that do not match, past the last drawing'].make(), box = 'setIntermediate id=i1 blend=box';
  const wider = 'edit setWidth width=655 --glyph n --master Light -- Wider';
  /** The font, what to look at, the line, whether the older way fails it, and whether the font's way does. @type {[any, string[], string, boolean, boolean][]} */
  const cases = [
    [await FONTS['the master of the layer lacks the glyph'].make(), composite, 'explain setSidebearings left=20 --on c', true, false],
    [at700, composite, 'explain setWidth width=600 --on c', true, false],
    [past, [], `explain ${box} --on box`, false, true],
    [past, [], `edit ${box} --plan --glyph box`, false, true],
  ];
  for (const [font, views, line, older, now] of cases) {
    const old = await replay(['# stemma-script 11', 'glyph n', ...views, `${older ? '# failed (person): ' : ''}${line}`, wider, ''].join('\n'), font);
    assert.equal(old.font.glyphs.n.layers['m-light'].width, 655, line);
    const s = open(font);
    await lines(s, ...views);
    await (now ? assert.rejects(lines(s, line), /can't be blended/) : lines(s, line));
    await lines(s, wider);
    const { text } = await s.scriptFile();
    assert.ok(text.includes(`${BLEND_MARK}\n${now ? '# failed (person): ' : ''}${line}\n`), text);
    assert.equal(digestOf((await replay(text, font)).font), digestOf(s.font), line);
  }
});

test('on a composite\'s own layer the panes, metrics and an exported instance measure what the operation set', async () => {
  for (const name of ['a master lacks the glyph', 'the axis runs past the last drawing', 'a composite places a composite']) {
    const c = FONTS[name], s = open(await c.make()), target = `${c.near}~i1`;
    await lines(s, ACTS.setSidebearings(c));
    const font = /** @type {Font} */ (s.font), location = font.designspace?.intermediates[0].location;
    const [m] = Object.values(/** @type {Record<string, any>} */ ((await s.tools.metrics('c', { master: target })).glyphs.c));
    assert.deepEqual([m.left, m.right].map(Math.round), [20, 30], `${name}: metrics`);
    const pane = spacingModel(font, { glyph: 'c', nth: 1, of: 1, left: null, right: null }, target);
    assert.deepEqual([pane?.metrics.lsb, pane?.metrics.rsb].map((v) => Math.round(v ?? NaN)), [20, 30], `${name}: the Sidebearings pane`);
    const r = resolveExportTarget(font, { kind: 'instance', location }), base = r.layers.c.components?.[0], dx = base?.transform[4] ?? 0;
    assert.deepEqual(r.problems, []);
    /** The left and right edge of a glyph as exported, through its components. @param {string} g @returns {[number, number]} */
    const edges = (g) => { const l = r.layers[g], b = layerBounds(l); if (b) return [b.xMin, b.xMax]; const [x0, x1] = edges(l.components?.[0].base ?? ''), d = l.components?.[0].transform[4] ?? 0; return [x0 + d, x1 + d]; };
    const [x0, x1] = edges(base?.base ?? '');
    assert.deepEqual([Math.round(x0 + dx), Math.round(r.layers.c.width - x1 - dx)], [20, 30], `${name}: exported`);
  }
});

test('a new layer where the donor or the layer\'s master lacks the glyph takes what does not blend from the heaviest source', async () => {
  const donor = STORIES['a named donor that lacks the glyph, away from the place'], s = await told(donor), { box } = /** @type {any} */ (s.font.glyphs);
  assert.deepEqual(box.layers['m-new'].treatments, box.layers['m-light'].treatments, 'Light has three quarters of the weight');
  assert.deepEqual(box.smartLayers['m-new'].map((/** @type {any} */ l) => [l.id, l.width, l.masterId]), [['s-m-light', box.smartLayers['m-light'][0].width, 'm-new']]);
  const warnings = String((await lines(open(await donor.make()), donor.lines[0])).warnings);
  assert.match(warnings, /it has Light's in box/);
  assert.match(warnings, /its smart layers differ between masters; they are Light's/);
  const own = open(await donor.make());
  assert.match(String((await lines(own, 'edit [{"op":"addIntermediate","args":{"glyph":"box","master":"m-bold","location":{"wght":350}}}] -- Act')).warnings), /the new layer has Light's/);
  const made = /** @type {any} */ (own.font).glyphs.box.intermediates;
  assert.deepEqual(Object.values(made).find((l) => l.masterId === 'm-bold').treatments, box.layers['m-light'].treatments);
  // The place is between two masters that both have bar, and only the layer's own master has not: the older way refused that.
  const c = FONTS['a master lacks the glyph'], font = await c.make(), at = open(font), line = 'edit [{"op":"addIntermediate","args":{"glyph":"bar","master":"m-bold","location":{"wght":350}}}] -- Act';
  await lines(at, line);
  const { text } = await at.scriptFile();
  assert.ok(text.includes(`${BLEND_MARK}\n${line}`), text);
  assert.equal(digestOf((await replay(text, font)).font), digestOf(at.font));
  const { failures } = await replayScript(asBefore(text), { registry, run: (l, o) => runCommand(open(font), l, o) });
  assert.match(String(failures), /bar has no layer in Bold, so it has nothing to start the intermediate from/);
});
