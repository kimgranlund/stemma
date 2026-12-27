// A restore of a checkpoint with a glyph whose copy cannot be read: that glyph stays and the others go back, or nothing does (#872).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryFS } from '../src/store/fs.js';
import { planRestore, objectPath } from '../src/store/checkpoints.js';
import { fontAfter } from '../src/store/unreadCopies.js';
import { setup } from './support/files.js';
import { profileFont } from './helpers.js';

/** @typedef {{ op: string, args: Record<string, any>, glyph?: string, master?: string }} Plain */
/** A step, or what gives it for the font as it stands or changes that font by itself. @typedef {Plain | ((s: any) => Plain | void)} Step */
const edit = (/** @type {any} */ s, /** @type {Plain} */ { glyph, master, ...step }, opts = {}) => s.tools.edit([step], { ...opts, ...(glyph ? { glyph } : {}), ...(master ? { master, allMasters: false } : {}) });
const all = (/** @type {any} */ s, /** @type {Step[]} */ steps) => { for (const st of steps) { const step = typeof st === 'function' ? st(s) : st; if (step) edit(s, step); } };
const width = (/** @type {string} */ glyph, /** @type {number} */ value, master = 'm-light') => ({ op: 'setWidth', args: { width: value }, glyph, master });
const im = (/** @type {string} */ glyph, wght = 400) => ({ op: 'addIntermediate', args: { glyph, master: 'Light', location: { wght }, copy: 'master' } });
const smart = (/** @type {string} */ glyph) => [{ op: 'addGlyphAxis', args: { glyph, name: 'Fat', min: 0, max: 200 } }, { op: 'addSmartLayer', args: { glyph, location: { Fat: 100 } } }];
const text = (/** @type {any} */ b) => new TextDecoder().decode(b);

/** The checkpoint's record of a glyph. @param {any} rootFS @param {string} name */
const recordOf = (rootFS, name) => {
  const [path] = [...rootFS.files.keys()].filter((p) => p.includes('/history/checkpoints/'));
  return /** @type {any} */ (Object.values(JSON.parse(text(rootFS.files.get(path))).glyphs).find((/** @type {any} */ g) => g.name === name));
};
const HOW = /** @type {Record<string, (t: string) => string | null>} */ ({
  number: (t) => t.replace(/<advance width="[^"]*"/, '<advance width="1e999"'),
  'cut off': (t) => t.slice(0, t.length / 2),
  'another file': () => '<plist/>',
  missing: () => null,
});
/** Spoil a copy in objects/. @param {any} rootFS @param {string} name @param {string} how @param {(rec: any) => string} [which] */
function spoil(rootFS, name, how, which = (rec) => rec.masters['m-light']) {
  const at = [...rootFS.files.keys()].find((p) => p.endsWith(objectPath(which(recordOf(rootFS, name))))), was = text(rootFS.files.get(at)), now = HOW[how](was);
  assert.ok(at && now !== was);
  if (now === null) rootFS.files.delete(at); else rootFS.files.set(at, new TextEncoder().encode(now));
}
/**
 * A font as `there` makes it, a checkpoint Good of it, n spoiled in Light, then `since`.
 * @param {{ there?: Step[], since?: Step[], how?: string, glyph?: string, which?: (rec: any) => string }} opts
 */
async function spoiled({ there = [], since = [], how = 'number', glyph = 'n', which } = {}) {
  const rootFS = createMemoryFS(), t = setup({ rootFS });
  all(t.session, there);
  await t.run('checkpoint Good');
  spoil(rootFS, glyph, how, which);
  all(t.session, since);
  return { ...t, s: t.session, rootFS };
}
const names = async (/** @type {any} */ t) => (await t.run('checkpoints')).map((/** @type {any} */ c) => c.name);
/** Refused whole: nothing changed, no checkpoint and no proposal left behind. @param {any} t @param {RegExp} said */
async function refused(t, said) {
  const before = t.s.font;
  await assert.rejects(t.run('restore Good'), (/** @type {any} */ err) => {
    assert.match(err.message, /^restore: Good has copies that cannot be read, so none of it was put back and your font is as it was\. /);
    assert.match(err.message, said);
    assert.match(err.message, / another checkpoint, one made before (that glyph|those glyphs) went wrong\.$/);
    assert.match(err.message, /Everything else is as it was/.test(err.message) ? /then already\. Restore another/ : /while the rest goes back\. Put that right and restore Good again, or restore another/);
    assert.equal(err.code, 'unreadable-copy');
    return true;
  });
  assert.equal(t.s.font, before);
  assert.deepEqual([await names(t), t.s.state.proposals.size], [['Good'], 0]);
}
const part = (/** @type {string} */ glyph) => ({ op: 'createGlyph', args: { glyph } });
const NOW = [width('n', 701), width('o', 702)];

