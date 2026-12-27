// triage settle, triage reopen, triage --strict, and what a save remembers as mended (docs/design/triage.md, 27 December 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { runCommand } from '../src/agent/cli.js';
import { problemIds } from '../src/core/problemIds.js';
import { createMemoryFS } from '../src/store/fs.js';
import { joinOriginals, originalsIn } from '../src/store/originalsJoin.js';
import { heardOf } from '../src/store/triageWords.js';
import { BOLD, DESIGNSPACE, LIGHT, N, PLIST, SMART, listing, openBroken, richFont } from './support/problemKinds.js';
import { tempDir } from './support/tempDirs.js';

/** @typedef {Awaited<ReturnType<typeof openBroken>>} Opened */
/** @typedef {{ id: string, state: string, what: string, run?: string, repair?: object[], with?: string, note?: string }} Listed */
/** @typedef {{ id: string, t: string, settled: boolean, as?: string, value?: unknown }} Word */
/** @typedef {{ id: string, places: { used?: unknown }[], settled: Word[] }} Kept */

const bad = (/** @type {string} */ id, key = 'x', to = '1OO') => (/** @type {string} */ t) => t.replace(new RegExp(`(<point [^>]*?${key}=")[^"]*("[^>]*identifier="${id}")`), `$1${to}$2`);
const X = 'the x of n/Light/n2', INFO = `${LIGHT}fontinfo.plist`;
/** @param {Opened} s @returns {Promise<Listed[]>} */
const places = async (s) => (await s.run('triage')).places;
/** @param {Opened} s @param {string} [what] @returns {Promise<Listed>} */
async function place(s, what = X) { const p = (await places(s)).find((x) => x.what === what); assert.ok(p, `${what} is not listed`); return p; }
/** The state of a place, and first a check that asking did not change it. @param {Opened} s @param {string} [what] */
async function state(s, what = X) { const first = (await place(s, what)).state; assert.equal((await place(s, what)).state, first); return first; }
/** @param {Opened} s @param {string} [what] */
const settle = async (s, what = X) => s.run(`triage settle ${(await place(s, what)).id}`);
/** @param {Opened} s @param {string} [what] */
const reopen = async (s, what = X) => s.run(`triage reopen ${(await place(s, what)).id}`);
/** @param {Opened} s @param {string} [what] */
async function mend(s, what = X) { const { run } = /** @type {Listed} */ (await s.run(`triage ${(await place(s, what)).id}`)); assert.ok(run); await s.run(run); }
const edit = (/** @type {object} */ step) => `edit ${JSON.stringify([step])} -- Draw`;
const moveIt = (/** @type {string[]} */ ids, dx = 7, master = 'Light') => edit({ op: 'moveNodes', glyph: 'n', master, args: { ids, dx, dy: 0, keepHandles: false } });
/** Every point of the contour that n2 is on. @param {Opened} s */
const contour = (s) => s.session.font.glyphs.n.layers['m-light'].paths.find((/** @type {any} */ p) => p.points.some((/** @type {any} */ q) => q.id === 'n2')).points.map((/** @type {any} */ q) => q.id);
/** Open another project and this one again. @param {Opened} s */
async function reopenFont(s) { await s.run('new Between --discard'); await s.open(); }
/** @param {Opened} s */
async function again(s) { await s.run('save'); await reopenFont(s); }
/** Another program writes a file of the project. @param {Opened} s @param {string} path @param {(t: string) => string} change */
async function outside(s, path, change) {
  const was = new TextDecoder().decode(/** @type {Uint8Array} */ (await s.rootFS.read(s.base + path))), now = change(was);
  assert.notEqual(now, was);
  await s.rootFS.write(s.base + path, now);
}
/** The records, the oldest first. @param {Opened} s @returns {Promise<{ path: string, record: Kept }[]>} */
async function records(s) {
  const paths = (await s.rootFS.list(`${s.base}originals`)).filter((p) => /[0-9A-Z]{26}\.json$/.test(p)).sort();
  return Promise.all(paths.map(async (path) => ({ path, record: JSON.parse(new TextDecoder().decode(/** @type {Uint8Array} */ (await s.rootFS.read(path)))) })));
}
/** @param {Opened} s */
const words = async (s) => (await records(s)).flatMap(({ record }) => record.settled);

