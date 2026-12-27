// triage: what opening a font found, how each place is now, and the step that mends one (docs/design/triage.md, step 3 of #872).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { readAs } from '../src/store/triagePlaces.js';
import { runCommand } from '../src/agent/cli.js';
import { setup } from './support/files.js';
import { BOLD, LIGHT, N, PLIST, SMART, listing, openBroken, richFont } from './support/problemKinds.js';

/** @typedef {Awaited<ReturnType<typeof openBroken>>} Opened */
/** @typedef {{ id: string, state: string, what: string, was?: string, used?: unknown, original?: string, saved?: boolean, run?: string, repair?: any[], suggests?: number, ask?: string, otherMasters?: Record<string, number>, with?: string, note?: string }} Listed */

const BAD = '1OO';
/** The number of one attribute of the point with an id, as text that is no number. */
const badPoint = (/** @type {string} */ id, key = 'x', text = BAD) => (/** @type {string} */ t) => t.replace(new RegExp(`(<point [^>]*?${key}=")[^"]*("[^>]*identifier="${id}")`), `$1${text}$2`);
const badWidth = (/** @type {string} */ t) => t.replace(/<advance width="[^"]*"/, '<advance width="wide"');
const smartN = (k = 1) => `${LIGHT}glyphs.com.stemma.smart.${k}/n.glif`, MIDDLE = `${LIGHT}glyphs.wght500/n.glif`;

/** The states triage gives, by what each place is. @param {{ run: (line: string) => Promise<any> }} s @returns {Promise<Record<string, string>>} */
const states = async (s) => Object.fromEntries((await s.run('triage')).places.map((/** @type {Listed} */ p) => [p.what, p.state]));
/** One place, by its words. @param {{ run: (line: string) => Promise<any> }} s @param {string} what @returns {Promise<Listed>} */
async function place(s, what) {
  const hit = (await s.run('triage')).places.find((/** @type {Listed} */ p) => p.what === what);
  assert.ok(hit, `${what} is not listed`);
  return s.run(`triage ${hit.id}`);
}
/** Save, open another project and open this one again, so that only the records know. @param {Opened} s */
async function again(s) { await s.run('save'); await s.run('new Between --discard'); await s.open(); }
/** Run the step a place offers. @param {{ run: (line: string) => Promise<any> }} s @param {string} what */
async function mend(s, what) { const { run } = await place(s, what); assert.ok(run, `${what} has a step`); await s.run(run); }
const edit = (/** @type {object} */ step, why = 'Draw') => `edit ${JSON.stringify([step])} -- ${why}`;
const move = (/** @type {string} */ id, master = 'Light', dx = 7) => edit({ op: 'moveNodes', glyph: 'n', master, args: { ids: [id], dx, dy: 0, keepHandles: false } });
/** The files of a font as another program writes them. @param {Opened} s @param {string} path @param {(text: string) => string} change */
async function outside(s, path, change) {
  const text = new TextDecoder().decode(/** @type {any} */ (await s.rootFS.read(s.base + path))), now = change(text);
  assert.notEqual(now, text);
  await s.rootFS.write(s.base + path, now);
}

const X = 'the x of n/Light/n2';

test('a bad number is open, its step mends it in that master alone, and undo opens it again', async () => {
  const s = await openBroken({ [N]: badPoint('n2') });
  const bold = JSON.stringify(s.session.font.glyphs.n.layers['m-bold']);
  assert.deepEqual(await states(s), { [X]: 'open' });
  const one = await place(s, X);
  assert.deepEqual([one.was, one.used, one.saved, one.suggests], [BAD, 0, false, 100]);
  assert.deepEqual(one.repair, [{ op: 'moveNodes', glyph: 'n', master: 'Light', args: { ids: ['n2'], dx: 100, dy: 0, keepHandles: false } }]);
  await mend(s, X);
  assert.equal(s.session.font.glyphs.n.layers['m-light'].paths[0].points.find((/** @type {any} */ p) => p.id === 'n2').x, 100);
  assert.equal(JSON.stringify(s.session.font.glyphs.n.layers['m-bold']), bold);
  assert.deepEqual(await states(s), { [X]: 'mended' });
  await s.run('undo');
  assert.deepEqual(await states(s), { [X]: 'open' });
});

test('after a save the record knows it, with the original: open, then mended, in the master\'s own layer, a smart one and an intermediate one', async () => {
  // A point with no id and one of a quadratic are read again from the original just as the open read them.
  const more = (/** @type {string} */ t) => badPoint('n2')(t).replace(/ identifier="n3"/, '').replace('type="curve"', 'type="qcurve"');
  const s = await openBroken({ [N]: more, [smartN()]: more, [MIDDLE]: more }, richFont());
  const SM = 'the x of n/Light~s1/n2', IM = 'the x of n/Light~i1/n2', all = { [X]: 'open', [SM]: 'open', [IM]: 'open' };
  assert.deepEqual(await states(s), all);
  await again(s);
  assert.equal(s.files.dirty(), false);
  assert.deepEqual(await states(s), all);
  const { original } = await place(s, X);
  const [[, text]] = await s.store.readFiles({ projectId: s.id, paths: [original] });
  assert.match(text, /x="1OO"/);
  for (const what of [X, SM, IM]) await mend(s, what);
  // Nothing names an intermediate layer in a record but its folder, which another can have by now.
  assert.deepEqual(await states(s), { [X]: 'mended', [SM]: 'mended', [IM]: 'not known' });
  await again(s);
  assert.deepEqual(await states(s), { [X]: 'mended', [SM]: 'mended', [IM]: 'not known' });
  const { layers, smartLayers, intermediates } = s.session.font.glyphs.n;
  for (const l of [layers['m-light'], smartLayers['m-light'][0], intermediates.i1]) assert.equal(l.paths[0].points.find((/** @type {any} */ p) => p.id === 'n2').x, 100);
});