test('a glyph whose copy cannot be read stays as it is, and the others go back in one step', async () => {
  const places = /** @type {[string, Step[], (rec: any) => string, RegExp][]} */ ([
    ['the default master, which holds the glyph fields', [], (r) => r.masters['m-light'], /^n in Light: /],
    ['the other master', [], (r) => r.masters['m-bold'], /^n in Bold: /],
    ['an intermediate layer', [im('n')], (r) => r.intermediates.i1.object, /^n in Light: the intermediate layer .*, /],
    ['a smart layer', smart('n'), (r) => r.smartLayers['m-light'][0], /^n in Light: a smart layer, /],
  ]);
  const says = { number: /the width \(1e999\)$/, 'cut off': /the copy is not a whole glyph file$/, 'another file': /the copy is not a whole glyph file$/, missing: /the copy is missing from objects\/$/ };
  for (const [place, there, which, where] of places) for (const [how, what] of Object.entries(says)) {
    const t = await spoiled({ there, how, which }), o = JSON.stringify(t.s.font.glyphs.o.layers);
    all(t.s, NOW);
    const { n } = t.s.font.glyphs, was = t.s.font, r = await t.run('restore Good');
    assert.deepEqual([r.applied, r.kept, r.changed], [true, ['n'], ['o']], `${place}, ${how}`);
    assert.equal(JSON.stringify(t.s.font.glyphs.o.layers), o);
    assert.equal(t.s.font.glyphs.n, n, 'the same object');
    const said = String(r.warnings[0]).match(/^notInCheckpoint: n stays as it is now: its copy in Good cannot be read \((.*)\)\. Undo takes the whole restore back once it is in the font, and the checkpoint Before restore Good holds the font as it was when the restore was made\.$/);
    assert.ok(said, r.warnings[0]);
    assert.match(said[1], where);
    assert.match(said[1], what);
    assert.deepEqual(await names(t), ['Good', 'Before restore Good']);
    t.s.tools.history('undo');
    assert.deepEqual([t.s.font.glyphs.n, t.s.font.glyphs.o], [was.glyphs.n, was.glyphs.o]);
  }
});

test('the project fields go back too, and the note names those the kept glyph was drawn for', async () => {
  const t = await spoiled({ since: NOW }), f = t.s.font;
  t.s.state.font = { ...f, masters: f.masters.map((/** @type {any} */ m, /** @type {number} */ i) => (i ? m : { ...m, metrics: { ...m.metrics, xHeight: 520 } })) };
  const r = await t.run('restore Good');
  assert.deepEqual([r.kept, t.s.font.masters[0].metrics.xHeight], [['n'], 500]);
  assert.match(r.warnings[0], / n was drawn for the line metrics of now, and Good has other ones\. Undo/);
  /** @type {[RegExp, (f: any) => any][]} */
  const others = [
    [/for the line metrics of now/, (f) => ({ masters: f.masters.map((/** @type {any} */ m) => ({ ...m, zones: { ...m.zones, xHeight: 14 } })) })],
    [/for the places of the masters of now/, (f) => ({ masters: f.masters.map((/** @type {any} */ m, /** @type {number} */ i) => (i ? { ...m, location: { ...m.location, wght: 720 } } : m)) })],
    [/for the kerning of now/, (f) => ({ masters: f.masters.map((/** @type {any} */ m) => ({ ...m, kerning: { ...m.kerning, n: { o: -7 } } })) })],
    [/for the kerning of now/, (f) => ({ masters: f.masters.map((/** @type {any} */ m) => ({ ...m, groups: { ...m.groups, 'public.kern1.n': ['n'] } })) })],
    [/for the axes of now/, () => ({ designspace: { axes: [{ name: 'Weight', tag: 'wght', minimum: 200, default: 300, maximum: 800, inner: '' }] } })],
  ];
  for (const [said, change] of others) {
    const one = await spoiled({ since: NOW });
    one.s.state.font = { ...one.s.font, ...change(one.s.font) };
    assert.match((await one.run('restore Good')).warnings[0], said);
  }
});

test('the note names what differs, not another order of the same keys', async () => {
  const turned = (/** @type {any} */ o) => Object.fromEntries(Object.entries(o ?? {}).reverse());
  const t = await spoiled({ there: [(s) => { s.state.font = { ...s.font, designspace: { ...s.font.designspace, axes: [{ name: 'Weight', tag: 'wght', minimum: 300, default: 300, maximum: 700, inner: '' }] } }; }], since: NOW }), f = t.s.font;
  t.s.state.font = { ...f, designspace: { ...f.designspace, axes: f.designspace.axes.map(turned) }, masters: f.masters.map((/** @type {any} */ m) => ({ ...m, metrics: turned(m.metrics), zones: turned(m.zones), kerning: { ...m.kerning, n: { o: -31 } } })) };
  assert.match((await t.run('restore Good')).warnings[0], / n was drawn for the kerning of now, /);
});