test('a store that lists a folder once, as the app\'s does, carries a settle into the record of its next save', async () => {
  const s = await openBroken({ [N]: bad('n2') }, undefined, { remember: true });
  await settle(s);
  await s.run('save');
  assert.deepEqual((await records(s)).map(({ record }) => record.settled.map((w) => w.settled)), [[true], [true]]);
  assert.equal(await state(s), 'settled');
});

test('an open place settled before a save stays settled through the save, an open again and the same bad file, until its value is another', async () => {
  const s = await openBroken({ [N]: bad('n2') }), { undoStack } = s.session.state, { font } = s.session;
  assert.equal((await settle(s)).what, X);
  assert.ok(s.session.font === font && s.session.state.undoStack === undoStack && !s.files.dirty(), 'the font, undo and the save state are as they were');
  const [{ record }] = await records(s);
  assert.deepEqual([record.places.length, record.settled.map(({ settled, as }) => [settled, as])], [1, [[true, undefined]]]);
  assert.equal(await state(s), 'settled');
  await assert.rejects(settle(s), /is settled already/);
  await s.run(moveIt(['n3']));
  await s.run('undo');
  assert.equal(await state(s), 'settled');
  await again(s);
  assert.equal(await state(s), 'settled');
  await outside(s, N, bad('n2'));
  await reopenFont(s);
  assert.equal(await state(s), 'settled', 'the same text, read as the same value');
  assert.match(JSON.stringify(await reopen(s)), /"reopened"/);
  assert.equal(await state(s), 'open');
  await again(s);
  assert.equal(await state(s), 'open', 'the save carried no settle that was taken back');
  await assert.rejects(reopen(s), /is not settled\. It is open/);
});

test('a place settled while not known is settled for the value it has: undo, a move and the bad file put back list it again', async () => {
  const s = await openBroken({ [N]: bad('n2') });
  await mend(s);
  await s.run(moveIt(['n3']));
  assert.equal(await state(s), 'not known');
  assert.equal((await settle(s)).until, 'its value is another');
  assert.equal(await state(s), 'settled');
  await s.run(moveIt(['n4']));
  assert.equal(await state(s), 'settled', 'drawing elsewhere on the contour');
  await s.run('undo'); await s.run('undo'); await s.run('undo');
  assert.equal(await state(s), 'open', 'the misread value is back');
  await s.run(moveIt(['n3']));
  assert.equal(await state(s), 'not known', 'with an earlier change standing too');
  await s.run('undo');
  await s.run('redo');
  await mend2(s);
  assert.equal(await state(s), 'settled', 'its value is the settled one again');
  await again(s);
  assert.equal(await state(s), 'settled', 'and from the record');
  await s.run(moveIt(['n2']));
  assert.equal(await state(s), 'not known', 'moved itself');
  await s.run('undo');
  await outside(s, N, bad('n2'));
  await reopenFont(s);
  assert.equal(await state(s), 'open', 'put back in one session');
});
/** n2 at the x it was meant to have, with no step from triage. @param {Opened} s */
async function mend2(s) { await s.run(moveIt(['n2'], 100)); }

test('a save remembers what is mended, so drawing on it later leaves it mended; an undo or the bad file does not', async () => {
  const s = await openBroken({ [N]: bad('n2') });
  await mend(s);
  await s.run('save');
  assert.deepEqual((await words(s)).map(({ settled, as, value }) => [settled, as, value]), [[false, 'mended', 100]]);
  await s.run(moveIt(['n3']));
  assert.equal(await state(s), 'mended', 'in the same open');
  await again(s);
  assert.equal(await state(s), 'mended', 'from the record');
  const before = JSON.stringify(await words(s));
  await s.run(moveIt(['n4']));
  await s.run('save');
  assert.equal(JSON.stringify(await words(s)), before, 'it is said once');
  await s.run(moveIt(['n2'], -100));
  assert.equal(await state(s), 'not known');
  await again(s);
  await outside(s, N, bad('n2'));
  await reopenFont(s);
  assert.equal(await state(s), 'open');
  await s.run(moveIt(contour(s), 100));
  assert.equal(await state(s), 'not known', 'a memory from before this open found it is not heard, though the value is that one');
});