test('an edit of another contour leaves a place open; one of its own contour leaves it not known, with no step', async () => {
  const s = await openBroken({ [`${LIGHT}glyphs/o.glif`]: (t) => t.replace(/(<point x=")[^"]*/, `$1${BAD}`) });
  const [{ what }] = (await s.run('triage')).places;
  const [bad, other] = s.session.font.glyphs.o.layers['m-light'].paths;
  const nudge = (/** @type {string} */ id) => edit({ op: 'moveNodes', glyph: 'o', master: 'Light', args: { ids: [id], dx: 3, dy: 0 } });
  await s.run(nudge(other.points[0].id));
  assert.deepEqual(await states(s), { [what]: 'open' });
  await s.run(nudge(bad.points.at(-1).id));
  assert.deepEqual(await states(s), { [what]: 'not known' });
  const one = await place(s, what);
  assert.deepEqual([one.run, one.repair, one.ask], [undefined, undefined, undefined]);
  await again(s);
  assert.deepEqual(await states(s), { [what]: 'not known' });
});

test('two points that change ids: not known, in this open and from the record', async () => {
  const s = await openBroken({ [N]: badPoint('n2') });
  const r = await s.run(edit({ op: 'renamePoints', glyph: 'n', args: { map: { n2: 'n3', n3: 'n2' } } }));
  if (r.proposal) await s.run(`accept ${r.proposal}`);
  assert.deepEqual(await states(s), { [X]: 'not known' });
  await again(s);
  assert.deepEqual(await states(s), { [X]: 'not known' });
});