test('nothing else to put back: refused; an order or a deletion alone goes back', async () => {
  await refused(await spoiled({ since: [width('n', 701)] }), /Everything else is as it was then already\. Restore/);
  const t = await spoiled({ since: [width('n', 701), part('extra')] });
  const r = await t.run('restore Good');
  assert.deepEqual([r.kept, r.deleted, t.s.font.glyphs.extra], [['n'], ['extra'], undefined]);
  // A copy that cannot be read of a glyph that is as it was then is not looked at.
  const same = await (await spoiled({ how: 'missing', since: [width('o', 702)] })).run('restore Good');
  assert.deepEqual([same.kept, same.changed], [undefined, ['o']]);
});

test('a glyph that is gone, renamed or was made for other masters cannot stay: refused before anything is saved', async () => {
  await refused(await spoiled({ since: [{ op: 'deleteGlyph', args: { glyph: 'n' } }, width('o', 702)] }), /n is not in the font now, so n cannot stay as it is while the rest goes back/);
  await refused(await spoiled({ since: [{ op: 'renameGlyph', args: { glyph: 'n', to: 'en' } }, width('o', 702)] }), /n is called en now/);
  await refused(await spoiled({ since: [{ op: 'addMaster', args: { name: 'Medium', location: { wght: 500 }, copy: 'interpolate' } }] }), /the font has other masters now than Good/);
});

test('an intermediate layer of the kept glyph must be in the list that goes back, at the same place', async () => {
  await refused(await spoiled({ since: [im('n'), width('o', 702)] }), /the intermediate layer .* of n is not listed in Good/);
  await refused(await spoiled({ there: [im('n')], since: [{ op: 'setIntermediate', args: { id: 'i1', location: { wght: 450 } } }, ...NOW] }), /the intermediate layer .* of n is at another place in Good/);
  // Another place on an axis that only the checkpoint has.
  const wide = (/** @type {number | null} */ wdth) => (/** @type {any} */ s) => {
    const { designspace: d, masters } = s.font, at = (/** @type {any} */ l, /** @type {number} */ v) => { const { wdth: _w, ...rest } = l; return wdth === null ? rest : { ...rest, wdth: v }; };
    const axes = [{ name: 'Weight', tag: 'wght', minimum: 300, default: 300, maximum: 700 }, ...(wdth === null ? [] : [{ name: 'Width', tag: 'wdth', minimum: 100, default: 100, maximum: 120 }])];
    s.state.font = { ...s.font, masters: masters.map((/** @type {any} */ m) => ({ ...m, location: at(m.location, 100) })), designspace: { ...d, axes, intermediates: d.intermediates.map((/** @type {any} */ x) => ({ ...x, location: at(x.location, wdth ?? 0) })) } };
  };
  await refused(await spoiled({ there: [im('n'), wide(110)], since: [wide(null), ...NOW] }), /the intermediate layer .* of n is at another place in Good/);
  // And on one that only the font of now has.
  await refused(await spoiled({ there: [im('n'), wide(null)], since: [wide(110), ...NOW] }), /the intermediate layer .* of n is at another place in Good/);
  // i1 again, at the same place, in the other master.
  const bold = { ...im('n'), args: { ...im('n').args, master: 'Bold' } };
  await refused(await spoiled({ there: [im('n')], since: [{ op: 'deleteIntermediate', args: { id: 'i1' } }, bold, ...NOW] }), /the intermediate layer .* of n is at another place in Good/);
  const t = await spoiled({ there: [im('n')], since: [...NOW, width('n', 640, 'm-light~i1')] });
  assert.deepEqual([(await t.run('restore Good')).kept, t.s.font.glyphs.n.intermediates.i1.width], [['n'], 640]);
});

const place = (/** @type {string} */ host, /** @type {string} */ base, /** @type {string | undefined} */ master = undefined) => ({ op: 'addComponent', args: { base }, glyph: host, master });

const comp = (/** @type {string} */ id, /** @type {string} */ base, /** @type {Record<string, number> | undefined} */ values = undefined) => ({ id, base, transform: [1, 0, 0, 1, 0, 0], ...(values ? { values } : {}) });
/** Components no operation would leave there, as a file can hold them. @param {any} s @param {string} name @param {string} master @param {any[]} components @param {string} [sub] */
function put(s, name, master, components, sub) {
  const g = s.font.glyphs[name], next = sub ? { ...g, intermediates: { ...g.intermediates, [sub]: { ...g.intermediates[sub], components } } } : { ...g, layers: { ...g.layers, [master]: { ...g.layers[master], components } } };
  s.state.font = { ...s.font, glyphs: { ...s.font.glyphs, [name]: next } };
}