test('one that a triage saw mended is remembered though its contour was drawn on before the save, but only with that value', async () => {
  const s = await openBroken({ [N]: bad('n2') });
  await mend(s);
  await state(s);
  await s.run(moveIt(['n3']));
  assert.equal(await state(s), 'not known');
  await again(s);
  assert.equal(await state(s), 'mended');

  const undone = await openBroken({ [N]: bad('n2') });
  await mend(undone);
  await state(undone);
  await undone.run('undo');
  await undone.run(moveIt(contour(undone), 10));
  await again(undone);
  assert.equal(await state(undone), 'not known', 'never mended: only moved');
  assert.deepEqual(await words(undone), []);

  // Seen open again after the undo, so a move to the very value it was mended to is no mend.
  const moved = await openBroken({ [N]: bad('n2') });
  await mend(moved);
  await state(moved);
  await moved.run('undo');
  assert.equal(await state(moved), 'open');
  await moved.run(moveIt(contour(moved), 100));
  await again(moved);
  assert.equal(await state(moved), 'not known');

  // An open after the sighting starts without it, in one session too.
  const put = await openBroken({ [N]: bad('n2') });
  await mend(put);
  await state(put);
  await put.run('new Between --discard');
  await put.open();
  await put.run(moveIt(contour(put), 100));
  await again(put);
  assert.equal(await state(put), 'not known');

  const unseen = await openBroken({ [N]: bad('n2') });
  await unseen.run(moveIt(['n2'], 100));
  await unseen.run(moveIt(['n3']));
  await again(unseen);
  assert.equal(await state(unseen), 'not known', 'nobody looked while it was mended');
});

test('a reopen holds: no later save remembers the place as mended', async () => {
  const s = await openBroken({ [N]: bad('n2') });
  await mend(s);
  await s.run('save');
  await reopen(s);
  await s.run(moveIt(['n3']));
  assert.equal(await state(s), 'not known');
  await s.run('undo');
  await s.run(edit({ op: 'setWidth', glyph: 'n', master: 'Light', args: { width: 700 } }));
  await again(s);
  await s.run(moveIt(['n3']));
  assert.equal(await state(s), 'not known');
  assert.deepEqual((await words(s)).map((w) => [w.settled, w.as]), [[false, undefined]]);
});