test('a drawing another program wrote again is not known, and a restore of the font as read is open once more', async () => {
  const s = await openBroken({ [N]: badPoint('n2') });
  await s.run('checkpoint AsRead');
  await s.run('new Between --discard');
  await outside(s, N, (t) => t.replace(/(<point x=")[^"]*("[^>]*identifier="n3")/, '$1333$2'));
  await s.open();
  assert.deepEqual(await states(s), { [X]: 'not known' });
  const r = await s.run('restore AsRead');
  if (r.proposal) await s.run(`accept ${r.proposal}`);
  assert.deepEqual(await states(s), { [X]: 'open' });
});

test('of a point with neither coordinate, each is mended apart', async () => {
  const s = await openBroken({ [N]: (t) => badPoint('n2')(badPoint('n2', 'y', '2O')(t)) }), Y = 'the y of n/Light/n2';
  await again(s);
  assert.deepEqual(await states(s), { [X]: 'open', [Y]: 'open' });
  await mend(s, X);
  assert.deepEqual(await states(s), { [X]: 'mended', [Y]: 'open' });
  await mend(s, Y);
  assert.deepEqual(await states(s), { [X]: 'mended', [Y]: 'mended' });
});

/** richFont with this many smart layers on n, all alike. */
function alike(count = 2) {
  const font = richFont(), { n } = font.glyphs, [one] = n.smartLayers['m-light'];
  n.smartLayers['m-light'] = Array.from({ length: count }, (_, i) => ({ ...structuredClone(one), smartId: `s${i + 1}`, location: { Height: i } }));
  return font;
}

test('smart layers that are alike: a place stays with its own layer when that is drawn on, and when an earlier one goes', async () => {
  const s = await openBroken({ [smartN(2)]: badPoint('n2') }, alike(2)), S2 = 'the x of n/Light~s2/n2';
  assert.deepEqual(await states(s), { [S2]: 'open' });
  await s.run(move('n13', 'Light~s2'));
  assert.deepEqual(await states(s), { [S2]: 'not known' }); // and never mended, as its sound twin would have it
  await s.run('undo');
  await mend(s, S2);
  assert.deepEqual(await states(s), { [S2]: 'mended' });

  const t = await openBroken({ [smartN(2)]: badPoint('n2') }, alike(3));
  await t.run('save');
  await t.run(edit({ op: 'deleteSmartLayer', args: { glyph: 'n', id: 's1' } }));
  assert.deepEqual(await states(t), { [S2]: 'open' });
  await again(t); // the folders are numbered again, so s2 is in the first
  assert.deepEqual(await states(t), { [S2]: 'open' });
  await mend(t, S2);
  assert.deepEqual(await states(t), { [S2]: 'mended' });
});

test('a smart layer whose file held no id goes by its folder, and is never called mended from a record', async () => {
  const noId = (/** @type {string} */ t) => badPoint('n2')(t).replace(/<key>com\.stemma\.smartLayerId<\/key>\s*<string>[^<]*<\/string>/, '');
  const s = await openBroken({ [smartN()]: noId }, richFont()), S1 = 'the x of n/Light~s1/n2';
  assert.deepEqual(await states(s), { [S1]: 'open' });
  await again(s);
  assert.deepEqual(await states(s), { [S1]: 'open' });
  await mend(s, S1);
  assert.deepEqual(await states(s), { [S1]: 'not known' });
});

test('a width goes by its layer: another layer\'s sound width does not mend it', async () => {
  const s = await openBroken({ [smartN()]: badWidth, [MIDDLE]: badWidth }, richFont());
  const open = { 'the width of n in Light~s1': 'open', 'the width of n in Light~i1': 'open' };
  assert.deepEqual(await states(s), open);
  await again(s);
  assert.deepEqual(await states(s), open);
  const one = await place(s, 'the width of n in Light~s1');
  assert.match(one.ask ?? '', /What should the width of n in Light~s1 be\? The file had "wide"/);
  assert.deepEqual([one.run, one.with, Object.keys(one.otherMasters ?? {})], [undefined, 'setWidth', ['Medium', 'Bold']]);
  await s.run(edit({ op: 'setWidth', glyph: 'n', master: 'Light~s1', args: { width: 540 } }));
  assert.deepEqual(await states(s), { ...open, 'the width of n in Light~s1': 'mended' });
});

test('a place follows its glyph to a new name, also when another glyph takes the old one', async () => {
  const s = await openBroken({ [N]: badPoint('n2') });
  for (const [from, to] of [['n', 'eng'], ['o', 'n']]) {
    const r = await s.run(edit({ op: 'renameGlyph', args: { glyph: from, to } }));
    if (r.proposal) await s.run(`accept ${r.proposal}`);
  }
  assert.deepEqual(await states(s), { 'the x of eng/Light/n2': 'open' });
  await again(s);
  assert.deepEqual(await states(s), { 'the x of eng/Light/n2': 'open' });
  assert.equal((await place(s, 'the x of eng/Light/n2')).repair?.[0].glyph, 'eng');
});

test('an anchor and a component go by their own names and values, and have their steps', async () => {
  const s = await openBroken({ [`${LIGHT}glyphs/nn.glif`]: (t) => t.replace(/(<anchor[^>]* x=")[^"]*/, '$12OO').replace(/(<component [^>]*xOffset=")[^"]*/, '$155O') }, richFont());
  const before = await states(s);
  assert.deepEqual(Object.values(before), ['open', 'open']);
  await again(s);
  assert.deepEqual(await states(s), before);
  for (const what of Object.keys(before)) await mend(s, what);
  assert.deepEqual(Object.values(await states(s)), ['mended', 'mended']);
  const { anchors, components } = s.session.font.glyphs.nn.layers['m-light'];
  assert.ok(anchors[0].x === 200 && components.some((/** @type {any} */ c) => c.transform[4] === 550));
});

test('a layer taken from another master mends what is a value of its own name, and leaves a point not known', async () => {
  const nn = `${LIGHT}glyphs/nn.glif`;
  const s = await openBroken({ [`${LIGHT}glyphs/o.glif`]: badPoint('n2'), [nn]: (t) => t.replace(/(<anchor[^>]* x=")[^"]*/, '$12OO') }, richFont());
  const anchor = Object.keys(await states(s)).find((w) => w.includes('anchor')) ?? '';
  for (const glyph of ['o', 'nn']) {
    const r = await s.run(edit({ op: 'setLayerFrom', glyph, args: { from: 'Bold', to: 'Light', take: 'layer', mode: 'replace' } }));
    if (r.proposal) await s.run(`accept ${r.proposal}`);
  }
  assert.deepEqual(await states(s), { 'the x of o/Light/n2': 'not known', [anchor]: 'mended' });
});

test('what a place is on has changed: a point added to its contour, another base or anchor name', async () => {
  const nn = `${LIGHT}glyphs/nn.glif`;
  const s = await openBroken({ [`${LIGHT}glyphs/v.glif`]: badPoint('n2'), [nn]: (t) => t.replace(/(<anchor[^>]* x=")[^"]*/, '$12OO').replace(/(<component [^>]*xOffset=")[^"]*/, '$155O') }, richFont());
  assert.deepEqual(Object.values(await states(s)), ['open', 'open', 'open']);
  const asRead = s.session.font, moved = structuredClone(asRead).glyphs.nn;
  moved.layers['m-light'].anchors[0].y += 7;
  for (const c of moved.layers['m-light'].components) c.transform[5] += 7;
  s.session.state.font = { ...asRead, glyphs: { ...asRead.glyphs, nn: moved } };
  assert.deepEqual(Object.values(await states(s)).sort(), ['not known', 'not known', 'open']);
  s.session.state.font = asRead;
  const now = structuredClone(s.session.font), v = now.glyphs.v.layers['m-light'].paths[0], light = now.glyphs.nn.layers['m-light'];
  v.points.push({ ...v.points[0], id: 'n99', x: 5 });
  light.anchors[0].name = 'other';
  for (const c of light.components) c.base = 'o';
  s.session.state.font = now;
  assert.deepEqual(Object.values(await states(s)), ['not known', 'not known', 'not known']);
});

test('a component whose smart values changed is another one, so it is not known', async () => {
  const s = await openBroken({ [`${LIGHT}glyphs/nn.glif`]: (t) => t.replace(/(<component [^>]*xOffset=")[^"]*/, '$155O') }, richFont()), [what] = Object.keys(await states(s));
  const now = structuredClone(s.session.font);
  for (const c of now.glyphs.nn.layers['m-light'].components) c.values = { Height: 40 };
  s.session.state.font = now;
  assert.deepEqual(await states(s), { [what]: 'not known' });
});

test('no step for a component that follows an anchor or for a width below zero, and no value of a master whose contour differs', async () => {
  const nn = `${LIGHT}glyphs/nn.glif`;
  const s = await openBroken({
    [nn]: (t) => t.replace(/(<component [^>]*xOffset=")[^"]*/, '$155O'), [`${LIGHT}glyphs/o.glif`]: (t) => t.replace(/<advance width="[^"]*"/, '<advance width="-5O"'),
    [`${LIGHT}glyphs/v.glif`]: badPoint('n2', 'x', 'wide'),
  }, richFont());
  const bent = Object.keys(await states(s)).find((w) => w.includes('component')) ?? '';
  assert.deepEqual([(await place(s, 'the width of o in Light')).run, (await place(s, 'the width of o in Light')).suggests], [undefined, -50]);
  assert.equal((await place(s, 'the width of o in Light')).note, undefined, 'a width can be set, though not to that');
  assert.ok((await place(s, bent)).run);
  assert.deepEqual(Object.keys((await place(s, 'the x of v/Light/n2')).otherMasters ?? {}), ['Medium', 'Bold']);
  const now = structuredClone(s.session.font);
  for (const c of now.glyphs.nn.layers['m-light'].components) c.bind = { mode: 'live', anchor: 'top' };
  now.glyphs.v.layers['m-bold'].paths[0].points.pop();
  s.session.state.font = now;
  assert.equal((await place(s, bent)).run, undefined);
  assert.match((await place(s, bent)).note ?? '', /No step is offered for this one/);
  assert.deepEqual(Object.keys((await place(s, 'the x of v/Light/n2')).otherMasters ?? {}), ['Medium']);
});

test('a smart layer whose file is missing is open until the glyph\'s smart layers change', async () => {
  const s = await openBroken({ [`${LIGHT}glyphs.${SMART}/contents.plist`]: (t) => t.replace('n.glif', 'gone.glif') }, alike(2));
  const [what] = Object.keys(await states(s));
  assert.deepEqual(await states(s), { [what]: 'open' });
  await s.run(edit({ op: 'addSmartLayer', args: { glyph: 'n', location: { Height: 50 } } }));
  assert.deepEqual(await states(s), { [what]: 'not known' });
});

test('one place in this open and in a record is listed once, as this open has it', async () => {
  const s = await openBroken({ [N]: badPoint('n2'), [smartN()]: badWidth }, richFont());
  await s.run('save');
  const kept = await place(s, X);
  assert.match(kept.original ?? '', /^originals\/[0-9a-f]{64}\.glif$/);
  assert.equal(kept.saved, undefined);
  // The record names no layer: only the session that read the font knows it.
  assert.ok((await changeRecord(s, () => undefined)).places.every((/** @type {any} */ p) => !('layer' in p)));
  await s.run('new Between --discard');
  await outside(s, N, badPoint('n2', 'x', '2OO'));
  await s.open();
  const { places } = await s.run('triage');
  assert.deepEqual(places.map((/** @type {Listed} */ p) => [p.what, p.was, p.saved]), [[X, '2OO', false], ['the width of n in Light~s1', 'wide', undefined]]);
});

test('kerning, a code point and a lib entry', async () => {
  const s = await openBroken({
    [`${LIGHT}kerning.plist`]: () => PLIST('<key>n</key><dict><key>o</key><string>-3O</string></dict>'),
    [N]: (t) => t.replace('hex="006E"', 'hex="OO6E"').replace(/<lib>\s*<dict>/, '$&<key>x.y</key><real>1e999</real>'),
  });
  const list = await states(s);
  assert.deepEqual(new Set(Object.values(list)), new Set(['open']));
  assert.equal(Object.keys(list).length, 3);
  await mend(s, 'the kerning of n and o in Light');
  assert.equal(s.session.font.masters[0].kerning.n.o, -30);
  assert.equal((await states(s))['the kerning of n and o in Light'], 'mended');
  await s.run(edit({ op: 'setUnicodes', args: { glyph: 'n', unicodes: ['006E'] } }));
  assert.equal((await states(s))['a code point of n in Light'], 'mended');
});

test('a glyph whose file is missing is open until the glyph is drawn, and what no step mends is kept', async () => {
  const s = await openBroken({ [`${LIGHT}glyphs/contents.plist`]: (t) => listing(t, ['lost']), 'proof/samples.json': () => '{bad' });
  assert.deepEqual(await states(s), { 'the file of lost in Light': 'open', 'samples.json': 'kept' });
  assert.match((await place(s, 'the file of lost in Light')).note ?? '', /Put the file back/);
  // Another glyph by that name is not the one that is missing.
  await s.run(edit({ op: 'renameGlyph', args: { glyph: 'v', to: 'lost' } }));
  assert.equal((await states(s))['the file of lost in Light'], 'not known');
  await s.run('undo');
  await s.run(edit({ op: 'createGlyph', args: { name: 'lost' } }));
  assert.equal((await states(s))['the file of lost in Light'], 'mended');
});

test('a treatment that was left out is open until the layer\'s treatments change, since the next one gets its id', async () => {
  const left = '<key>com.stemma.treatments</key><array><dict><key>id</key><string>t1</string><key>type</key><string>treatment:ink-trap</string><key>target</key><dict><key>node</key><string>n19</string></dict><key>params</key><dict><key>depth</key><real>2O</real></dict></dict></array>';
  const s = await openBroken({ [N]: (t) => t.replace(/<lib>\s*<dict>/, `$&${left}`) });
  const [what] = Object.keys(await states(s));
  assert.deepEqual(await states(s), { [what]: 'open' });
  await again(s);
  assert.deepEqual(await states(s), { [what]: 'open' });
  await s.run(edit({ op: 'attachTreatment', glyph: 'n', master: 'Light', args: { type: 'inkTrap', target: { node: 'n4' }, params: { depth: 5 } } }));
  assert.equal(s.session.font.glyphs.n.layers['m-light'].treatments[0].id, 't1');
  assert.deepEqual(await states(s), { [what]: 'not known' });
});

test('kerning follows its glyphs to their new names, and from a record has no step', async () => {
  const pair = { [`${LIGHT}kerning.plist`]: () => PLIST('<key>n</key><dict><key>o</key><string>-3O</string></dict>') };
  const rename = async (/** @type {any} */ s, /** @type {string} */ glyph, /** @type {string} */ to) => { const r = await s.run(edit({ op: 'renameGlyph', args: { glyph, to } })); if (r.proposal) await s.run(`accept ${r.proposal}`); };
  const s = await openBroken(pair);
  for (const [from, to] of [['n', 'eng'], ['o', 'n'], ['v', 'o']]) await rename(s, from, to);
  const NOW = 'the kerning of eng and n in Light';
  assert.deepEqual((await place(s, NOW)).repair, [{ op: 'setKerningPair', args: { first: 'eng', second: 'n', value: -30, masters: ['Light'] } }]);
  await mend(s, NOW);
  assert.deepEqual(await states(s), { [NOW]: 'mended' });
  await rename(s, 'eng', 'm');
  assert.deepEqual(await states(s), { 'the kerning of m and n in Light': 'mended' });

  const gone = await openBroken(pair);
  await gone.run(edit({ op: 'deleteGlyph', args: { glyph: 'o' } }));
  assert.deepEqual(Object.values(await states(gone)), ['not known']);

  const r = await openBroken(pair), P = 'the kerning of n and o in Light';
  await again(r);
  const one = await place(r, P);
  assert.deepEqual([one.state, one.run, one.repair], ['open', undefined, undefined]);
  assert.match(one.note ?? '', /by the names they had then/);
  await r.run(edit({ op: 'setKerningPair', args: { first: 'n', second: 'o', value: -30, masters: ['Light'] } }));
  assert.deepEqual(await states(r), { [P]: 'not known' });
});

test('a name in the kerning that no glyph had is not that of one read under another, and a row that is no list of pairs goes by its glyph', async () => {
  const change = (/** @type {any} */ s, /** @type {(font: any) => void} */ fn) => { const font = structuredClone(s.session.font); fn(font); s.session.state.font = font; };
  const call = (/** @type {any} */ f, /** @type {string} */ from, /** @type {string} */ to) => { f.glyphs[to] = { ...f.glyphs[from], name: to }; delete f.glyphs[from]; };
  const only = async (/** @type {any} */ s) => Object.values(await states(s));
  const kern = (/** @type {string} */ rows) => openBroken({ [`${LIGHT}kerning.plist`]: () => PLIST(rows), [`${LIGHT}groups.plist`]: () => PLIST('<key>public.kern1.x</key><array><string>v</string></array>') });

  const s = await kern('<key>zed</key><dict><key>o</key><string>-4O</string></dict>'), asRead = s.session.font;
  assert.deepEqual(await only(s), ['open']);
  change(s, (f) => { call(f, 'v', 'zed'); f.masters[0].kerning = { zed: { o: -15 } }; });
  assert.deepEqual(await only(s), ['not known']);
  s.session.state.font = asRead;
  change(s, (f) => { f.glyphs.zed = { ...structuredClone(f.glyphs.v), name: 'zed', id: 'new' }; f.masters[0].kerning = { zed: { o: -40 } }; });
  assert.deepEqual(await only(s), ['mended']);

  const row = await kern('<key>n</key><array><integer>1</integer></array>');
  await again(row);
  await row.run(edit({ op: 'setKerningPair', args: { first: 'n', second: 'v', value: -20, masters: ['Light'] } }));
  assert.deepEqual(await only(row), ['not known']);
  const here = await kern('<key>n</key><array><integer>1</integer></array>');
  change(here, (f) => { call(f, 'n', 'eng'); call(f, 'o', 'n'); f.masters[0].kerning = { n: { v: -20 } }; });
  assert.deepEqual(await only(here), ['open']);

  const group = await kern('<key>public.kern1.x</key><dict><key>o</key><string>-4O</string></dict>');
  change(group, (f) => { f.masters[0].groups = {}; });
  assert.deepEqual(await only(group), ['not known']);
});

test('many kerning pairs are judged in one pass over the glyphs', async () => {
  const row = Array.from({ length: 4000 }, (_, i) => `<key>g${i}</key><string>-3O</string>`).join('');
  const s = await openBroken({ [`${LIGHT}kerning.plist`]: () => PLIST(`<key>n</key><dict>${row}</dict>`) });
  const { glyphs } = s.session.font, seen = { times: 0 };
  s.session.state.font = { ...s.session.font, glyphs: new Proxy(glyphs, { ownKeys: (t) => { seen.times++; return Reflect.ownKeys(t); } }) };
  assert.equal((await s.run('triage')).open, 4000);
  assert.ok(seen.times < 20, `the glyphs were listed ${seen.times} times`);
});

test('a missing glyph from a record, or one that is gone, is not known', async () => {
  const s = await openBroken({ [`${LIGHT}glyphs/contents.plist`]: (t) => t.replace('>o.glif<', '>gone.glif<').replace('<dict>', '<dict><key>lost</key><string>lost.glif</string>') });
  await again(s);
  const missing = async () => (await s.run('triage')).places.filter((/** @type {any} */ p) => p.kind === 'missing').map((/** @type {Listed} */ p) => p.state).sort();
  assert.deepEqual(await missing(), ['open', 'open']);
  await s.run(edit({ op: 'createGlyph', args: { name: 'lost' } }));
  await s.run(edit({ op: 'deleteGlyph', args: { glyph: 'o' } }));
  assert.deepEqual(await missing(), ['not known', 'not known']);
});

test('the plists of a master, and an axis limit', async () => {
  const s = await openBroken({
    [`${LIGHT}fontinfo.plist`]: (t) => t.replace('<dict>', '<dict><key>italicAngle</key><real>1e999</real>').replace(/(<key>xHeight<\/key>\s*)<[a-z]+>[^<]*<\/[a-z]+>/, '$1<real>1e999</real>'),
    [`${LIGHT}lib.plist`]: (t) => t.replace('<dict>', '<dict><key>x.y</key><real>1e999</real>'),
    [`${LIGHT}groups.plist`]: () => PLIST('<key>public.kern1.x</key><array><real>1OO</real></array>'),
    'sources/StemmaTest.designspace': (t) => t.replace(/maximum="[^"]*"/, 'maximum="7OO"').replace('xvalue="700"', 'xvalue="7OO"'),
  });
  const list = await states(s);
  assert.equal(Object.keys(list).length, 6);
  assert.deepEqual(new Set(Object.values(list)), new Set(['open']));
  const state = async (/** @type {string} */ part) => Object.entries(await states(s)).filter(([w]) => w.includes(part)).map(([, x]) => x);
  const change = (/** @type {(font: any) => void} */ fn) => { const font = structuredClone(s.session.font); fn(font); s.session.state.font = font; };
  const asRead = s.session.font;
  change((f) => { const m = f.masters[0]; m.metrics.xHeight = 500; m.ufo.fontinfo.italicAngle = -5; m.ufo.lib['x.y'] = 1; m.groups = { 'public.kern1.x': ['n'] }; f.designspace.axes[0].maximum = 800; });
  for (const part of ['xHeight', 'italicAngle', 'x.y', 'kern1', 'maximum']) assert.deepEqual(await state(part), ['mended'], part);
  // The way to a source names no one value, so it is not known once a place in the designspace changed.
  assert.deepEqual(await state('sources source'), ['not known']);
  s.session.state.font = asRead;
  change((f) => { f.masters.shift(); f.designspace.axes = []; });
  assert.deepEqual(new Set(Object.values(await states(s))), new Set(['not known']));
});

test('the list has what is open first, and what is mended has no step', async () => {
  const s = await openBroken({ [N]: badPoint('n2'), [`${LIGHT}glyphs/o.glif`]: badWidth, [`${LIGHT}glyphs/v.glif`]: badPoint('n2'), 'proof/samples.json': () => '{bad' });
  await mend(s, X);
  await s.run(edit({ op: 'moveNodes', glyph: 'v', master: 'Light', args: { ids: ['n3'], dx: 9, dy: 0 } }));
  assert.deepEqual((await s.run('triage')).places.map((/** @type {Listed} */ p) => p.state), ['open', 'not known', 'kept', 'mended']);
  const one = await place(s, X);
  assert.deepEqual([one.run, one.ask, one.suggests], [undefined, undefined, undefined]);
});

test('a width in a layer that is not the master\'s own, from a record: an intermediate one is never called mended, and with no copy none is known', async () => {
  const s = await openBroken({ [MIDDLE]: badWidth, [smartN()]: badWidth }, richFont());
  await again(s);
  await s.run(edit({ op: 'setWidth', glyph: 'n', master: 'Light~i1', args: { width: 540 } }));
  assert.equal((await states(s))['the width of n in Light~i1'], 'not known');
  await s.run('undo');
  await changeRecord(s, (r) => { for (const f of r.files) f.kept = false; });
  const { places } = await s.run('triage');
  assert.deepEqual(places.map((/** @type {Listed} */ p) => [p.what, p.state]), Array(2).fill(['the width of n in a layer of Light', 'not known']));
  for (const glyph of ['nn', 'n']) await s.run(edit({ op: 'deleteGlyph', args: { glyph } }));
  assert.match((await s.run('triage')).places[0].what, /^the width of a glyph that is gone in /);
});

test('a missing file of a glyph that another master draws goes by the glyph, and one in an intermediate layer by that layer', async () => {
  const s = await openBroken({ [`${LIGHT}glyphs/contents.plist`]: (t) => t.replace('>o.glif<', '>gone.glif<'), [`${LIGHT}glyphs.wght500/contents.plist`]: (t) => t.replace('>n.glif<', '>gone.glif<') }, richFont());
  const missing = async () => (await s.run('triage')).places.filter((/** @type {any} */ p) => p.kind === 'missing').map((/** @type {Listed} */ p) => p.state);
  assert.deepEqual(await missing(), ['open', 'open']);
  const font = structuredClone(s.session.font);
  font.glyphs.o.layers['m-light'] = structuredClone(font.glyphs.o.layers['m-bold']);
  font.glyphs.n.intermediates = { i1: structuredClone(font.glyphs.n.layers['m-light']) };
  s.session.state.font = font;
  assert.deepEqual(await missing(), ['mended', 'mended']);
});

test('a point\'s type and an opened contour count as a change, a height has no step, and a lib entry that is there again is mended', async () => {
  const s = await openBroken({ [N]: (t) => badPoint('n2')(t).replace('<advance ', '<advance height="7OO" ').replace(/<lib>\s*<dict>/, '$&<key>x.y</key><real>1e999</real>') });
  const asRead = s.session.font, LIB = 'lib x.y of n in Light';
  assert.deepEqual([(await place(s, 'the height of n in Light')).run, (await place(s, 'the height of n in Light')).suggests], [undefined, 700]);
  /** @type {[string, string, (layer: any) => void][]} */
  const changes = [[X, 'not known', (l) => { l.paths[0].points.at(-1).nodeType = 'g2'; }], [X, 'not known', (l) => { l.paths[0].closed = false; }], [LIB, 'mended', (l) => { l.lib = { ...l.lib, 'x.y': 3 }; }]];
  for (const [what, state, change] of changes) {
    assert.equal((await states(s))[what], 'open');
    const font = structuredClone(asRead);
    change(font.glyphs.n.layers['m-light']);
    s.session.state.font = font;
    assert.equal((await states(s))[what], state, String(change));
    s.session.state.font = asRead;
  }
});

test('the same point in another glyph or another layer is another place', async () => {
  const s = await openBroken({ [`${LIGHT}glyphs/o.glif`]: badPoint('n2'), [MIDDLE]: badPoint('n2'), [smartN()]: badWidth }, richFont());
  await s.run('save');
  await s.run('new Between --discard');
  await outside(s, N, badPoint('n2'));
  // The smart layer's folder can be another layer's by now, so another text there is another place.
  await outside(s, smartN(), (t) => t.replace(/<advance width="[^"]*"/, '<advance width="6OO"'));
  await s.open();
  assert.equal((await s.run('triage')).places.filter((/** @type {Listed} */ p) => p.what.startsWith('the width')).length, 2);
  assert.deepEqual(Object.keys(await states(s)).filter((w) => w.startsWith('the x')).sort(), ['the x of n/Light/n2', 'the x of n/Light~i1/n2', 'the x of o/Light/n2']);
});

test('what no save loses is only counted', async () => {
  const s = await openBroken({ [`${BOLD}glyphs/o.glif`]: (t) => t.replace(/<point[^>]*\/>\s*(?=<\/contour>)/, '') });
  const r = await s.run('triage');
  assert.deepEqual([r.problems, r.places, r.listedOnly], [0, [], [{ kind: 'masters-differ', count: 1, see: 'check' }]]);
});

test('a long list is cut, and --from shows the rest', async () => {
  let k = 0;
  const s = await openBroken({ [N]: (t) => t.replace(/ (x|y)="[^"]*"/g, (_, key) => ` ${key}="${k++}O"`) });
  const first = await s.run('triage');
  assert.ok(first.problems > 25 && first.places.length === 20);
  assert.equal(first.more, `${first.problems - 20} more: triage --from 21`);
  const rest = await s.run('triage --from 21');
  const ids = [...first.places, ...rest.places].map((/** @type {Listed} */ p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  await assert.rejects(() => s.run(`triage --from ${first.problems + 1}`), /1 to \d+, such as triage --from 21/);
  await assert.rejects(() => s.run('triage --from x'), /--from is the number of a place/);
  await assert.rejects(() => s.run('triage xffffffffffff'), /no problem xffffffffffff\. triage lists them with their ids, such as x/);
  for (const line of ['triage x1 x2', 'triage --from']) await assert.rejects(() => s.run(line), /or one id/, line);
  const start = ids.map((id) => id.slice(0, 2)).find((d, i, all) => all.indexOf(d) !== i);
  await assert.rejects(() => s.run(`triage ${start}`), /is the beginning of \d+ ids/);
});

/** Change what a saved project's record says. @param {Opened} s @param {(record: any) => unknown} change */
async function changeRecord(s, change) {
  const path = (await s.rootFS.list(s.base)).find((p) => /originals\/[0-9A-Z]{26}\.json$/.test(p)) ?? '';
  const record = JSON.parse(new TextDecoder().decode(/** @type {any} */ (await s.rootFS.read(path))));
  await s.rootFS.write(path, JSON.stringify(change(record) ?? record));
  return record;
}

test('a record: no copy, a damaged copy, a settle, one that was emptied and one of another shape', async () => {
  const broken = async () => { const s = await openBroken({ [N]: badPoint('n2') }); await again(s); return s; };
  const bare = await broken();
  await changeRecord(bare, (r) => { for (const f of r.files) f.kept = false; });
  assert.deepEqual(await states(bare), { [X]: 'not known' });

  const damaged = await broken(), { original } = await place(damaged, X);
  await damaged.rootFS.write(damaged.base + original, '<glyph');
  assert.deepEqual(await states(damaged), { [X]: 'not known' });

  const settled = await broken(), { problemIds } = await import('../src/core/problemIds.js');
  const [id] = await problemIds((await changeRecord(settled, () => undefined)).places);
  await changeRecord(settled, (r) => { r.settled = [{ id, t: '2027-01-01T00:00:00Z', settled: true }]; });
  assert.deepEqual(await states(settled), { [X]: 'settled' });
  // The same text found again by an open keeps its settle, as the same value stands in for it.
  await settled.run('new Between --discard');
  await outside(settled, N, badPoint('n2'));
  await settled.open();
  assert.deepEqual(await states(settled), { [X]: 'settled' });
  await changeRecord(settled, (r) => { r.places[0].used = 7; });
  assert.deepEqual(await states(settled), { [X]: 'open' });
  await changeRecord(settled, (r) => { r.places[0].used = 0; r.settled.push({ id, t: '2027-01-02T00:00:00Z', settled: false }); });
  assert.deepEqual(await states(settled), { [X]: 'open' });

  const gone = await broken(), record = await changeRecord(gone, () => undefined);
  await gone.rootFS.write(`${gone.base}originals/emptied.json`, JSON.stringify({ version: 1, ids: [record.id] }));
  assert.equal((await gone.run('triage')).problems, 0);

  /** @type {((record: any) => any)[]} */
  const shapes = [() => ({ version: 9, places: 'later' }), (r) => { r.files = [null]; }, (r) => { r.files.push(null); }, (r) => { delete r.files; }, (r) => { r.places[0].at = ['lib', 5]; }, (r) => { r.places[0].glyph = {}; }, (r) => { r.places[0].layer = {}; }, (r) => { r.places[0].used = {}; }];
  for (const change of shapes) {
    const odd = await broken();
    await changeRecord(odd, change);
    const said = await odd.run('triage');
    assert.deepEqual([said.problems, said.incomplete?.map((/** @type {string} */ t) => t.replace(/[0-9A-Z]{26}/, 'ID'))], [0, ['1 record in originals/ could not be read, damaged or of another version of Stemma: ID.json.']], String(change));
  }
  const short = await broken();
  await changeRecord(short, (r) => { delete r.places[0].point; r.places[0].at = ['lib']; });
  assert.deepEqual(Object.values(await states(short)), ['open']);
});

test('triage changes nothing, a CI run may ask it, and an answer for another project is refused', async () => {
  const s = await openBroken({ [N]: badPoint('n2') });
  const font = s.session.font, files = [...s.rootFS.files].map(([p, d]) => [p, String(d)]), { undoStack } = s.session.state;
  await s.run('triage');
  await s.session.asCaller('ci', () => runCommand(s.session, 'triage'), { untilSettled: true });
  await place(s, X);
  assert.ok(s.session.font === font && s.session.state.undoStack === undoStack && !undoStack.length);
  assert.deepEqual([...s.rootFS.files].map(([p, d]) => [p, String(d)]), files);

  const { readFiles } = s.store;
  s.store.readFiles = async (/** @type {any} */ ask) => { const r = await readFiles(ask); await s.run('new Between --discard'); return r; };
  await assert.rejects(() => s.run('triage'), /another project was opened meanwhile/);
});

test('a font that was never opened from files has nothing to list', async () => {
  const s = setup({ font: createSampleFont() });
  assert.deepEqual(await s.run('triage'), { problems: 0, places: [], notes: ['Opening found nothing that a save would lose, and no record does.'] });
});

test('only a text that can mean one number is read as it', () => {
  const value = (/** @type {string | undefined} */ was) => readAs(was)?.value ?? null;
  assert.deepEqual(['1OO', '-3o', 'l2', '\u221240', '12,5', ' 5O '].map(value), [100, -30, 12, -40, 12.5, 50]);
  assert.deepEqual([undefined, '', 'O', 'wide', '1e999', '1,000', '100', '1OOOOO', '12px', 'nan', '1.2.3O'].map(value), Array(11).fill(null));
});