test('a placement of the kept glyph, or of one that places it, must not be left without its base or in a loop', async () => {
  await refused(await spoiled({ since: [part('extra'), place('n', 'extra')] }), /n places extra, which is not in Good/);
  await refused(await spoiled({ there: [im('n')], since: [part('extra'), place('n', 'extra', 'm-light~i1')] }), /n places extra, which is not in Good/);
  // v placed n at the checkpoint; now n places v instead.
  const there = [place('v', 'n')], since = (/** @type {any} */ t) => { edit(t.s, { op: 'deleteComponent', args: { id: t.s.font.glyphs.v.layers['m-light'].components[0].id }, glyph: 'v' }); edit(t.s, place('n', 'v')); };
  const loop = await spoiled({ there });
  since(loop);
  await refused(loop, /(n would place v|v would place n) in a loop/);
  // A placement that the checkpoint itself has without its base, between two other glyphs, is not laid at the kept one's door: the restore
  // is refused as it is where every copy can be read.
  for (const how of [null, 'number']) {
    const rootFS = createMemoryFS(), t = setup({ rootFS });
    put(t.session, 'o', 'm-light', [comp('c1', 'gone')]);
    await t.run('checkpoint Good');
    put(t.session, 'o', 'm-light', []);
    if (how) spoil(rootFS, 'n', how);
    all(t.session, NOW);
    await assert.rejects(t.run('restore Good'), (/** @type {any} */ err) => err.code === 'component-broken' && /o uses gone \(c1\) in Light/.test(err.message), String(how));
  }
});

test('a fault the kept glyph has already does not hold the others back, and a new one beside it does', async () => {
  const run = async (/** @type {any[]} */ before, /** @type {(t: any) => void} */ more = () => {}) => {
    const t = await spoiled({ there: [part('extra')], since: NOW });
    put(t.s, 'n', 'm-light', before);
    more(t);
    return t;
  };
  // Without its base, and in a loop with itself: both were so before.
  for (const was of [[comp('c1', 'gone')], [comp('c1', 'n')]]) assert.deepEqual((await (await run(was)).run('restore Good')).kept, ['n']);
  // Another glyph with the same placement broken before does not stand for n's (host), nor another placement of n for a new one (placement),
  // nor the placement's old base for its new one (base).
  const later = (/** @type {any[]} */ comps, /** @type {any[] | null} */ others = null) => (/** @type {any} */ t) => { all(t.s, [part('later')]); put(t.s, 'n', 'm-light', comps); if (others) put(t.s, 'v', 'm-light', others); };
  await refused(await run([], later([comp('c1', 'later')], [comp('c1', 'gone')])), /n places later, which is not in Good/);
  await refused(await run([], later([comp('c1', 'gone'), comp('c2', 'later')])), /n places later, which is not in Good/);
  // In a loop with v before, and v goes back with another placement of n: that one is new.
  await refused(await (async () => { const t = await spoiled({ there: [place('v', 'n')], since: NOW }); put(t.s, 'n', 'm-light', [comp('c1', 'v')]); put(t.s, 'v', 'm-light', [comp('c99', 'n')]); return t; })(), /v would place n in a loop/);
  // A base that was missing and comes back as one that places n: now a loop (reason).
  const back = await spoiled({ there: [part('extra'), place('extra', 'n')], since: [{ op: 'deleteGlyph', args: { glyph: 'extra' } }, width('n', 701)] });
  put(back.s, 'n', 'm-light', [comp('c1', 'extra')]);
  await refused(back, /(n would place extra|extra would place n) in a loop/);
});

const values = (/** @type {string} */ glyph, master = 'm-light') => (/** @type {any} */ s) => ({ op: 'setComponentValues', args: { id: s.font.glyphs[glyph].layers['m-light'].components[0].id, values: { Fat: 50 } }, glyph, master });
const renamed = { op: 'setGlyphAxis', args: { glyph: 'o', name: 'Fat', rename: 'Bulk' } };

test('a smart value and the axis it is on must still fit, whichever of the two stays, in every layer', async () => {
  const there = [...smart('o'), { op: 'addComponent', args: { base: 'o' }, glyph: 'n' }];
  // n stays, with a value on Bulk; the o that goes back has Fat.
  await refused(await spoiled({ there, since: [values('n'), renamed] }), /n would place o with a value for Bulk, an axis that o does not have with the rest of Good/);
  await refused(await spoiled({ there: [...there, im('n')], since: [values('n', 'm-light~i1'), renamed] }), /n would place o with a value for Bulk/);
  // o stays, with Bulk; the n that goes back has a value on Fat.
  await refused(await spoiled({ there: [...there, values('n')], glyph: 'o', since: [renamed] }), /n would place o with a value for Fat/);
  // One that was so before the restore is none of its doing.
  for (const sub of [undefined, 'i1']) {
    const t = await spoiled({ there: [...there, im('n')], since: [width('n', 701), width('v', 703)] });
    put(t.s, 'n', 'm-light', [comp('c1', 'o', { Gone: 3 })], sub);
    assert.deepEqual((await t.run('restore Good')).kept, ['n']);
  }
});