test('an anchor, a component and a point in a smart and an intermediate layer are remembered too', async () => {
  const NN = `${LIGHT}glyphs/nn.glif`, smart = `${LIGHT}glyphs.${SMART}/n.glif`, middle = `${LIGHT}glyphs.wght500/n.glif`;
  const s = await openBroken({ [NN]: (t) => t.replace(/(<anchor[^>]*) y="[^"]*"/, '$1 y="7OO"').replace('base="n"', 'base="n" xScale="1O"'), [smart]: bad('n2'), [middle]: bad('n2') }, richFont());
  const all = await places(s);
  assert.deepEqual(all.map((p) => p.state), ['open', 'open', 'open', 'open']);
  for (const p of all) {
    const one = await s.run(`triage ${p.id}`);
    if (one.run) await s.run(one.run); else assert.fail(`${p.what} has no step`);
  }
  await again(s);
  assert.deepEqual((await places(s)).map((p) => p.state), ['mended', 'mended', 'mended', 'mended']);
  assert.equal((await words(s)).length, 4);
});

test('a place with no one number is settled for the part of the font it is about', async () => {
  const bold = (/** @type {number} */ wght) => edit({ op: 'setMaster', args: { master: 'Bold', location: { wght } } });
  const axis = await openBroken({ [DESIGNSPACE]: (t) => t.replace('xvalue="700"', 'xvalue="7OO"') }), [{ what: B }] = await places(axis);
  await axis.run(edit({ op: 'setAxis', args: { axis: 'wght', maximum: 800 } }));
  await axis.run(bold(700));
  assert.equal(await state(axis, B), 'not known');
  await settle(axis, B);
  await axis.run(edit({ op: 'setAxis', args: { axis: 'wght', maximum: 900 } }));
  assert.equal(await state(axis, B), 'settled', 'a change of the axis is none of Bold\'s place');
  await axis.run('undo'); await axis.run('undo');
  assert.equal(await state(axis, B), 'not known', 'Bold is where the bad file had it, with an earlier change standing');
  await axis.run('redo');
  await again(axis);
  assert.equal(await state(axis, B), 'settled', 'read again, the same digest');
  await axis.run(bold(650));
  assert.equal(await state(axis, B), 'not known', 'a record\'s too');

  const blues = await openBroken({ [INFO]: (t) => t.replace('<dict>', '<dict><key>postscriptBlueValues</key><array><real>1e999</real><integer>0</integer></array>') }), [{ what: Z }] = await places(blues);
  await blues.run(edit({ op: 'setKerningPair', args: { first: 'n', second: 'o', value: -9 } }));
  assert.equal(await state(blues, Z), 'not known');
  await settle(blues, Z);
  await blues.run(edit({ op: 'setKerningPair', args: { first: 'n', second: 'v', value: -9 } }));
  assert.equal(await state(blues, Z), 'settled');
  await again(blues);
  assert.equal(await state(blues, Z), 'settled');
  const zones = edit({ op: 'setMaster', args: { master: 'Light', zones: { xHeight: 17 } } });
  await blues.run(zones);
  assert.equal(await state(blues, Z), 'not known', 'a save writes the blues from the zones');
});

test('a glyph\'s settings, and a point or a glyph that is gone', async () => {
  const tint = '<key>com.stemma.skeleton</key><dict><key>x</key><real>1e999</real></dict>';
  const s = await openBroken({ [N]: (t) => t.replace(/<lib>\s*<dict>/, `$&${tint}`) }), [{ what, state: first }] = await places(s);
  assert.equal(first, 'open');
  const note = (/** @type {string} */ text) => edit({ op: 'setGlyphProperties', args: { glyph: 'n', note: text } });
  await s.run(note('Mine'));
  assert.equal(await state(s, what), 'not known');
  await settle(s, what);
  await s.run(moveIt(['n2']));
  assert.equal(await state(s, what), 'settled');
  await again(s);
  assert.equal(await state(s, what), 'settled', 'read again, the same digest');
  await s.run(note('Another'));
  assert.equal(await state(s, what), 'not known');

  const gone = await openBroken({ [N]: bad('n2') });
  await gone.run(edit({ op: 'deleteNodes', glyph: 'n', master: 'Light', args: { ids: ['n2'] } }));
  await settle(gone, (await places(gone))[0].what);
  assert.equal((await places(gone))[0].state, 'settled');
  assert.equal((await words(gone))[0].value, null);
  await again(gone);
  assert.equal((await places(gone))[0].state, 'settled');
});

test('a missing file: not settled in the open that finds it, then settled from its record, and a second loss of it is open', async () => {
  const list = `${LIGHT}glyphs/contents.plist`, what = 'the file of lost in Light';
  const s = await openBroken({ [list]: (t) => listing(t, ['lost']) });
  await assert.rejects(settle(s, (await places(s))[0].what), /Save, open the project again, and settle it then/);
  await again(s);
  const [{ what: named }] = await places(s);
  assert.equal(named, what);
  await settle(s, named);
  assert.equal(await state(s, named), 'settled');
  await outside(s, list, (t) => listing(t, ['lost']));
  await reopenFont(s);
  assert.equal(await state(s, named), 'open', 'an open finds it');
  await again(s);
  assert.notEqual(await state(s, named), 'settled', 'and its record is a new one');
});

test('only the person says it: not the agent, an MCP client, a page or CI; and what has no word is refused', async () => {
  const s = await openBroken({ [N]: bad('n2') }), { id } = await place(s);
  for (const caller of /** @type {const} */ (['agent', 'mcp', 'web'])) for (const verb of ['settle', 'reopen']) {
    await assert.rejects(s.session.asCaller(caller, () => runCommand(s.session, `triage ${verb} ${id}`), { untilSettled: true }), new RegExp(`the person's word; ask them to run "triage ${verb} ${id}"`), caller);
    await assert.rejects(s.session.asCaller(caller, () => s.session.tools.project({ action: verb, id }), { untilSettled: true }), /the person's word/, caller);
  }
  await assert.rejects(s.session.asCaller('ci', () => runCommand(s.session, `triage settle ${id}`), { untilSettled: true }), /settle a place/);
  await assert.rejects(s.session.asCaller('ci', () => runCommand(s.session, `triage reopen ${id}`), { untilSettled: true }), /reopen a place/);
  assert.deepEqual(await records(s), []);
  await assert.rejects(s.run('triage settle'), /give one id/);
  await assert.rejects(s.run(`triage settle ${id} ${id}`), /give one id/);
  await assert.rejects(s.run(`triage settle ${id} --strict`), /give one id/);
  await assert.rejects(s.run('triage settle xffff'), /no problem xffff/);
  await assert.rejects(s.run(`triage reopen ${id}`), /is not settled\. It is open/);
  await mend(s);
  await assert.rejects(s.run(`triage settle ${id}`), /is mended, so there is nothing to settle/);
  await s.run('undo');
  await s.run(`triage settle ${id}`);
  const { text } = await s.session.scriptFile({});
  assert.ok(!text.split('\n').some((/** @type {string} */ l) => /^triage (settle|reopen)/.test(l)), 'a saved script does not run it');

  const comment = await openBroken({ [N]: (t) => t.replace('<outline>', '<!-- mine --><outline>') });
  await comment.run(edit({ op: 'setWidth', glyph: 'n', master: 'Light', args: { width: 700 } }));
  await again(comment);
  const [dropped] = await places(comment);
  assert.equal(dropped.state, 'kept');
  await assert.rejects(comment.run(`triage settle ${dropped.id}`), /is on record only/);
});

test('--strict fails while one is open, and not for one that is not known, mended or settled', async () => {
  const s = await openBroken({ [N]: (t) => bad('n3')(bad('n2')(t)) });
  await assert.rejects(s.run('triage --strict'), /^Error: triage --strict: 2 open, and --strict fails on any\. Mend them[^\n]*\n {2}x\w+ the x of n\/Light\/n2\n {2}x\w+ the x of n\/Light\/n3$/);
  await s.session.asCaller('ci', () => runCommand(s.session, 'triage'), { untilSettled: true });
  await assert.rejects(s.session.asCaller('ci', () => runCommand(s.session, 'triage --strict'), { untilSettled: true }), /2 open/);
  await settle(s);
  await assert.rejects(s.run('triage --strict'), /1 open.*Mend it/);
  await s.run(moveIt(['n4']));
  const r = await s.run('triage --strict');
  assert.deepEqual([r.open, r['not known'], r.settled], [undefined, 1, 1]);
  await assert.rejects(s.run('triage x1 --strict'), /or one id/);
});

test('--strict fails when the list is known not to be complete, and says why, with places open or without', async () => {
  const s = await openBroken({ [N]: bad('n2') });
  await s.run('save');
  const [{ path, record }] = await records(s), write = (/** @type {string} */ name, /** @type {unknown} */ r) => s.rootFS.write(name, new TextEncoder().encode(JSON.stringify(r)));
  await write(path, { ...record, morePlaces: 3 });
  await assert.rejects(s.run('triage --strict'), /^Error: triage --strict: 1 open, .*\n {2}x\w+ the x of n\/Light\/n2\nThe list is not complete, and --strict fails on that: The records count 3 more that they do not list\. If another version .* triage empty: it tells what would go, .* removes nothing yet\.$/);
  await settle(s);
  await assert.rejects(s.run('triage --strict'), /^Error: triage --strict: none that it lists is open\. The list is not complete, and --strict fails on that: The records count 3 more/);
  const said = await s.run('triage');
  assert.deepEqual(said.incomplete, ['The records count 3 more that they do not list.']);
  assert.doesNotMatch(said.notes.join(' '), /do not list/, 'said once');
  // One that cannot be read may list anything. Both reasons are given.
  const odd = path.replace(/[^/]+$/, '01KC6YT7AGQ7FDMNS9NPY36HPT.json');
  await write(odd, { version: 1, places: 'x' });
  await assert.rejects(s.run('triage --strict'), /count 3 more that they do not list\. 1 record in originals\/ could not be read, damaged or of another version of Stemma: 01KC6YT7AGQ7FDMNS9NPY36HPT\.json\./);
  await s.rootFS.remove(odd);
  await write(path, { ...(await records(s))[0].record, morePlaces: 0 });
  assert.equal((await s.run('triage --strict')).incomplete, undefined);
  // An emptied record that is still there is no part of the list.
  await write(odd, { ...record, morePlaces: 9 });
  await write(path.replace(/[^/]+$/, 'emptied.json'), { version: 1, ids: ['01KC6YT7AGQ7FDMNS9NPY36HPT'] });
  const waiting = await s.run('triage --strict');
  assert.equal(waiting.incomplete, undefined);
  assert.match(waiting.notes.join(' '), /1 emptied record is still in/);
  await s.rootFS.remove(path.replace(/[^/]+$/, 'emptied.json'));
  await write(odd, { version: 1, places: 'x' });
  await assert.rejects(s.session.asCaller('ci', () => runCommand(s.session, 'triage --strict'), { untilSettled: true }), /none that it lists is open.*1 record in originals\/ could not be read/);
});

test('a kerning row that held something else is open while the glyph has no pairs, and then not known; a record\'s pair names no operation', async () => {
  const s = await openBroken({ [`${LIGHT}kerning.plist`]: () => PLIST('<key>n</key><real>1e999</real>') }), [{ what }] = await places(s);
  assert.equal(await state(s, what), 'open');
  await s.run(edit({ op: 'setKerningPair', args: { first: 'n', second: 'o', value: -9 } }));
  assert.equal(await state(s, what), 'not known');
  const pair = await openBroken({ [`${BOLD}kerning.plist`]: () => PLIST('<key>n</key><dict><key>o</key><real>wide</real></dict>') });
  const [own] = await places(pair);
  assert.equal((await pair.run(`triage ${own.id}`)).with, 'setKerningPair');
  await again(pair);
  const [{ id }] = await places(pair), one = await pair.run(`triage ${id}`);
  assert.deepEqual([one.with, one.run], [undefined, undefined]);
});

/** One record as two copies have it, joined in both orders, by this version's rules. @param {Word[]} a @param {Word[]} b */
async function joined(a, b) {
  const record = { version: 1, id: '01KC6YT7AGQ7FDMNS9NPY36HPT', t: '2027-01-01T00:00:00Z', from: null, files: [], places: [{ kind: 'unread', file: N, at: ['point', 'id', 'n2', 'x'], was: '1OO', used: 0 }], morePlaces: 0 };
  const out = [];
  for (const pair of [[a, b], [b, a]]) {
    const copies = pair.map((settled) => { const fs = createMemoryFS(); return { fs, settled }; });
    for (const { fs, settled } of copies) await fs.write(`originals/${record.id}.json`, `${JSON.stringify({ ...record, settled }, null, 1)}\n`);
    await joinOriginals(await Promise.all(copies.map(({ fs }) => originalsIn(fs, ''))));
    const texts = await Promise.all(copies.map(async ({ fs }) => new TextDecoder().decode(/** @type {Uint8Array} */ (await fs.read(`originals/${record.id}.json`)))));
    assert.equal(texts[0], texts[1]);
    out.push(JSON.parse(texts[0]).settled);
  }
  assert.deepEqual(out[0], out[1], 'either order');
  return out[0];
}

test('two copies joined: a person\'s word goes before a memory, and of two the later one', async () => {
  const at = (/** @type {number} */ day) => `2027-01-0${day}T00:00:00.000Z`, id = 'x1';
  const memory = { id, t: at(5), settled: false, as: 'mended', value: 100 }, back = { id, t: at(2), settled: false }, forGood = { id, t: at(3), settled: true }, bound = { id, t: at(4), settled: false, as: 'settled', value: 40 };
  assert.deepEqual(await joined([memory], [back]), [back]);
  assert.deepEqual(await joined([memory], [bound]), [bound]);
  assert.deepEqual(await joined([back], [forGood]), [forGood]);
  assert.deepEqual(await joined([bound], [forGood]), [bound]);
  assert.deepEqual(await joined([memory], [{ ...memory, value: 90 }]), [{ ...memory, value: 90 }], 'the same moment: one of the two, whichever copy has it');
  // As times, not as texts: a fraction of a second is later than none.
  assert.deepEqual(await joined([{ ...forGood, t: '2027-01-03T00:00:05Z' }], [{ ...back, t: '2027-01-03T00:00:05.500Z' }]), [{ ...back, t: '2027-01-03T00:00:05.500Z' }]);
});

test('what words come to: the last of the person\'s, else a memory that holds', () => {
  const w = (/** @type {number} */ day, /** @type {object} */ rest) => /** @type {Word & { value?: number }} */ ({ id: 'x', t: `2027-01-0${day}T00:00:00Z`, settled: false, ...rest });
  const memory = w(1, { as: 'mended', value: 100 }), bound = w(2, { as: 'settled', value: 40 });
  /** @type {(words: any[], now?: object) => unknown} */
  const heard = (words, now = {}) => heardOf(words, { open: false, value: 100, saidHere: () => true, ...now });
  assert.equal(heard([memory, bound]), 'mended', 'a settle for another value says nothing');
  assert.equal(heard([memory, bound], { value: 40 }), 'settled');
  assert.equal(heard([memory, w(3, {})]), 'reopened', 'a reopen stands');
  assert.equal(heard([w(3, {}), w(4, { settled: true })], { open: true }), 'settled');
  assert.equal(heard([memory, bound], { open: true }), null);
  assert.equal(heard([memory], { saidHere: () => false }), null);
  assert.equal(heard([{ ...memory, value: null }], { value: undefined }), null);
});

test('a record as the version before wrote it, and this one\'s by that version\'s rules', async () => {
  const s = await openBroken({ [N]: bad('n2') });
  await again(s);
  const [{ path, record }] = await records(s), [id] = await problemIds(/** @type {any} */ (record.places));
  await s.rootFS.write(path, JSON.stringify({ ...record, settled: [{ id, t: '2020-01-01T00:00:00Z', settled: true }] }));
  assert.equal(await state(s), 'settled');
  await s.run('triage reopen ' + id.slice(0, 9));
  assert.equal(await state(s), 'open');
  await mend(s);
  await s.run(moveIt(['n3']));
  await settle(s);
  // Before this version, `settled` alone was read, and carried when it was true: neither word of this version is.
  assert.ok((await words(s)).filter((w) => w.as).every((w) => w.settled === false));
});

test('two tabs, an edit during a save, and another project opened meanwhile', async () => {
  const s = await openBroken({ [N]: bad('n2') });
  await again(s);
  const [{ path, record }] = await records(s), [id] = await problemIds(/** @type {any} */ (record.places));
  // Another tab settles it between this one's look and its write; what each says stays, and the later one counts.
  const { sayOfPlaces } = s.store;
  s.store.sayOfPlaces = async (/** @type {any} */ ask) => {
    s.store.sayOfPlaces = sayOfPlaces;
    await s.rootFS.write(path, JSON.stringify({ ...record, settled: [{ id, t: '2099-01-01T00:00:00Z', settled: false }, { id: 'xother', t: '2027-01-01T00:00:00Z', settled: true }] }));
    return sayOfPlaces(ask);
  };
  await settle(s);
  assert.equal(await state(s), 'settled');
  assert.ok((await words(s)).some((w) => w.id === id && Date.parse(w.t) > Date.parse('2099-01-01T00:00:00Z')), 'later than a word from a clock that is ahead');
  assert.deepEqual((await words(s)).map((w) => w.id).sort(), [id, 'xother'].sort());

  // A save judges the font it wrote, not one that an edit made while it ran.
  const e = await openBroken({ [N]: bad('n2') }), { save } = e.store;
  await mend(e);
  e.store.save = async (/** @type {any} */ ask) => { const r = await save(ask); await e.run(moveIt(['n2'])); return r; };
  await e.run('save');
  assert.deepEqual((await words(e)).map((w) => w.value), [100]);

  // Another project opened before the memories are written: they are dropped.
  const o = await openBroken({ [N]: bad('n2') }), { readFiles } = o.store;
  await mend(o);
  let once = true;
  o.store.readFiles = async (/** @type {any} */ ask) => { const r = await readFiles(ask); if (once && ask.prefix === 'originals/') { once = false; await o.run('new Between --discard'); } return r; };
  await o.run('save');
  assert.deepEqual(await words(o), []);
});

test('a memory goes over no word that another tab said meanwhile', async () => {
  const s = await openBroken({ [N]: bad('n2') });
  await mend(s);
  const { sayOfPlaces } = s.store;
  s.store.sayOfPlaces = async (/** @type {any} */ ask) => {
    const [{ path, record }] = await records(s);
    await s.rootFS.write(path, JSON.stringify({ ...record, settled: [{ id: ask.words[0].word.id, t: '2020-01-01T00:00:00Z', settled: false }] }));
    return sayOfPlaces(ask);
  };
  await s.run('save');
  assert.deepEqual((await words(s)).map((w) => [w.settled, w.as]), [[false, undefined]]);
});

test('the newest record emptied, or of another shape', async () => {
  const s = await openBroken({ [N]: bad('n2') });
  await again(s);
  await settle(s);
  const [{ record }] = await records(s);
  await s.rootFS.write(`${s.base}originals/emptied.json`, JSON.stringify({ version: 1, ids: [record.id] }));
  assert.equal((await s.run('triage')).problems, 0, 'its words go with it');

  const later = await openBroken({ [N]: bad('n2') });
  await again(later);
  await later.rootFS.write(`${later.base}originals/01ZZZZZZZZZZZZZZZZZZZZZZZZ.json`, '{"version":9,"places":"later"}');
  await assert.rejects(settle(later), /the newest record in originals\/ is from another version of Stemma/);
  await mend(later);
  await later.run('save');
  assert.deepEqual((await records(later))[0].record.settled, [], 'nor does a save remember');

  // One that comes between the look and the write.
  const between = await openBroken({ [N]: bad('n2') }), { sayOfPlaces } = between.store;
  await again(between);
  between.store.sayOfPlaces = async (/** @type {any} */ ask) => { await between.rootFS.write(`${between.base}originals/01ZZZZZZZZZZZZZZZZZZZZZZZZ.json`, '{"version":9,"places":"later"}'); return sayOfPlaces(ask); };
  await assert.rejects(settle(between), /another version of Stemma has written a record meanwhile/);
  assert.deepEqual((await records(between))[0].record.settled, []);
});

test('the words of a long record are looked up, not searched for each place', async () => {
  const count = 30000, s = await openBroken({ [N]: bad('n2') });
  await again(s);
  const [{ path, record }] = await records(s), many = Array.from({ length: count }, (_, i) => ({ kind: 'unread', file: N, at: ['lib', `x.${i}`], was: '1OO', used: 0, glyph: 'gone', master: 'm-light' }));
  const ids = await problemIds(/** @type {any} */ (many));
  await s.rootFS.write(path, JSON.stringify({ ...record, places: many, settled: ids.map((id) => ({ id, t: '2027-01-01T00:00:00Z', settled: true })) }));
  const start = performance.now(), r = await s.run('triage'), ms = performance.now() - start;
  assert.equal(r.settled, count);
  assert.ok(ms < 3000, `${count} places took ${ms.toFixed(0)} ms: more than their number accounts for`);
});

test('in the binary a settle is in the folder at once, and counts at the next open', async () => {
  const dir = await tempDir('stemma-settle-'), at = join(dir, 'Test.stemma'), bin = new URL('../bin/stemma.mjs', import.meta.url).pathname;
  const s = await openBroken({ [N]: bad('n2') });
  for (const p of await s.rootFS.list(s.base)) if (!p.includes('/cache/')) { const to = join(at, p.slice(s.base.length)); await mkdir(dirname(to), { recursive: true }); await writeFile(to, /** @type {Uint8Array} */ (await s.rootFS.read(p))); }
  const stemma = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, [bin, at, ...args], { encoding: 'utf8', input: '' });
  const { id } = await place(s), glif = await readFile(join(at, N), 'utf8');
  assert.equal(stemma('--ci', '-e', 'triage --strict').status, 1);
  assert.notEqual(stemma('--ci', '-e', `triage settle ${id}`).status, 0);
  const said = stemma('-e', `triage settle ${id}`);
  assert.deepEqual([said.status, /unsaved/.test(said.stderr)], [0, false], said.stderr);
  assert.equal(await readFile(join(at, N), 'utf8'), glif, 'nothing else is written');
  assert.equal((await readdir(join(at, 'originals'))).filter((n) => /^[0-9A-Z]{26}\.json$/.test(n)).length, 1);
  const strict = stemma('--ci', '-e', 'triage --strict');
  assert.equal(strict.status, 0, strict.stderr);
  // Mended, saved and drawn on in runs of their own.
  const two = join(dir, 'Two.stemma');
  await cp(at, two, { recursive: true, filter: (p) => !p.includes('originals') });
  const run = (/** @type {string[]} */ ...lines) => { const r = spawnSync(process.execPath, [bin, two, ...lines.flatMap((l) => ['-e', l])], { encoding: 'utf8', input: '' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  run(moveIt(['n2'], 100), 'save');
  run(moveIt(['n3']), 'save');
  assert.match(run('triage'), /mended/);
});

test('a folder that cannot take a settle: the answer says so, and the next save gives it', async () => {
  const s = await openBroken({ [N]: bad('n2') }), disk = createMemoryFS();
  s.store.syncLinked = async () => ({ written: [], conflicts: [] });
  await s.files.link(disk, 'Desk');
  s.store.joinLinked = async () => { throw new Error('The folder was moved'); };
  assert.match((await settle(s)).note, /The folder Desk does not have this yet \(The folder was moved\)\. The next save gives it/);
  assert.equal(await state(s), 'settled');
});
