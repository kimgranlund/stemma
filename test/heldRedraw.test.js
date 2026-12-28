// A redraw an MCP client asks for waits for the designer, and lands as it was shown or not at all (#875; src/agent/heldRedraw.js;
// docs/design/chat-commands.md, "An MCP client proposes a redraw").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand, runToolLine } from '../src/agent/cli.js';
import { proposalLines } from '../src/core/projectFields.js';
import { NEWEST_FORMAT, replayScript } from '../src/agent/scriptFile.js';
import { registry } from '../src/kernel/index.js';
import { createMcpServer, MODERN_VERSIONS } from '../src/doors/mcp.js';
import { createModelTools } from '../src/tools/modelTools.js';
import { setup } from './support/files.js';

/** @typedef {ReturnType<typeof setup> & { open: () => Promise<void> }} Project */
/** @typedef {{ id: string, kind: string }} Point */
/** @typedef {string | ((p: Project) => unknown)} Step */

const errorOf = async (/** @type {() => unknown} */ run) => { try { await run(); return null; } catch (err) { return /** @type {Error} */ (err).message; } };

const opens = (/** @type {ReturnType<typeof setup>} */ p) => ({ ...p, open: async () => { await p.run('save'); await p.run(`open ${JSON.stringify((await p.run('projects'))[0].name)}`); } });
/** A project with H, O and I drawn from the font's system. @param {{ enabled: boolean, grid: number }} [rounding] @returns {Promise<Project>} */
async function project(rounding = { enabled: true, grid: 1 }) {
  const f = createSampleFont();
  const p = setup({ font: { ...f, settings: { ...f.settings, font: { ...f.settings?.font, rounding } } } });
  for (const line of ['draw H', 'draw O', 'draw I']) await p.run(line);
  return opens(p);
}
const does = async (/** @type {Project} */ p, /** @type {readonly Step[]} */ steps) => { for (const st of steps) await (typeof st === 'string' ? p.run(st) : st(p)); };
/** The node of a letter that a hand moves. @param {Project} p @param {string} name @param {string} [master] @returns {string} */
const nodeOf = (p, name, master = 'm-light') => p.session.font.glyphs[name].layers[master].paths[0].points.find((/** @type {Point} */ n) => n.kind === 'node').id;
const move = (/** @type {string} */ name, dx = 9, master = 'm-light') => (/** @type {Project} */ p) => p.session.tools.edit([{ op: 'moveNodes', glyph: name, master, allMasters: false, args: { ids: [nodeOf(p, name, master)], dx, dy: 0 } }], { why: 'By hand' });
const edit = (/** @type {string} */ op, /** @type {Record<string, unknown>} */ args) => (/** @type {Project} */ p) => p.session.tools.edit([{ op, args }], { why: op });
const held = async (/** @type {Project} */ p, line = 'system redraw H') => /** @type {{ proposal: string, spacing?: string[] }} */ (await runToolLine(p.session, line, { by: 'mcp' }));
const one = (/** @type {Project} */ p) => { const [only] = [...p.session.state.proposals.values()]; return only; };
const stemOf = (/** @type {Project} */ p, name = 'H') => p.session.font.glyphs[name].skeleton.values['m-light'].stem;