test('a loop is an old one only in the same glyph, at the same placement, of the same base and for the same reason', async () => {
  const set = (/** @type {Record<string, any[]>} */ hosts) => (/** @type {any} */ s) => { for (const [name, components] of Object.entries(hosts)) put(s, name, 'm-light', components); };
  const loop = async (/** @type {Record<string, any[]>} */ then, /** @type {Record<string, any[]>} */ now, /** @type {Step[]} */ more = []) => refused(await spoiled({ there: [part('extra'), set(then)], since: [...more, ...NOW, set(now)] }), /would place .* in a loop/);
  // Host: v and extra stand in loops now with the placements that n and o would have then.
  await loop({ o: [comp('c6', 'n')] }, { v: [comp('c1', 'o')], o: [comp('c5', 'v')], extra: [comp('c6', 'n')], n: [comp('c1', 'o'), comp('c8', 'extra')] });
  // Base: v's c1 is in a loop through o now, and would be in one with n itself.
  await loop({ v: [comp('c1', 'n')] }, { v: [comp('c1', 'o')], o: [comp('c5', 'n')], n: [comp('c2', 'v')] });
  // In an intermediate layer.
  const inIm = (/** @type {any} */ s) => { put(s, 'v', 'm-light', []); put(s, 'n', 'm-light', [comp('c1', 'v')], 'i1'); };
  await refused(await spoiled({ there: [im('n'), im('v'), (s) => put(s, 'v', 'm-light', [comp('c1', 'n')], 'i1')], since: [...NOW, (s) => put(s, 'v', 'm-light', [], 'i1'), inIm] }), /would place .* in a loop/);
  // Reason: extra is missing now, and would come back into a loop that n and o are in already.
  await loop({ extra: [comp('c3', 'o')], o: [comp('c4', 'n')] }, { n: [comp('c1', 'extra'), comp('c9', 'o')], o: [comp('c4', 'n')] }, [{ op: 'deleteGlyph', args: { glyph: 'extra' } }]);
});

test('a stale value is an old one only at the same placement and on the same axis, and counts in a smart layer too', async () => {
  const now = (/** @type {any[]} */ components) => (/** @type {any} */ s) => put(s, 'n', 'm-light', components), fat = smart('o')[0], fatV = smart('v')[0];
  await refused(await spoiled({ since: [fatV, width('o', 702), now([comp('c1', 'o', { Fat: 3 }), comp('c2', 'v', { Fat: 3 })])] }), /n would place v with a value for Fat/);
  await refused(await spoiled({ since: [fat, width('v', 703), now([comp('c1', 'o', { Gone: 3, Fat: 50 })])] }), /n would place o with a value for Fat/);
  // The same placement and axis, stale already in the other master.
  const inBold = (/** @type {any} */ s) => put(s, 'n', 'm-bold', [comp('c1', 'v', { Fat: 3 })]);
  await refused(await spoiled({ since: [fat, width('v', 703), now([comp('c1', 'o', { Fat: 50 })]), inBold] }), /n would place o with a value for Fat/);
  const inSmart = (/** @type {any} */ s) => {
    const { n } = s.font.glyphs, [first, ...rest] = n.smartLayers['m-light'];
    s.state.font = { ...s.font, glyphs: { ...s.font.glyphs, n: { ...n, smartLayers: { ...n.smartLayers, 'm-light': [{ ...first, components: [comp('c1', 'o', { Fat: 50 })] }, ...rest] } } } };
  };
  await refused(await spoiled({ there: smart('n'), since: [fat, width('v', 703), inSmart] }), /n would place o with a value for Fat/);
});