const HEAVY = 'system set stem=61.3 --case upper';
const CELLS = /** @type {[string, readonly Step[], RegExp | null, (RegExp | null)?][]} */ ([
  ['nothing', [], null],
  ['an edit in another letter', [move('n')], null],
  ['a value it is drawn with', ['system set stem=70 --case upper'], /H would be drawn otherwise now/],
  ['a value it does not use', ['system set roundStem=70 --case upper'], null],
  ['a value of the other case', ['system set stem=70 --case lower'], null],
  ['the cap height', ['edit setMaster master=Bold metrics={"capHeight":650}'], /H would be drawn otherwise now/, /H cannot be drawn again as shown \(.*a height/],
  ['the x-height', ['edit setMaster master=Bold metrics={"xHeight":450}'], null],
  ['a treatment that stays', ["apply inkTrap 'H / all >> corner[concave]' --depth 20"], null],
  ['a node moved', [move('H')], /the drawing of H changed since it was proposed/],
  ['its width set', ['edit setSidebearings left=80 right=80 --glyph H --master Bold'], /the width and drawing of H changed since it was proposed/],
  ['a component added', [(p) => p.session.tools.edit([{ op: 'addComponent', glyph: 'H', args: { base: 'n', x: 300 } }], { why: 'Part' })], /H was given a component since the drawing was proposed/],
  ['an intermediate layer added', [edit('addIntermediate', { glyph: 'H', master: 'Light', location: { wght: 500 }, copy: 'master' })], /H cannot be drawn again as shown \(it has intermediate or smart layers/],
  ['the same redraw run already', ['system redraw H'], /H is as the system draws it already/],
  ['another name', ['edit renameGlyph glyph=H to=Eta'], null],
  ['another name for a master', ['edit setMaster master=Bold name=Black'], null],
  ['its name given to another letter too', ['edit renameGlyph glyph=H to=Eta', 'edit renameGlyph glyph=O to=H'], null],
  ['a value changed by less than moves a point', ['system set stem=61.3001 --case upper'], null],
  ['a master added as a copy', ['edit [{"op":"addMaster","args":{"name":"Black","location":{"wght":900},"from":"Bold"}}] -- Black'], /H would be drawn otherwise now/],
  ['a master deleted', ['edit deleteMaster master=Bold'], /H would be drawn otherwise now/],
  ['deleted', ['edit deleteGlyph glyph=H'], /H is not in the font any more/],
  ['its skeleton forgotten', ['edit setSkeleton glyph=H skeleton=null'], /the drawing of H changed since it was proposed/],
]);

/** The steps do not run on these masters or layers, so the proposal does not open again: it is listed, and its file stays. */
const GONE = new Set(['a master added as a copy', 'a master deleted', 'a layer deleted']);

for (const enabled of [true, false]) {
  test(`what happened before the accept, with rounding ${enabled ? 'on' : 'off'}, in one session and after the project was opened again`, async () => {
    // open: the project is not opened again, or before what happened, or after it.
    for (const open of ['no', 'before', 'after']) for (const hand of [false, true]) for (const [name, between, plain, kept = plain] of CELLS) {
      const p = await project({ enabled, grid: 1 }), at = `${name}, opened again: ${open}${hand ? ', corrections kept' : ''}`;
      // The digits that a file dropped make the second drawing another there, and it is refused as one.
      const says = name === 'the same redraw run already' && !enabled && (open === 'after' || (open === 'before' && hand)) ? /the drawing of H changed since it was proposed/ : hand ? kept : plain;
      if (hand) await does(p, [move('H')]);
      await p.run(HEAVY);
      const own = p.session.font.glyphs.H.id;
      await held(p);
      if (open === 'before') { await p.open(); assert.equal(one(p)?.personOnly, 'redraw', at); }
      await does(p, between);
      if (open === 'after') await p.open();
      if (open === 'after' && GONE.has(name)) { assert.equal(p.session.state.proposals.size, 0, at); continue; }
      assert.equal(one(p)?.personOnly, 'redraw', at);
      const { id } = one(p), font = p.session.font, said = await errorOf(() => p.run(`accept ${id}`));
      if (says) {
        assert.match(String(said), says, at);
        assert.deepEqual([p.session.font, p.session.state.proposals.size], [font, 1], `${at}: nothing changed and it is still open`);
      } else {
        assert.equal(said, null, at);
        const now = Object.values(p.session.font.glyphs).find((/** @type {{ skeleton?: { skeleton: object }, name: string }} */ g) => g.id === own);
        assert.equal(now?.skeleton.values['m-light'].stem, 61.3, at);
      }
    }
  });
}

/** Accepts the one held redraw: whether it landed whole or, refused, left the font and the proposal alone. @param {Project} p @param {RegExp | null} says @param {string} at */
async function accepts(p, says, at) {
  const { id } = one(p), font = p.session.font, said = await errorOf(() => p.run(`accept ${id}`));
  if (!says) { assert.equal(said, null, at); assert.equal(p.session.state.proposals.size, 0, at); return; }
  assert.match(String(said), says, at);
  assert.deepEqual([p.session.font, p.session.state.proposals.size], [font, 1], at);
}
const lines = (/** @type {Project} */ p) => proposalLines(p.session.font, one(p)).join('\n');

test('every letter held is compared, so one that changed keeps all of them back, a bound accent too', async () => {
  for (const again of [false, true]) {
    const p = await project();
    await p.run(HEAVY);
    await held(p, 'system redraw');
    assert.deepEqual(one(p).redraw.letters.map((/** @type {{ name: string }} */ l) => l.name).sort(), ['H', 'I', 'O']);
    if (again) await p.open();
    await does(p, ['system redraw I']);
    await accepts(p, /I is as the system draws it already/, `one of three, opened again: ${again}`);
    assert.equal(stemOf(p), 40, 'H did not land without it');
    // Nor is the rest offered, as another edit's is, where an ordinary check refuses it.
    const q = await project();
    await q.run(HEAVY); await held(q, 'system redraw');
    if (again) await q.open();
    await does(q, [move('H')]);
    assert.doesNotMatch(String(await errorOf(() => q.run(`accept ${one(q).id}`))), /ccept (it|the rest) without/);
    const r = await project();
    await r.run(HEAVY); await held(r, 'system redraw');
    if (again) await r.open();
    await does(r, [(x) => x.session.tools.edit([{ op: 'addComponent', glyph: 'H', args: { base: 'n', x: 300 } }], { why: 'Part' })]);
    assert.doesNotMatch(String(await errorOf(() => r.run(`accept ${one(r).id}`))), /ccept (it|the rest) without/);
  }
});

test('what a hand did before the redraw: kept and drawn over are said, and a correction made meanwhile stops it', async () => {
  for (const again of [false, true]) for (const [line, dx, says] of /** @type {const} */ ([['system redraw H', 9, /H keeps the corrections made by hand/], ['system redraw H --fresh', 9, /H loses the corrections made by hand: it is drawn over them/]])) {
    for (const more of [false, true]) {
      const p = await project(), at = `${line}, moved by ${dx}, opened again: ${again}, moved again: ${more}`;
      await does(p, [move('H', dx), HEAVY]);
      await held(p, line);
      assert.match(lines(p), says, at);
      const was = lines(p);
      if (again) { await p.open(); assert.equal(lines(p), was, at); }
      if (more) await does(p, [move('H', 14, 'm-bold')]);
      await accepts(p, more ? /the drawing of H changed since it was proposed/ : null, at);
      if (!more) assert.equal(stemOf(p), 61.3, at);
    }
  }
});

test('an accent that is bound to a letter lands with it, and one that was moved or deleted since stops it', async () => {
  const MARK = ['edit createGlyph glyph=acutecomb width=0', 'edit addRectangle x=0 y=720 width=40 height=80 --glyph acutecomb --every-master', 'edit addAnchor name=_top x=20 y=700 --glyph acutecomb --every-master', 'edit addAnchor name=top x=300 y=700 --glyph H --every-master'];
  const MADE = ['edit createGlyph glyph=Hacute width=600', 'edit [{"op":"addComponent","args":{"base":"H"}},{"op":"addComponent","args":{"base":"acutecomb","anchor":"top","live":true}}] --glyph Hacute'];
  for (const again of [false, true]) for (const [name, before, since, says] of /** @type {[string, string[], string[], RegExp | null][]} */ ([
    ['nothing', MADE, [], null],
    ['made since', [], MADE, null],
    ['deleted', MADE, ['edit deleteGlyph glyph=Hacute'], /the width or sidebearings of Hacute would change otherwise/],
    ['moved', MADE, ['edit setWidth width=777 --glyph Hacute --every-master'], /the width or sidebearings of Hacute would change otherwise/],
  ])) {
    const p = await project(), at = `the accent: ${name}, opened again: ${again}`;
    await does(p, [...MARK, ...before, 'system set sbStraight=90 --case upper']);
    await held(p);
    assert.equal(/Hacute in Bold/.test(lines(p)), before === MADE, at);
    if (again) await p.open();
    await does(p, since);
    await accepts(p, says, at);
  }
});

test('a master renamed, or edits undone that had taken ids, do not stop a letter drawn afresh', async () => {
  for (const open of ['no', 'before', 'after']) for (const names of [['edit setMaster master=Bold name=Black'], ['edit setMaster master=Bold name=Other', 'edit setMaster master=Light name=Bold', 'edit setMaster master=Other name=Light']]) {
    const p = await project();
    const add = (/** @type {Project} */ q) => q.session.tools.edit([{ op: 'addPath', glyph: 'H', args: { points: [[0, 0], [10, 0], [10, 10]] } }], { why: 'Path' });
    await does(p, [move('H'), HEAVY, add, (q) => q.session.tools.edit([{ op: 'deletePath', glyph: 'H', args: { path: q.session.font.glyphs.H.layers['m-light'].paths.at(-1).id } }], { why: 'Not that' })]);
    await held(p, 'system redraw H --fresh');
    const widths = () => ['m-light', 'm-bold'].map((m) => one(p).after.H.layers[m].width), shown = widths(), at = `${names.length} names, opened again: ${open}`;
    await does(p, ['undo', 'undo']);
    if (open === 'before') await p.open();
    await does(p, names);
    if (open === 'after') await p.open();
    assert.deepEqual(widths(), shown, at);
    await accepts(p, null, at);
    assert.equal(stemOf(p), 61.3);
  }
});

test('what the designer was shown is what counts: other hand work, warnings or spacing in the proposal refuse it, from its file too', async () => {
  /** @typedef {import('../src/agent/redrawRecord.js').HeldRedraw} Held */
  for (const again of [false, true]) for (const [name, other, says] of /** @type {[string, (h: Held) => void, RegExp | null][]} */ ([
    ['nothing', () => {}, null],
    ['hand work', (h) => { h.shown.corrected.push({ glyph: h.letters[0].glyph, name: 'I', corrections: 'kept' }); }, /other corrections made by hand on I/],
    ['a width', (h) => { h.outlines = { [h.letters[0].glyph]: Object.fromEntries(Object.entries(h.outlines?.[h.letters[0].glyph] ?? {}).map(([at, l]) => [at, { ...l, width: l.width + 1 }])) }; }, /I would be drawn otherwise now/],
    ['a warning', (h) => { h.letters[0].warnings = []; }, /drawing I warns of something else now/],
    ['spacing', (h) => { h.shown.respaced?.forEach((r) => { r.after.width = 1; }); }, /the width or sidebearings of I would change otherwise/],
  ])) {
    const at = `${name}, opened again: ${again}`, drawn = createSession({ font: createSampleFont(), glyph: 'n' });
    // A letter kept with sidebearings below nothing, so that drawing it warns of a negative width.
    await runCommand(drawn, 'draw I');
    const font = structuredClone({ ...drawn.font });
    for (const v of Object.values(font.glyphs.I.skeleton.values)) /** @type {Record<string, number>} */ (v).sbStraight = -90;
    const p = opens(setup({ font }));
    await held(p, 'system redraw I');
    const [letter] = one(p).redraw.letters;
    assert.deepEqual(letter.warnings.map((/** @type {{ code: string }} */ w) => w.code), ['negativeWidth', 'negativeWidth'], at);
    other(one(p).redraw);
    if (again) await p.open();
    await p.run('edit setMaster master=Bold name=Black'); // the warnings name masters
    await accepts(p, says, at);
  }
});

test('a correction too small to show is named by its node before the accept, and after an open', async () => {
  for (const again of [false, true]) {
    const p = await project();
    await does(p, ['draw n --replace', (q) => q.session.tools.edit([{ op: 'moveNodes', glyph: 'n', master: 'm-light', allMasters: false, args: { ids: ['h32'], dx: 0, dy: 1 } }], { why: 'By hand' }), 'system set stem=110 thin=110 roundStem=110 --case lower --master Light']);
    await held(p, 'system redraw n');
    if (again) await p.open();
    assert.match(lines(p), /n keeps the corrections made by hand, except h32 in Light: too small to show on the new drawing/);
    await accepts(p, null, `opened again: ${again}`);
  }
});

test('a letter that was asked for and left out may change meanwhile, and one that is drawn afresh may not get a treatment', async () => {
  for (const again of [false, true]) {
    const p = await project();
    await does(p, [HEAVY, 'system redraw I']); // I has nothing left to change
    await held(p, 'system redraw H I');
    if (again) await p.open();
    await does(p, [edit('addIntermediate', { glyph: 'I', master: 'Light', location: { wght: 500 }, copy: 'master' })]);
    await accepts(p, null, 'an intermediate layer in the letter left out');
    const d = await project();
    await does(d, [HEAVY, 'system redraw I']);
    await held(d, 'system redraw H I');
    if (again) await d.open();
    await d.run('edit deleteGlyph glyph=I');
    await accepts(d, null, 'the letter left out deleted');
    const t = await project();
    await does(t, ["apply inkTrap 'H / all >> corner[concave]' --depth 20", HEAVY]);
    await held(t);
    if (again) await t.open();
    await t.run('system set stem=330 --case upper');
    await accepts(t, /H has live treatments that would stop drawing/, 'a treatment that would stop drawing');
    const q = await project();
    await does(q, ['system redraw H', move('H'), HEAVY]);
    await held(q, 'system redraw H --fresh');
    if (again) await q.open();
    await q.run("apply inkTrap 'H / all >> corner[concave]' --depth 20");
    await accepts(q, /H has live treatments that would lose their targets/, 'a treatment on a letter drawn afresh');
  }
});

test('a width set by hand is named with both values, and one set after it stops the redraw', async () => {
  for (const enabled of [true, false]) for (const again of [false, true]) for (const more of /** @type {const} */ ([null, 'a height', 'a width'])) {
    const p = await project({ enabled, grid: 1 }), at = `rounding ${enabled}, opened again ${again}, ${more}`;
    await does(p, ['edit setSidebearings left=80 right=80 --glyph H --master Bold -- By hand', ...(more === 'a height' ? ['edit setMaster master=Bold metrics={"capHeight":690} -- Lower'] : []), HEAVY]);
    const r = await held(p);
    const said = more === 'a height' ? /H in Bold: width (740|739\.6) to 6\d\d(\.\d+)?, sidebearings 80 80 to 50 50/ : enabled ? /H in Bold: width 740 to 680, sidebearings 80 80 to 50 50/ : /H in Bold: width 739\.6 to 679\.6, sidebearings 80 80 to 50 50/;
    assert.match(lines(p), said, at); assert.match(String(r.spacing), said, at);
    if (again) await p.open();
    assert.match(lines(p), said, at);
    if (more === 'a width') await p.run('edit setWidth width=760 --glyph H --master Bold -- By hand');
    await accepts(p, more === 'a width' ? /the width of H changed since it was proposed/ : null, at);
  }
});

test('a named value, a part, a recipe, the rounding grid and a smart layer: each is worked out again', async () => {
  const spec = (/** @type {string} */ h) => ({ case: 'upper', width: '2*stem + counter', sides: ['straight', 'straight'], strokes: [{ points: [['stem/2', 0], ['stem/2', 'H']], width: 'stem' }, { points: [['W - stem/2', 0], ['W - stem/2', 'H']], width: 'stem' }, { points: [['stem/2', h], ['W - stem/2', h]], width: 'thin' }] });
  for (const again of [false, true]) {
  const p = await project();
  await does(p, ['system name bar=H*0.52 --case upper -- Bar', `draw H --replace --skeleton ${JSON.stringify(spec('bar'))} -- Named`, HEAVY]);
  await held(p);
  if (again) await p.open();
  await p.run('system name bar=H*0.6 --case upper -- Higher bar');
  await accepts(p, /H would be drawn otherwise now/, 'a named value');
  }

  // A recipe and a part of the font's own, of a letter drawn from them.
  const recipe = (/** @type {number} */ counters) => ({ n: { case: 'lower', stems: 2, counters, use: [{ part: 'own', x: 's1' }, { part: 'own', x: 's2' }] } });
  const part = (/** @type {string} */ top) => ({ own: { params: { x: 0 }, strokes: [{ points: [['x', 0], ['x', top]], width: 'stem' }] } });
  for (const [name, change] of /** @type {const} */ ([['a recipe', { letters: recipe(2) }], ['a part', { parts: part('H*0.9') }]])) for (const again of [false, true]) {
    const r = await project();
    r.session.tools.edit([{ op: 'setSystem', args: { case: 'lower', values: { stem: 100, counter: 60 }, parts: part('H'), letters: recipe(1) } }], { why: 'Recipe' });
    await does(r, ['draw n --replace', 'system set stem=90 --case lower']);
    await held(r, 'system redraw n');
    if (again) await r.open();
    r.session.tools.edit([{ op: 'setSystem', args: change }], { why: name });
    await accepts(r, /n would be drawn otherwise now/, `${name}, opened again: ${again}`);
  }

  // No command changes the grid of an open font; another program that writes its file does.
  const q = await project();
  await q.run(HEAVY); await held(q); await q.run('save');
  const [file, bytes] = [...q.rootFS.files].find(([f]) => f.endsWith('settings/font.json')) ?? [];
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /"grid": 1\b/);
  q.rootFS.files.set(file, new TextEncoder().encode(text.replace(/"grid": 1\b/, '"grid": 10')));
  await q.run(`open ${JSON.stringify((await q.run('projects'))[0].name)} --discard`);
  await accepts(q, /the rounding grid/, 'another grid');

  const SMART = (/** @type {Project} */ r) => r.session.tools.edit([{ op: 'addGlyphAxis', args: { glyph: 'H', name: 'Fat', min: 0, max: 200 } }, { op: 'addSmartLayer', args: { glyph: 'H', location: { Fat: 0 } } }], { why: 'Smart' });
  for (const again of [false, true]) for (const since of [false, true]) {
    const r = await project();
    await does(r, since ? [HEAVY] : [SMART, HEAVY]);
    await held(r, 'system redraw H --fresh');
    if (again) await r.open();
    if (since) await does(r, [SMART]);
    await accepts(r, since ? /H would be drawn otherwise now/ : null, `a smart layer, since: ${since}, opened again: ${again}`);
  }
});

test('a layer between masters lands where it was shown: a master or the layer moved to another place stops it', async () => {
  const between = (/** @type {Project} */ p) => p.session.font.glyphs.H.intermediates.i1;
  for (const open of ['no', 'before', 'after']) for (const [name, since, says] of /** @type {[string, string[], RegExp | null][]} */ ([
    ['nothing', [], null],
    ['its name', ['edit setIntermediate id=i1 name=Middle'], null],
    ['a layer deleted', ['edit deleteIntermediate id=i1'], /H would be drawn otherwise now/],
    ['a master moved', ['edit setMaster master=Bold location={"wght":900}'], /H would be drawn otherwise now/],
    ['the layer moved', ['edit setIntermediate id=i1 location={"wght":600}'], /H would be drawn otherwise now/],
  ])) {
    const p = await project(), at = `${name}, opened again: ${open} it happened`;
    // The same widths in every master, so that the spacing of the layer is the same wherever it blends.
    await does(p, [edit('addIntermediate', { glyph: 'H', master: 'Light', location: { wght: 500 }, copy: 'master' }), 'system set sbStraight=60 factor=1 --case upper', 'system redraw H --fresh', HEAVY]);
    await held(p, 'system redraw H --fresh');
    const shown = one(p).after.H.intermediates.i1.paths;
    if (open === 'before') await p.open();
    await does(p, since);
    if (open === 'after') await p.open();
    if (open === 'after' && GONE.has(name)) { assert.equal(p.session.state.proposals.size, 0, at); continue; }
    await accepts(p, says, at);
    if (!says) assert.deepEqual(between(p).paths.map((/** @type {{ points: { x: number, y: number }[] }} */ q) => q.points.map(({ x, y }) => [x, y])), shown.map((/** @type {{ points: { x: number, y: number }[] }} */ q) => q.points.map(({ x, y }) => [x, y])), at);
  }
});

test('an anchor in a layer between masters lands where it was shown too, where its outline is the same at every place', async () => {
  const SAME = 'system set sbStraight=60 factor=1 thin=50 --case upper';
  const anchorOf = (/** @type {import('../src/core/types.js').Glyph} */ g) => g.intermediates?.i1.anchors[0];
  for (const axis of /** @type {('x' | 'y')[]} */ (['x', 'y'])) for (const open of ['no', 'before', 'after']) for (const [since, says] of /** @type {[string[], RegExp | null][]} */ ([
    [[], null], [['edit setMaster master=Bold location={"wght":900}'], /H would be drawn otherwise now/], [['edit setIntermediate id=i1 location={"wght":600}'], /H would be drawn otherwise now/],
  ])) {
    const p = await project(), at = `${axis}, ${since}, opened again: ${open}`;
    await does(p, [edit('addIntermediate', { glyph: 'H', master: 'Light', location: { wght: 500 }, copy: 'master' }), SAME, 'system redraw H --fresh', 'edit addAnchor name=top x=300 y=700 --glyph H --every-master']);
    const bold = p.session.font.glyphs.H.layers['m-bold'].anchors[0];
    await does(p, [`edit setAnchor id=${bold.id} ${axis}=${bold[axis] + 60} --glyph H --master Bold`, 'system redraw H --fresh', HEAVY]);
    await held(p, 'system redraw H --fresh');
    const shown = anchorOf(one(p).after.H);
    assert.equal(shown?.[axis], axis === 'x' ? 330 : 730);
    if (open === 'before') await p.open();
    await does(p, since);
    if (open === 'after') await p.open();
    await accepts(p, says, at);
    if (!says) assert.deepEqual(anchorOf(p.session.font.glyphs.H), shown, at);
  }
});

test('an anchor added while it waits stops a redraw that moves the left edge of the letter, or blends a layer between masters, and no other', async () => {
  for (const open of ['no', 'before', 'after']) for (const line of ['system redraw H', 'system redraw H --fresh']) for (const [system, says] of /** @type {[string, RegExp | null][]} */ ([[HEAVY, null], ['system set sbStraight=60 --case upper', /H would be drawn otherwise now/]])) {
    const p = await project();
    await does(p, [system]); await held(p, line);
    if (open === 'before') await p.open();
    await p.run('edit addAnchor name=top x=300 y=700 --glyph H --every-master');
    if (open === 'after') await p.open();
    await accepts(p, says, `${line}, ${system}, opened again: ${open}`);
    if (!says) assert.equal(p.session.font.glyphs.H.layers['m-bold'].anchors[0].x, 300);
  }
  const p = await project();
  await does(p, [edit('addIntermediate', { glyph: 'H', master: 'Light', location: { wght: 500 }, copy: 'master' }), 'system redraw H --fresh', HEAVY]);
  await held(p, 'system redraw H --fresh');
  await p.run('edit addAnchor name=top x=300 y=700 --glyph H --every-master');
  await accepts(p, /H would be drawn otherwise now/, 'a layer between masters');
});

test('only the designer accepts it, whole: neither the agent nor a pick does', async () => {
  for (const again of [false, true]) {
    const p = await project();
    await p.run(HEAVY); await held(p, 'system redraw');
    if (again) await p.open();
    const { id } = one(p), { session } = p, was = session.font;
    for (const by of /** @type {const} */ (['agent', 'mcp'])) assert.match(String(await errorOf(() => runToolLine(session, `accept ${id}`, { by }))), by === 'agent' ? /draws letters again from the font's system, which only the designer accepts/ : /the designer accepts/);
    for (const pick of [`accept ${id} --glyphs H`, `accept ${id} --except O`]) assert.match(String(await errorOf(() => p.run(pick))), /is a redraw, which is accepted whole/, pick);
    assert.equal(session.font, was); assert.equal(session.state.proposals.size, 1);
    await p.run(`accept ${id}`);
    assert.equal(stemOf(p), 61.3);
  }
});

test('a door cannot hand an edit a redraw of its own', async () => {
  const p = await project();
  await p.run(HEAVY); await held(p);
  const { redraw } = one(p), steps = [{ op: 'setWidth', glyph: 'n', args: { width: 640 } }];
  p.session.tools.commit(one(p).id, { reject: true });
  const server = createMcpServer({ session: p.session, tools: createModelTools(registry) });
  const _meta = { 'io.modelcontextprotocol/protocolVersion': MODERN_VERSIONS[0], 'io.modelcontextprotocol/clientCapabilities': {} };
  /** @type {boolean[]} */
  const waited = [];
  for (const more of [{}, { redraw }, { redrawRecord: redraw }]) {
    await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { _meta, name: 'edit', arguments: { steps, why: 'Wider', ...more } } });
    for (const open of p.session.state.proposals.values()) assert.deepEqual([open.redraw, open.personOnly, Object.keys(open.after)], [undefined, undefined, ['n']]);
    waited.push(p.session.state.proposals.size > 0);
  }
  assert.equal(waited[0], true, 'the same edit without it is held');
  for (const flag of ['redraw', 'redrawRecord']) await errorOf(() => runToolLine(p.session, `edit setWidth width=640 --glyph n --${flag} '${JSON.stringify(redraw)}' -- Wider`, { by: 'mcp' }));
  for (const open of p.session.state.proposals.values()) assert.equal(open.redraw, undefined);
  assert.equal(stemOf(p), 40);
});