test('what the kept glyph draws from must be the same glyph after the restore: a base, a corner or head, an alternate', async () => {
  const rename = (/** @type {string} */ glyph, /** @type {string} */ to) => ({ op: 'renameGlyph', args: { glyph, to } });
  const swap = [rename('o', 'tmp'), rename('v', 'o'), rename('tmp', 'v')];
  await refused(await spoiled({ there: [place('n', 'o')], since: [...swap, width('n', 701)] }), /n places v, and v is another glyph in Good/);
  await refused(await spoiled({ there: [im('n'), place('n', 'o', 'm-light~i1')], since: [...swap, width('n', 701)] }), /n places v, and v is another glyph in Good/);
  await refused(await spoiled({ there: [place('n', 'o')], since: [{ op: 'deleteGlyph', args: { glyph: 'v' } }, rename('o', 'v'), width('n', 701)] }), /n places v, and v is another glyph in Good/);

  // Of two that stay, the second.
  const two = await spoiled({ there: [part('extra'), place('extra', 'o')], since: [...swap, width('n', 701), width('extra', 555)] });
  spoil(two.rootFS, 'extra', 'number');
  await refused(two, /extra places v, and v is another glyph in Good, so n and extra cannot stay/);
  for (const byName of [false, true]) {
    const rootFS = createMemoryFS(), t = setup({ rootFS, font: profileFont() }), s = t.session, { '_corner.round': round, ...without } = s.font.glyphs, whole = s.font.glyphs;
    s.state.font = { ...s.font, glyphs: without };
    await t.run('checkpoint Good');
    spoil(rootFS, 'L', 'number');
    s.state.font = { ...s.font, glyphs: whole };
    s.state.glyph = 'L';
    await t.run("apply cornerComponent 'L / all >> corner[convex]' --source _corner.round");
    if (byName) {
      const { L } = s.font.glyphs, l = L.layers['m-light'];
      s.state.font = { ...s.font, glyphs: { ...s.font.glyphs, L: { ...L, layers: { ...L.layers, 'm-light': { ...l, treatments: l.treatments.map((/** @type {any} */ x) => ({ ...x, params: { ...x.params, source: '_corner.round' } })) } } } } };
    } else assert.equal(s.font.glyphs.L.layers['m-light'].treatments[0].params.source, round.id);
    edit(s, width('F', 600));
    await refused({ ...t, s }, /L has a corner or head drawn from _corner\.round, which is not in Good/);
  }
  // The name of its corner is another glyph's in the checkpoint.
  const rootFS = createMemoryFS(), t = setup({ rootFS, font: profileFont() }), s = t.session, whole = s.font.glyphs, round = whole['_corner.round'];
  s.state.font = { ...s.font, glyphs: { ...whole, '_corner.round': { ...round, id: 'g-another' } } };
  await t.run('checkpoint Good');
  spoil(rootFS, 'L', 'number');
  s.state.font = { ...s.font, glyphs: whole };
  s.state.glyph = 'L';
  await t.run("apply cornerComponent 'L / all >> corner[convex]' --source _corner.round");
  const { L } = s.font.glyphs, l = L.layers['m-light'];
  s.state.font = { ...s.font, glyphs: { ...s.font.glyphs, L: { ...L, layers: { ...L.layers, 'm-light': { ...l, treatments: l.treatments.map((/** @type {any} */ x) => ({ ...x, params: { ...x.params, source: '_corner.round' } })) } } } } };
  edit(s, width('F', 600));
  await refused({ ...t, s }, /L has a corner or head drawn from _corner\.round, which is another glyph in Good/);

  const rule = { op: 'setAlternates', args: { defaults: ['n'], alternates: ['n.ss01'], mode: 'class' } };
  await refused(await spoiled({ since: [part('n.ss01'), place('n.ss01', 'v'), rule, width('o', 702)] }), /the rule of contextual alternates would not work \(n's alternate, n\.ss01, would not be in the font\)/);
  assert.deepEqual((await (await spoiled({ there: [part('n.ss01'), place('n.ss01', 'v'), rule], since: NOW })).run('restore Good')).kept, ['n']);
  // Each fault that n's own rule can get from the others', with n holding what it has now.
  const calts = (/** @type {Record<string, [string, string] | null>} */ rules) => (/** @type {any} */ x) => {
    const glyphs = { ...x.font.glyphs };
    for (const [name, r] of Object.entries(rules)) { const { alternates: _a, ...g } = glyphs[name]; glyphs[name] = r ? { ...g, alternates: { calt: { glyph: glyphs[r[0]]?.id ?? r[0], mode: r[1] } } } : g; }
    x.state.font = { ...x.font, glyphs };
  };
  for (const [then, now, said] of /** @type {[any, any, RegExp][]} */ ([
    [{ o: ['v', 'class'] }, { o: null, n: ['v', 'class'] }, /\(n and o would have one alternate\)/],
    [{ v: ['o', 'class'] }, { v: null, n: ['v', 'class'] }, /\(v would have an alternate and be one\)/],
    [{ o: ['n', 'class'] }, { o: null, n: ['v', 'class'] }, /\(n would have an alternate and be one\)/],
    [{ o: ['extra', 'repeat'] }, { o: null, n: ['v', 'class'] }, /\(n and o would have different modes\)/],
  ])) await refused(await spoiled({ there: [part('extra'), calts(then)], since: [calts(now), width('o', 702)] }), said);
  // One it had already, with the other glyph renamed since, and one that only others have a part in.
  const old = await spoiled({ there: [calts({ o: ['v', 'class'], n: ['v', 'class'] })], since: [rename('o', 'ow'), width('n', 701), width('ow', 702)] });
  assert.deepEqual((await old.run('restore Good')).kept, ['n']);
  const others = await spoiled({ there: [part('extra'), calts({ o: ['gone', 'class'], n: ['extra', 'class'] })], since: [calts({ o: null }), ...NOW] });
  assert.deepEqual((await others.run('restore Good')).kept, ['n']);
  // A rule of others that was broken at the checkpoint is no concern of n's.
  const calt = (/** @type {string | null} */ glyph) => (/** @type {any} */ x) => { const { alternates, ...o } = x.font.glyphs.o; x.state.font = { ...x.font, glyphs: { ...x.font.glyphs, o: glyph ? { ...o, alternates: { calt: { glyph, mode: 'class' } } } : o } }; };
  const broken = await spoiled({ there: [calt('gone')], since: [calt(null), ...NOW] });
  assert.deepEqual((await broken.run('restore Good')).kept, ['n']);
});

test('a value without its axis between two other glyphs, as the checkpoint has it, is no concern of the kept one', async () => {
  const rootFS = createMemoryFS(), t = setup({ rootFS });
  put(t.session, 'v', 'm-light', [comp('c1', 'o', { Gone: 3 })]);
  await t.run('checkpoint Good');
  put(t.session, 'v', 'm-light', []);
  spoil(rootFS, 'n', 'number');
  all(t.session, NOW);
  const r = await t.run('restore Good');
  assert.deepEqual([r.kept, t.session.font.glyphs.v.layers['m-light'].components[0].values], [['n'], { Gone: 3 }]);
});

/** The checkpoint as a hand or an older version left it. @param {any} t @param {(c: any) => any} change */
function rewrite(t, change) {
  const [path] = [...t.rootFS.files.keys()].filter((p) => p.includes('/history/checkpoints/'));
  t.rootFS.files.set(path, new TextEncoder().encode(JSON.stringify(change(JSON.parse(text(t.rootFS.files.get(path)))))));
}
const named = (/** @type {any} */ c, /** @type {string} */ name) => /** @type {any} */ (Object.values(c.glyphs).find((/** @type {any} */ g) => g.name === name));

test('nothing is said of the layers a kept glyph has in the checkpoint, and none takes its name', async () => {
  // Version 2 held no such layers: of o it says that they stay as they are now, of n only that n does.
  const old = await spoiled({ there: [im('n'), im('o')], since: NOW, which: (r) => r.masters['m-bold'] });
  rewrite(old, (c) => ({ ...c, version: 2, glyphs: Object.fromEntries(Object.entries(c.glyphs).map(([id, { name, masters }]) => [id, { name, masters }])) }));
  const r = await old.run('restore Good');
  assert.deepEqual(r.kept, ['n']);
  assert.match(r.warnings.join('\n'), /layers of o stay as they are now/);
  // A layer its list lacks, left out where the glyph goes back.
  const extra = await spoiled({ there: [im('n')], since: NOW, which: (x) => x.intermediates.i1.object });
  rewrite(extra, (c) => { named(c, 'n').intermediates.i7 = named(c, 'n').intermediates.i1; return c; });
  const e = await extra.run('restore Good');
  assert.deepEqual([e.kept, e.notes], [['n'], []]);
  const taken = await spoiled({ since: NOW });
  rewrite(taken, (c) => { named(c, 'o').name = 'n'; return c; });
  await refused(taken, /another glyph of Good takes the name n/);
});

const link = (/** @type {string} */ glyph, /** @type {string | null} */ to) => ({ op: 'setMetricsKey', args: { glyph, side: 'left', key: to && { glyph: to } } });

test('a spacing link must not be left in a loop or without its source through the kept glyph; a fault of another is not counted', async () => {
  // o followed n at the checkpoint; now n follows o.
  await refused(await spoiled({ there: [link('o', 'n')], since: [link('o', null), link('n', 'o')] }), /the left spacing link of (n|o) would not work in Light \(.*cycle/);
  const drawn = [part('extra'), place('extra', 'o'), link('n', 'extra')];
  await refused(await spoiled({ since: drawn }), /the left spacing link of n would not work in Light \(its source glyph, extra, no longer exists\)/);
  // One that had no source before either.
  const lost = await spoiled({ since: [...NOW, ...drawn, { op: 'deleteGlyph', args: { glyph: 'extra' } }] });
  assert.deepEqual((await lost.run('restore Good')).kept, ['n']);
  // n has none now, and v followed n at the checkpoint: v's would lead nowhere through n.
  await refused(await spoiled({ there: [link('v', 'n')], since: [link('v', null), ...drawn, { op: 'deleteGlyph', args: { glyph: 'extra' } }] }), /the left spacing link of v would not work in Light/);
  // The right side is no old fault of the left one's.
  const right = { op: 'setMetricsKey', args: { glyph: 'n', side: 'right', key: { glyph: 'later' } } };
  await refused(await spoiled({ since: [...drawn, { op: 'deleteGlyph', args: { glyph: 'extra' } }, part('later'), place('later', 'o'), right] }), /the right spacing link of n would not work in Light/);
  // The same where n leads to o, whose own link leads nowhere, then as now.
  await refused(await spoiled({ there: [part('extra'), place('extra', 'v'), link('o', 'extra'), { op: 'deleteGlyph', args: { glyph: 'extra' } }, link('v', 'n')], since: [link('v', null), link('n', 'o')] }), /the left spacing link of v would not work in Light/);
  // An empty glyph that followed n then and does not now: it has no sidebearing of its own to set, which is as it was.
  const empty = await spoiled({ there: [part('extra'), link('extra', 'n')], since: [link('extra', null), width('n', 701)] });
  assert.deepEqual((await empty.run('restore Good')).kept, ['n']);
  // v followed a glyph that draws nothing: no fault of n's.
  const other = await spoiled({ there: [part('extra'), link('v', 'extra')], since: [link('v', null), width('n', 701)] });
  assert.deepEqual((await other.run('restore Good')).kept, ['n']);
});

test('the font a restore is judged on is the one its steps give', async () => {
  const there = [im('n'), im('o'), ...smart('o'), part('extra')];
  const since = [...NOW, { op: 'deleteGlyph', args: { glyph: 'extra' } }, part('later'), { op: 'renameGlyph', args: { glyph: 'v', to: 'vee' } }, (s) => { s.state.font = { ...s.font, glyphs: Object.fromEntries(Object.entries(s.font.glyphs).reverse()) }; }, { op: 'setFamilyName', args: { familyName: 'Other' } }];
  /** @type {Step} */
  const metric = (s) => { s.state.font = { ...s.font, masters: s.font.masters.map((/** @type {any} */ m) => ({ ...m, metrics: { ...m.metrics, xHeight: 520 } })) }; };
  for (const change of [since, since.slice(0, -1), [...since, metric]]) {
    const t = await spoiled({ there, since: change }), font = t.s.font, [path] = [...t.rootFS.files.keys()].filter((p) => p.includes('/history/checkpoints/'));
    const checkpoint = JSON.parse(text(t.rootFS.files.get(path))), read = async (/** @type {string[]} */ paths) => new Map(paths.map((p) => { const at = [...t.rootFS.files.keys()].find((x) => x.endsWith(p)); return [p, at && text(t.rootFS.files.get(at))]; }));
    const plan = await planRestore(font, checkpoint, read), judged = fontAfter(font, { glyphs: plan.args.glyphs, order: checkpoint.order, project: plan.project });
    t.s.tools.edit(plan.steps);
    const plain = (/** @type {any} */ f) => { const { rev, ...rest } = JSON.parse(JSON.stringify(f)); return rest; };
    assert.deepEqual(plain(judged), plain(t.s.font));
    assert.deepEqual(Object.keys(judged.glyphs), Object.keys(t.s.font.glyphs));
    assert.deepEqual([plan.kept, !!plan.project], [['n'], change.length >= since.length]);
  }
});

test('a restore that waits keeps an edit made to the glyph meanwhile, and says at once what stays', async () => {
  for (const answer of ['accept', 'reject']) {
    const t = await spoiled({ since: NOW });
    const r = await t.s.asCaller('mcp', () => t.run('restore Good'), { untilSettled: true });
    assert.ok(r.proposal, 'it waits');
    // True now, while it waits, and after the accept, with an edit made in between that the checkpoint does not hold.
    assert.match(r.warnings[0], /n stays as it is now.* Undo takes the whole restore back once it is in the font, and the checkpoint Before restore Good holds the font as it was when the restore was made\.$/);
    edit(t.s, width('n', 777));
    await t.run(answer);
    assert.deepEqual([t.s.font.glyphs.n.layers['m-light'].width, t.s.font.glyphs.o.layers['m-light'].width === 702], [777, answer === 'reject']);
  }
});

test('an older checkpoint gives the others back too', async () => {
  for (const version of [2, 1]) {
    const t = await spoiled({ since: NOW }), [path] = [...t.rootFS.files.keys()].filter((p) => p.includes('/history/checkpoints/')), c = JSON.parse(text(t.rootFS.files.get(path)));
    const { version: _v, scope, project, ...rest } = c;
    t.rootFS.files.set(path, new TextEncoder().encode(JSON.stringify(version === 2 ? { ...c, version } : rest)));
    const r = await t.run('restore Good');
    assert.deepEqual([r.kept, r.scope], [['n'], version === 2 ? 'glyphs and project' : 'glyphs only']);
    assert.equal(t.s.font.glyphs.n.layers['m-light'].width, 701);
  }
});

test('several glyphs are named, and their faults up to three', async () => {
  const rootFS = createMemoryFS(), t = setup({ rootFS });
  await t.run('checkpoint Good');
  for (const g of ['n', 'v']) for (const m of ['m-light', 'm-bold']) spoil(rootFS, g, 'number', (r) => r.masters[m]);
  all(t.session, [...NOW, width('v', 703)]);
  const r = await t.run('restore Good');
  assert.match(r.warnings[0], /n and v stay as they are now: their copies in Good cannot be read \(n in Light: .*; n in Bold: .*; v in Light: .*; and 1 more\)\./);
});