test('the client\'s redraws as the answers of a question: the designer\'s answer lands one', async () => {
  const p = await project();
  await p.run(HEAVY);
  for (const l of ['system redraw H', 'system redraw O']) await held(p, l);
  const [a, b] = [...p.session.state.proposals.keys()];
  await runToolLine(p.session, `ask {"question":"Which?","variants":["${a}","${b}"]}`, { by: 'mcp' });
  assert.match(String(await errorOf(() => runToolLine(p.session, 'answer $q1 2', { by: 'agent' }))), /designer's step/);
  assert.deepEqual([stemOf(p, 'O'), p.session.state.proposals.size], [40, 2]);
  await p.run('answer $q1 2');
  assert.deepEqual([stemOf(p, 'O'), stemOf(p)], [61.3, 40]);
});

test('no one else\'s redraw is held, and none is with --propose', async () => {
  const p = await project();
  await p.run(HEAVY);
  for (const by of /** @type {const} */ (['web', 'ci'])) assert.ok(await errorOf(() => runCommand(p.session, 'system redraw H', { by })), by);
  assert.match(String(await errorOf(() => p.run('system redraw H --propose'))), /only a redraw that an MCP client asks for waits/);
  assert.match(String(await errorOf(() => held(p, 'system redraw H --propose'))), /only a redraw that an MCP client asks for waits/);
  assert.equal(p.session.state.proposals.size, 0);
  assert.equal(stemOf(p), 40);
});

test('its record has a kind and no steps for an older Stemma to run, and a damaged one is listed and left', async () => {
  const p = await project();
  await does(p, [edit('addIntermediate', { glyph: 'H', master: 'Light', location: { wght: 500 }, copy: 'master' }), HEAVY]); await held(p, 'system redraw H --fresh'); await p.run('save');
  const file = [...p.rootFS.files.keys()].find((/** @type {string} */ f) => /proposals\/.*\.json$/.test(f));
  const read = () => JSON.parse(typeof p.rootFS.files.get(file) === 'string' ? p.rootFS.files.get(file) : new TextDecoder().decode(p.rootFS.files.get(file)));
  const rec = read();
  assert.deepEqual([rec.kind, 'steps' in rec, rec.redraw.letters[0].name, rec.redraw.asked.fresh], ['redraw', false, 'H', true]);
  const name = JSON.stringify((await p.run('projects'))[0].name), other = p.session.font.glyphs.O.id;
  for (const spoil of /** @type {((r: any) => void)[]} */ ([(r) => { delete r.redraw; }, (r) => { r.redraw.letters = []; }, (r) => { r.redraw.read.older = 'no'; }, (r) => { r.redraw.asked.letters = 'H'; }, (r) => { delete r.redraw.shown.respaced; }, (r) => { r.redraw.shown.respaced = [{ glyph: 'g', name: 'H', layer: 'm-bold', after: { width: 1, left: 1, right: 1 } }]; }, (r) => { delete r.redraw.outlines; }, (r) => { r.redraw.outlines = {}; }, (r) => { const [l] = r.redraw.letters, { [l.glyph]: lay } = r.redraw.outlines; l.glyph = other; r.redraw.outlines = { [other]: lay }; }, (r) => { r.redraw.letters[0].steps.push({ op: 'setWidth', glyph: 'H', args: { width: 900 } }); }, (r) => { r.redraw.letters[0].steps[0].glyph = 'O'; }, (r) => { r.redraw.letters[0].steps.at(-1).glyph = 'H'; r.redraw.letters[0].steps.at(-1).args.glyph = 'O'; }, (r) => { r.redraw.letters[0].steps.push({ op: 'setSidebearings', args: { left: 9 } }); }, (r) => { r.redraw.letters[0].steps.push({ op: 'setIntermediate', args: { id: 'i1', blend: 'H', location: { wght: 600 } } }); }, (r) => { r.redraw.letters[0].steps.push({ op: 'setIntermediate', glyph: 'H', args: { id: 'i1', blend: 'O' } }); }, (r) => { r.redraw.letters[0].name = 'O'; }, (r) => { r.redraw.shown.corrected = [{}]; }, (r) => { r.redraw.letters[0].steps = null; }])) {
    const bad = structuredClone(rec); spoil(bad);
    p.rootFS.files.set(file, new TextEncoder().encode(JSON.stringify(bad)));
    const r = await p.run(`open ${name} --discard`);
    assert.match(JSON.stringify(r.problems ?? r), /no longer applies/, String(spoil));
    assert.equal(p.session.state.proposals.size, 0);
    assert.ok(p.rootFS.files.has(file), 'the file stays');
  }
});

test('a script with a held redraw is of the newest format, and replays to the same font', async () => {
  for (const fresh of [false, true]) {
    const start = createSampleFont(), s = createSession({ font: start, glyph: 'n' });
    for (const l of ['draw H -- H', 'draw O -- O']) await runCommand(s, l);
    const id = s.font.glyphs.H.layers['m-light'].paths[0].points.find((/** @type {Point} */ n) => n.kind === 'node').id;
    for (const l of [`edit moveNodes ids=${id} dx=9 dy=0 --glyph H --master Light -- By hand`, HEAVY]) await runCommand(s, l);
    assert.doesNotMatch(s.scriptText(), /waits for the designer/);
    const line = `system redraw H${fresh ? ' --fresh' : ''}`, newest = () => [...s.state.proposals.keys()].at(-1);
    await runToolLine(s, line, { by: 'mcp' });
    // One that is refused first: working it out again leaves nothing for the script to carry.
    await runCommand(s, 'system set stem=80 --case upper');
    assert.match(String(await errorOf(() => runCommand(s, `accept ${newest()}`))), /H would be drawn otherwise now/);
    await runToolLine(s, line, { by: 'mcp' });
    await runCommand(s, `accept ${newest()}`);
    const text = (await s.scriptFile()).text;
    assert.match(text, new RegExp(`^# stemma-script ${NEWEST_FORMAT}\n`));
    const t = createSession({ font: start, glyph: 'n' });
    assert.deepEqual((await replayScript(text, { registry, run: (line, opts) => runCommand(t, line, opts) })).failures, []);
    assert.deepEqual(t.font.glyphs, s.font.glyphs);
    assert.deepEqual([...t.state.proposals.keys()], [...s.state.proposals.keys()]);
  }
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  await runCommand(s, 'draw H -- H');
  await runToolLine(s, 'system set stem=90 --case upper -- Stem', { by: 'mcp' });
  assert.doesNotMatch((await s.scriptFile()).text, new RegExp(`^# stemma-script ${NEWEST_FORMAT}\n`));
});
