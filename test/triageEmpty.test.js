// triage empty: what it tells, when it does it, and that a stop, another program or an older list never costs a file that is needed
// (docs/design/triage.md, docs/design/originals.md, 27 December 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fsp, { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { runCommand } from '../src/agent/cli.js';
import { createMemoryFS } from '../src/store/fs.js';
import { createProjectStore } from '../src/store/store.js';
import { emptiedIds, withEmptied } from '../src/store/originals.js';
import { joinOriginals, originalsIn } from '../src/store/originalsJoin.js';
import { unzipTree, zipTree } from '../src/store/zip.js';
import { useSurface } from '../src/surfaces/index.js';
import { openHost } from '../bin/host.mjs';
import { LIGHT, N, openBroken } from './support/problemKinds.js';
import { tempDir } from './support/tempDirs.js';

/** @typedef {Awaited<ReturnType<typeof openBroken>>} Opened */
/** @typedef {{ records: number, files: number, open?: number, settled?: number, unread?: number, unnamed?: number, waiting?: number, later?: number, note: string }} Told */
/** @typedef {ReturnType<typeof createMemoryFS>} MemoryFS */

const O = `${LIGHT}glyphs/o.glif`;
const enc = (/** @type {string} */ t) => new TextEncoder().encode(t), dec = (/** @type {Uint8Array | null | undefined} */ d) => new TextDecoder().decode(d ?? undefined);
const sha = (/** @type {string | Uint8Array} */ d) => createHash('sha256').update(d).digest('hex');
const bad = (/** @type {string} */ t) => t.replace(/(<point [^>]*?x=")[^"]*("[^>]*identifier="n2")/, '$11OO$2');
const marked = (/** @type {string} */ t) => t.replace('<outline>', '<!-- mine --><outline>');
const ULID = (/** @type {number} */ n) => `01KC6YT7AG${String(n).padStart(16, '0')}`;
/** A record and the kept files it names. @param {number} n @param {string[]} of @param {object} [more] @returns {[string, string][]} */
const kept = (n, of, more = {}) => [...of.map((t) => /** @type {[string, string]} */ ([`${sha(t)}.glif`, t])), [`${ULID(n)}.json`, JSON.stringify({ version: 1, id: ULID(n), t: '2026-12-23T00:00:00Z', from: null, files: of.map((t) => ({ file: `${t}.glif`, sha256: sha(t), kept: true, lost: null })), places: [], morePlaces: 0, settled: [], ...more })]];
const list = (/** @type {number[]} */ ...ids) => /** @type {[string, string]} */ (['emptied.json', `${JSON.stringify({ version: 1, ids: ids.map(ULID) })}\n`]);
/** @param {MemoryFS} fs @param {string} at the folder of a project @returns {string[]} the names in its originals/, without the .gitignore */
const names = (fs, at = '') => [...fs.files.keys()].filter((p) => p.startsWith(`${at}originals/`) && !p.includes('.gitignore')).map((p) => p.slice(at.length + 'originals/'.length)).sort();
const trashed = (/** @type {Opened} */ s) => [...s.rootFS.files.keys()].filter((p) => p.startsWith('trash/emptied-'));
/** A font with a bad place that was saved once, so originals/ holds its file, and that is open again. @param {{ remember?: boolean }} [opts] */
async function lost(opts) {
  const s = await openBroken({ [N]: bad }, undefined, opts);
  await s.run('save');
  await s.run('new Between --discard');
  await s.open();
  return s;
}
/** The one record and the one kept file there. By what they are: a file is named by a hash that differs in each run, so it can sort before a record. @param {MemoryFS} fs */
const pair = (fs) => [/^[0-9A-Z]{26}\.json$/, /^[0-9a-f]{64}/].map((is) => names(fs).find((n) => is.test(n)) ?? '');
const tell = (/** @type {Opened} */ s) => /** @type {Promise<Told>} */ (s.run('triage empty'));
const DO = 'triage empty --permanently';
/** Link a memory folder, which the store takes as the app's worker gives it a picked one. @param {Opened} s @param {MemoryFS} disk */
async function link(s, disk) {
  const store = /** @type {any} */ (s.store);
  for (const m of ['syncLinked', 'joinLinked', 'emptyOriginals']) { const was = store[m]; store[m] = (/** @type {any} */ { handle, ...ask }) => was({ ...ask, ...(handle ? { linkedFS: handle } : {}) }); }
  await s.files.link(disk, 'Desk');
}
/** Make one file system call fail as often as said. @param {any} fs @param {string} method @param {(path: string) => boolean} which */
function failing(fs, method, which) {
  const was = fs[method];
  fs[method] = async (/** @type {any[]} */ ...a) => { if (which(a[0])) throw new Error('The disk says no'); return was.apply(fs, a); };
  return () => { fs[method] = was; };
}

test('it tells first, and empties only what it told last in this open; the files go to a trash entry that no open asks for', async () => {
  const s = await lost({ remember: true }), before = names(s.rootFS, s.base), glif = dec(await s.rootFS.read(s.base + N));
  assert.equal(before.length, 2);
  const untold = await s.run(DO);
  assert.match(untold.note, /^Nothing was emptied yet: this is what would go\./);
  await s.run('new Other --discard'); await s.open();
  const told = await tell(s);
  assert.deepEqual([told.records, told.files, told.open], [1, 1, 1]);
  assert.match(told.note, /1 place that is open or not known would be on no list any more\. triage empty --permanently empties it\. The files go to the trash until storage free\./);
  assert.deepEqual(names(s.rootFS, s.base), before, 'telling changes nothing');
  // A settle is another telling.
  await s.run(`triage settle ${(await s.run('triage')).places[0].id}`);
  assert.match((await s.run(DO)).note, /^This is not what was told last, so nothing was emptied\./);
  assert.deepEqual(names(s.rootFS, s.base), before);
  const done = await s.run(DO);
  assert.deepEqual([done.emptied, done.files, done.note], [1, 1, 'The files are in the trash until storage free.']);
  assert.deepEqual([names(s.rootFS, s.base), trashed(s).length], [['emptied.json'], 2]);
  assert.equal(dec(await s.rootFS.read(s.base + N)), glif, 'no source changes');
  assert.deepEqual([(await s.run('triage')).places ?? [], (await tell(s)).note], [[], 'There is nothing to empty in originals/.']);
  // A save in the same session, whose store remembers its listing, does not bring anything back; nor does an open.
  await s.run('edit setWidth width=640 -- Wider');
  await s.run('save');
  await s.run('new Other --discard'); await s.open();
  assert.deepEqual(names(s.rootFS, s.base), ['emptied.json']);
  await s.run('storage free');
  assert.equal(trashed(s).length, 0);
});

test('a place that this open found is counted once a save has landed, and a save after the telling makes it another', async () => {
  const s = await openBroken({ [N]: bad });
  const none = await tell(s);
  assert.deepEqual([none.note, none.open], ['There is nothing to empty in originals/.', undefined], 'the next save records it');
  await s.run('save');
  assert.match((await s.run(DO)).note, /^This is not what was told last/);
  assert.equal((await s.run(DO)).emptied, 1);
});

test('what was told holds for one open and one state of the font: a mend, or another open, and it tells again', async () => {
  const s = await lost(), before = names(s.rootFS, s.base);
  await tell(s);
  await s.open();
  assert.match((await s.run(DO)).note, /^Nothing was emptied yet|^This is not what was told last/, 'told in another open');
  const { run } = await s.run(`triage ${(await s.run('triage')).places[0].id}`);
  await s.run(run);
  const again = await s.run(DO);
  assert.deepEqual([again.open, /^This is not what was told last/.test(again.note)], [undefined, true], 'the place is mended by now');
  assert.deepEqual(names(s.rootFS, s.base), before);
  assert.equal((await s.run(DO)).emptied, 1);
});

test('a list of another version, or one that cannot be read, stays as it is, and nothing is emptied', async () => {
  const s = await lost(), list = `${s.base}originals/emptied.json`, text = `{"version":2,"ids":["${ULID(1)}"]}`;
  await s.rootFS.write(list, text);
  const before = names(s.rootFS, s.base);
  for (const line of ['triage empty', DO]) await assert.rejects(s.run(line), /emptied\.json is from another version of Stemma, so nothing was emptied\. Use that version for it/);
  const mend = failing(s.rootFS, 'read', (p) => p === list);
  await assert.rejects(s.store.emptyOriginals({ projectId: s.id }), /emptied\.json could not be read, so nothing was emptied/);
  mend();
  assert.deepEqual([names(s.rootFS, s.base), dec(await s.rootFS.read(list))], [before, text]);
});

test('a save that stopped is finished first: its journal may put a record in place that names a file', async () => {
  const files = [...kept(1, ['a']), list(1)].map(([n, t]) => /** @type {[string, string]} */ ([`originals/${n}`, t]));
  const fs = createMemoryFS([...files, ['cache/journal.jsonl', '{}']]), { emptied } = await joinOriginals([await originalsIn(fs, '')]);
  assert.deepEqual([emptied.stuck, names(fs).length], [{ why: 'save', file: 'cache/journal.jsonl' }, 3]);
  fs.files.delete('cache/journal.jsonl');
  await joinOriginals([await originalsIn(fs, '')]);
  assert.deepEqual(names(fs), ['emptied.json']);
});

test('only the person may: the agent and CI are refused by name, and a stage of a pipeline before anything runs', async () => {
  const s = await lost(), before = names(s.rootFS, s.base);
  for (const line of ['triage empty', DO, 'triage --permanently empty', 'triage "empty" --permanently']) {
    await assert.rejects(runCommand(s.session, line, { by: 'agent' }), /the person's step/, line);
    await assert.rejects(runCommand(s.session, line, { by: 'mcp' }), /the person's step/, line);
    await assert.rejects(runCommand(s.session, line, { by: 'ci' }), /CI may not empty originals\//, line);
    for (const pipe of [`${line} | inspect`, `find x | ${line}`]) await assert.rejects(s.run(pipe), /cannot be a stage of a pipeline/, pipe);
  }
  for (const line of ['triage settle x1', 'triage reopen x1', 'triage "settle" x1', 'triage --from 5 settle x1']) await assert.rejects(s.run(`${line} | inspect`), /cannot be a stage of a pipeline/);
  await assert.rejects(s.run('triage --permanently'), /goes with triage empty/);
  await assert.rejects(s.run('triage empty x1'), /give nothing/);
  assert.deepEqual(names(s.rootFS, s.base), before);
});

test('a font that was never saved, and one that is open read-only', async () => {
  const s = await lost();
  s.session.font.project.readOnly = true;
  await assert.rejects(tell(s), /open read-only/);
  await s.run('new Other --discard');
  await assert.rejects(tell(s), /never saved/);
});

test('a record that a newer version wrote: only the person\'s own word takes it, its files stay, and it stops what else would go', async () => {
  const s = await lost(), at = `${s.base}originals/`;
  await s.rootFS.write(`${at}${ULID(7)}.json`, '{"version":2,"files":"later"}');
  const told = await tell(s);
  assert.deepEqual([told.records, told.files, told.unread], [2, 1, 1]);
  assert.match(told.note, /1 record could not be read; it goes, and the files it kept stay/);
  assert.equal((await s.run(DO)).emptied, 2);
  assert.deepEqual(names(s.rootFS, s.base), ['emptied.json']);
  // Beside a listed one, one that came after.
  const two = createMemoryFS(kept(1, ['a']).concat([list(1)], [[`${ULID(2)}.json`, '{"version":2}']]).map(([n, t]) => [`originals/${n}`, t]));
  const { emptied } = await joinOriginals([await originalsIn(two, '')]);
  assert.deepEqual([emptied.waiting, emptied.stuck], [1, { why: 'record', file: `${ULID(2)}.json` }]);
  assert.equal(names(two).length, 4);
});

test('what stays: a file that a record left names, one no record names, and one a record names as not kept', async () => {
  for (const [what, more, stays] of /** @type {[string, [string, string][], string[]][]} */ ([
    ['another record names it', kept(2, ['a']), [`${sha('a')}.glif`, `${ULID(2)}.json`]],
    ['no record names it', [[`${sha('z')}.glif`, 'z']], [`${sha('z')}.glif`]],
    ['the listed record says it kept none', [...kept(1, ['z'], { files: [{ file: 'a.glif', sha256: sha('a'), kept: true, lost: null }, { file: 'z.glif', sha256: sha('z'), kept: false, lost: null }] })], [`${sha('z')}.glif`]],
  ])) {
    const fs = createMemoryFS([...new Map([...kept(1, ['a']), list(1), ...more])].map(([n, t]) => [`originals/${n}`, t]));
    await joinOriginals([await originalsIn(fs, '')]);
    assert.deepEqual(names(fs), [...stays, 'emptied.json'].sort(), what);
  }
});

test('two copies: the ids one lists go from both, and a list of another version, or one that cannot be read, stops both', async () => {
  const side = (/** @type {[string, string][]} */ files) => createMemoryFS(files.map(([n, t]) => [`originals/${n}`, t]));
  const join2 = async (/** @type {MemoryFS} */ a, /** @type {MemoryFS} */ b) => (await joinOriginals([await originalsIn(a, ''), await originalsIn(b, '')])).emptied;
  const a = side([...kept(1, ['a']), list(1)]), b = side(kept(1, ['a']));
  assert.deepEqual(await join2(a, b), { records: 1, files: 1, waiting: 0, stuck: null, failed: null });
  assert.deepEqual([names(a), names(b)], [['emptied.json'], ['emptied.json']]);

  // A later version's list: its ids stay out, are never an order to remove, also over a second join and once that list is gone.
  const later = `{"version":2,"ids":["${ULID(1)}"]}`, c = side([...kept(1, ['a']), ...kept(2, ['b']), list(2)]), d = side([['emptied.json', later]]);
  assert.equal((await join2(c, d)).stuck?.why, 'list');
  assert.equal(names(c).length, 5, 'nothing went, also not what this version lists');
  assert.deepEqual(emptiedIds(dec(c.files.get('originals/emptied.json'))), { ids: [ULID(1), ULID(2)], mine: [ULID(2)], later: false, whole: true });
  await join2(c, d);
  d.files.delete('originals/emptied.json');
  await join2(c, d);
  assert.deepEqual(names(c), [`${sha('a')}.glif`, `${ULID(1)}.json`, 'emptied.json'].sort(), 'the person\'s own went, the later version\'s stayed');
  assert.ok(!names(d).includes(`${ULID(1)}.json`), 'and it is brought nowhere');
  // The person's own emptying makes it one of this version's.
  c.files.set('originals/emptied.json', enc(withEmptied(dec(c.files.get('originals/emptied.json')), [ULID(1)])));
  await join2(c, d);
  assert.deepEqual(names(c), ['emptied.json']);

  // One read of a list that fails: nothing goes, and no record is brought where it may have been emptied.
  const e = side([...kept(1, ['a']), ...kept(2, ['b']), list(2)]), f = side([list(1)]), mend = failing(f, 'read', (p) => p.endsWith('emptied.json'));
  assert.equal((await join2(e, f)).stuck?.why, 'list');
  assert.deepEqual([names(e).length, names(f)], [5, ['emptied.json']]);
  mend();
  await join2(e, f);
  assert.deepEqual([names(e), names(f)], [['emptied.json'], ['emptied.json']]);
});

test('an older build reads the ids of a list as they are, and an id under both names is held, not removed', () => {
  const text = withEmptied(null, [ULID(1), ULID(2)], [ULID(2)]);
  assert.deepEqual(JSON.parse(text), { version: 1, ids: [ULID(1), ULID(2)], later: [ULID(2)] });
  assert.deepEqual(emptiedIds(text)?.mine, [ULID(1)]);
  assert.deepEqual(emptiedIds(withEmptied(text, [ULID(2)]))?.mine, [ULID(1), ULID(2)], 'the person\'s own word takes it out');
  assert.deepEqual(emptiedIds(withEmptied(text, [ULID(2)], [ULID(2)]))?.mine, [ULID(1)]);
});

test('a stop at any write, move or removal loses nothing that is needed, and the next open or join finishes it', async () => {
  for (let stop = 0; ; stop++) {
    // Its own stores without locks, since a tab that dies gives its locks back and a call that hangs here would not.
    const s = await lost(), all = names(s.rootFS, s.base), store = createProjectStore(s.rootFS, { locks: null }), { facts } = await store.emptyOriginals({ projectId: s.id });
    let n = 0, died = false;
    const hang = (/** @type {string} */ m) => { const fs = /** @type {any} */ (s.rootFS), was = fs[m].bind(fs); fs[m] = (/** @type {any[]} */ ...a) => { if (died || n++ === stop) { died = true; return new Promise(() => {}); } return was(...a); }; return () => { fs[m] = was; }; };
    const back = ['write', 'rename', 'remove'].map(hang);
    await Promise.race([store.emptyOriginals({ projectId: s.id, expect: facts }), new Promise((ok) => { setTimeout(ok, 60); })]);
    for (const b of back) b();
    if (!died) { assert.ok(stop >= 4, `${stop} steps`); break; }
    const now = names(s.rootFS, s.base), listed = now.includes('emptied.json');
    if (!listed) assert.deepEqual(now.filter((x) => !x.includes('tmp')), all, `step ${stop}: without the list nothing went`);
    else if (now.some((x) => /^[0-9a-f]{64}/.test(x))) assert.ok(now.some((x) => /^[0-9A-Z]{26}\.json$/.test(x)), `step ${stop}: a file that is left still has its record`);
    const { report } = await createProjectStore(s.rootFS, { locks: null }).load({ projectId: s.id });
    assert.deepEqual(names(s.rootFS, s.base).filter((x) => !x.includes('tmp')), listed ? ['emptied.json'] : all, `step ${stop}: after the next open`);
    assert.equal(report.emptied?.waiting ?? 0, 0);
  }
});

test('a move that fails: the open and the save go on, triage empty says so and what to do, and the next try finishes', async () => {
  const s = await lost();
  await tell(s);
  const mend = failing(s.rootFS, 'rename', (p) => /originals\/[0-9a-f]{64}/.test(p));
  await assert.rejects(s.run(DO), /triage empty: 0 records and 0 files went\. 1 emptied record is still in originals\/: The disk says no\. Run triage empty, and then triage empty --permanently, again\./);
  const report = (await createProjectStore(s.rootFS).load({ projectId: s.id })).report;
  assert.deepEqual([report.emptied.waiting, report.emptied.failed], [1, 'The disk says no']);
  const opened = await s.open();
  assert.match(opened.notes.join(' '), /1 emptied record is still in originals\/: The disk says no/);
  await s.run('edit setWidth width=640 -- Wider');
  await s.run('save');
  const told = await tell(s);
  assert.deepEqual([told.records, told.waiting], [0, 1]);
  mend();
  assert.equal((await s.run(DO)).emptied, 1);
  assert.deepEqual(names(s.rootFS, s.base), ['emptied.json']);
});

test('with a linked folder both are emptied; one that cannot be reached holds back the store\'s files until the next sync', async () => {
  for (const reached of [true, false]) {
    const s = await lost(), disk = createMemoryFS();
    await link(s, disk);
    assert.equal(names(disk).length, 2);
    assert.match((await tell(s)).note, /in the folder Desk they are removed for good/);
    const mend = reached ? () => {} : failing(disk, 'list', () => true), kids = reached ? () => {} : failing(disk, 'children', () => true);
    if (!reached) assert.match((await s.run(DO)).note, /^This is not what was told last, so nothing was emptied\..* The folder Desk could not be looked at \(The disk says no\), so what it still holds is not in this\./);
    const done = await s.run(DO);
    if (!reached) {
      assert.match(done.note, /^The folder Desk could not be reached \(The disk says no\), so no file was removed yet/);
      assert.deepEqual([names(s.rootFS, s.base).length, names(disk).length], [3, 2]);
      // An open from the browser's list, with no folder in reach, waits, and says so in triage empty.
      await createProjectStore(s.rootFS).load({ projectId: s.id });
      assert.equal(names(s.rootFS, s.base).length, 3, 'a project once linked waits');
      mend(); kids();
      await s.run('edit setWidth width=640 -- Wider');
      await s.run('save');
    }
    assert.deepEqual([names(s.rootFS, s.base), names(disk)], [['emptied.json'], ['emptied.json']]);
    assert.deepEqual(Object.keys(JSON.parse(dec(await s.rootFS.read(`${s.base}cache/linked.json`)))).filter((p) => /originals\/[0-9a-f]{64}/.test(p)), [], 'no note is left of a file that went');
  }
});

test('a project that was linked once: an open leaves what waits, and the person\'s own word empties the browser\'s copy and says the folder was not asked', async () => {
  const s = await lost(), disk = createMemoryFS();
  await link(s, disk);
  await s.run('new Other --discard'); await s.open();
  const told = await tell(s);
  assert.match(told.note, /was in step with a folder that is not linked now\. That folder is not asked/);
  assert.equal((await s.run(DO)).emptied, 1);
  assert.deepEqual([names(s.rootFS, s.base), names(disk).length], [['emptied.json'], 2]);
  await s.store.syncLinked({ projectId: s.id, linkedFS: disk });
  assert.deepEqual(names(disk), ['emptied.json'], 'the folder follows when it is linked again');
});

test('a record that comes into the folder while it is joined: nothing goes in either, and the next join keeps its file', async () => {
  const s = await lost(), disk = createMemoryFS();
  await link(s, disk);
  await tell(s);
  const [file] = names(disk).filter((n) => /^[0-9a-f]{64}/.test(n)), { list: was } = disk;
  let looks = 0;
  disk.list = async (p) => { if (p === 'originals' && looks++ === 3) disk.files.set(`originals/${ULID(9)}.json`, enc(JSON.stringify({ version: 1, id: ULID(9), t: '2026-12-23T00:00:00Z', from: null, files: [{ file: N, sha256: file.slice(0, 64), kept: true, lost: null }], places: [], morePlaces: 0, settled: [] }))); return was.call(disk, p); };
  await assert.rejects(s.run(DO), /another program wrote originals\/01KC6YT7AG0000000000000009\.json meanwhile/);
  assert.ok(looks > 3 && names(disk).includes(file) && names(s.rootFS, s.base).includes(file));
  disk.list = was;
  await s.store.syncLinked({ projectId: s.id, linkedFS: disk });
  for (const fs of [names(disk), names(s.rootFS, s.base)]) assert.deepEqual(fs, [file, `${ULID(9)}.json`, 'emptied.json'].sort());
});

test('a writer whose kept file another program takes away puts it back before it replaces the source', async () => {
  const s = await openBroken({}), disk = createMemoryFS();
  await link(s, disk);
  const theirs = marked(dec(disk.files.get(N))), name = `originals/${sha(theirs)}.glif`;
  disk.files.set(N, enc(theirs));
  await s.run('new Other --discard');
  const opened = createProjectStore(createMemoryFS()), r = await opened.importFiles({ files: [...disk.files].map(([p, d]) => [`X.stemma/${p}`, d]), linked: true });
  const { font } = await opened.load({ projectId: r.projectId });
  font.glyphs.n.layers['m-light'].width = 641;
  await opened.save({ font });
  const { write } = disk;
  let replaced = false;
  disk.write = async (p, d) => { await write.call(disk, p, d); if (p === name && !replaced) { replaced = true; disk.files.delete(name); } };
  await opened.syncLinked({ projectId: r.projectId, linkedFS: disk });
  assert.ok(replaced, 'the kept file was written once and taken away');
  assert.notEqual(dec(disk.files.get(N)), theirs);
  assert.equal(dec(disk.files.get(name)), theirs);
});

test('an open leaves emptied records out, with and without a copy in the trash, and a zip never holds them', async () => {
  const s = await lost(), old = await unzipTree((await s.store.exportZip({ projectId: s.id })).bytes);
  const top = [...old.keys()][0].split('/')[0], zipOf = async (/** @type {[string, string][]} */ more) => zipTree(new Map([...old, ...more.map(([p, t]) => /** @type {[string, Uint8Array]} */ ([`${top}/originals/${p}`, enc(t)]))]));
  const id = names(s.rootFS, s.base).find((n) => /^[0-9A-Z]{26}\.json$/.test(n))?.slice(0, 26);
  const bytes = await zipOf([['emptied.json', JSON.stringify({ version: 1, ids: [id] })]]);
  const fresh = createProjectStore(createMemoryFS()), r = await fresh.importZip({ bytes });
  assert.deepEqual([r.report.emptied.records, r.report.emptied.files], [1, 1]);
  const files = await fresh.readFiles({ projectId: r.projectId, prefix: 'originals/' });
  assert.deepEqual(files.map(([p]) => p).filter((p) => !p.includes('.gitignore')), ['originals/emptied.json']);

  // The older zip over the emptied project: the copy in the trash has the list.
  await tell(s); await s.run(DO);
  await s.store.importZip({ bytes: await zipOf([]) });
  const now = [...s.rootFS.files.keys()].filter((p) => p.startsWith('projects/') && /originals\/[0-9A-Z]{26}\.json$/.test(p));
  assert.deepEqual(now, [], 'an older zip does not bring it back while the trash remembers');

  // A zip made while a record waits.
  const w = await lost();
  await tell(w);
  const mend = failing(w.rootFS, 'rename', (p) => /originals\/[0-9a-f]{64}/.test(p));
  await assert.rejects(w.run(DO));
  const tree = await unzipTree((await w.store.exportZip({ projectId: w.id })).bytes);
  assert.deepEqual([...tree.keys()].filter((p) => /originals\/(?:[0-9A-Z]{26}|[0-9a-f]{64})\./.test(p)), []);
  mend();
});

test('a person\'s word on a place whose record was emptied meanwhile is refused; a record that was never there is made', async () => {
  const s = await lost(), { id } = (await s.run('triage')).places[0], { sayOfPlaces } = s.store;
  s.store.sayOfPlaces = async (/** @type {any} */ ask) => { const r = names(s.rootFS, s.base).find((n) => /^[0-9A-Z]{26}\.json$/.test(n)) ?? ''; await s.rootFS.write(`${s.base}originals/emptied.json`, JSON.stringify({ version: 1, ids: [r.slice(0, 26)] })); return sayOfPlaces(ask); };
  await assert.rejects(s.run(`triage settle ${id}`), /was not settled: its record was emptied meanwhile/);
  assert.equal(names(s.rootFS, s.base).filter((n) => /^[0-9A-Z]{26}\.json$/.test(n)).length, 1, 'and no new one is made');
});

test('an emptying in another tab: this one\'s next save carries no word over from it', async () => {
  const s = await lost({ remember: true });
  await s.run(`triage settle ${(await s.run('triage')).places[0].id}`);
  const other = createProjectStore(s.rootFS), { facts } = await other.emptyOriginals({ projectId: s.id });
  assert.equal((await other.emptyOriginals({ projectId: s.id, expect: { ...facts, files: 5 } })).emptied, undefined, 'another telling than what is there');
  assert.equal((await other.emptyOriginals({ projectId: s.id, expect: facts })).emptied?.records, 1);
  await s.run('edit setWidth width=640 -- Wider');
  assert.equal((await s.run('save')).notice, undefined, 'this tab still lists what went');
  assert.deepEqual(names(s.rootFS, s.base), ['emptied.json']);
});

test('an emptying in another tab that left its record: a record this tab makes takes no settle from it, though this tab never saw the list', async () => {
  const s = await lost({ remember: true });
  await s.rootFS.write(s.base + O, marked(dec(await s.rootFS.read(s.base + O))));
  await s.open();
  await s.run(`triage settle ${(await s.run('triage')).places[0].id}`);
  const there = () => names(s.rootFS, s.base).filter((n) => /^[0-9A-Z]{26}\.json$/.test(n)), was = there();
  const other = createProjectStore(s.rootFS), { facts } = await other.emptyOriginals({ projectId: s.id }), mend = failing(s.rootFS, 'rename', (p) => /originals\/[0-9a-f]{64}/.test(p));
  assert.equal(facts.settled, 1);
  assert.equal((await other.emptyOriginals({ projectId: s.id, expect: facts })).emptied?.waiting, 1);
  mend();
  await s.run(`edit ${JSON.stringify([{ op: 'setWidth', glyph: 'o', args: { width: 640 } }])} -- Wider`);
  await s.run('save');
  const made = there().filter((n) => !was.includes(n));
  assert.deepEqual([was.length, made.length], [1, 1]);
  assert.deepEqual(JSON.parse(dec(await s.rootFS.read(`${s.base}originals/${made[0]}`))).settled, []);
});

test('what only the linked folder has left of an emptying is told before it goes, and said to go for good; a record nobody emptied stays there', async () => {
  const s = await lost(), disk = createMemoryFS();
  await link(s, disk);
  const [record, file] = pair(disk), other = `${ULID(9)}.json`;
  for (const n of [file, record]) await s.rootFS.remove(`${s.base}originals/${n}`);
  // No list names it: nothing to empty, and the second line touches neither copy.
  for (const line of ['triage empty', DO, DO]) assert.equal((await s.run(line)).note, 'There is nothing to empty in originals/.');
  assert.deepEqual([names(s.rootFS, s.base), names(disk)], [[], [record, file].sort()]);
  await s.rootFS.write(`${s.base}originals/emptied.json`, JSON.stringify({ version: 1, ids: [record.slice(0, 26)] }));
  disk.files.set(`originals/${other}`, enc(kept(9, ['z'])[1][1]));
  disk.files.set(`originals/${sha('z')}.glif`, enc('z'));
  const told = await tell(s);
  assert.deepEqual([told.records, told.waiting, told.files], [0, 1, 1]);
  assert.match(told.note, /^1 record emptied before is still there and goes too\. triage empty --permanently removes them from the folder Desk for good\. This browser has no copy of them\.$/);
  assert.equal(names(disk).length, 4);
  const done = await s.run(DO);
  assert.deepEqual([done.emptied, done.files, done.note, trashed(s).length], [1, 1, 'In the folder Desk they are gone.', 0]);
  assert.deepEqual(names(disk), [`${sha('z')}.glif`, other, 'emptied.json'].sort());
});

test('a list that only the linked folder has counts too: what it names and still holds is told, and goes', async () => {
  const s = await openBroken({}), disk = createMemoryFS();
  await link(s, disk);
  for (const [n, d] of [...kept(1, ['a']), list(1)]) disk.files.set(`originals/${n}`, enc(d));
  const told = await tell(s);
  assert.deepEqual([told.records, told.waiting, told.files], [0, 1, 1]);
  assert.equal((await s.run(DO)).emptied, 1);
  assert.deepEqual([names(disk), names(s.rootFS, s.base)], [['emptied.json'], ['emptied.json']]);
});

test('a file that a record only the folder has names is not told as going, and stays', async () => {
  const s = await lost(), disk = createMemoryFS();
  await link(s, disk);
  const [, file] = pair(disk);
  disk.files.set(`originals/${ULID(9)}.json`, enc(kept(9, [], { files: [{ file: N, sha256: file.slice(0, 64), kept: true, lost: null }] })[0][1]));
  const told = await tell(s);
  assert.deepEqual([told.records, told.files], [1, 0]);
  const done = await s.run(DO);
  assert.deepEqual([done.emptied, done.files], [1, 0]);
  assert.deepEqual(names(disk), [`${ULID(9)}.json`, file, 'emptied.json'].sort());
});

test('with nothing to empty, neither line writes anything', async () => {
  const s = await openBroken({}), before = [...s.rootFS.files.keys()].sort();
  for (const line of ['triage empty', DO, DO]) assert.equal((await s.run(line)).note, 'There is nothing to empty in originals/.');
  assert.deepEqual([...s.rootFS.files.keys()].sort(), before);
});

test('triage says that emptied records wait, and an open whose note of the folder cannot be read lets them wait', async () => {
  const s = await lost(), id = names(s.rootFS, s.base).find((n) => /^[0-9A-Z]{26}\.json$/.test(n))?.slice(0, 26);
  await s.rootFS.write(`${s.base}originals/emptied.json`, JSON.stringify({ version: 1, ids: [id] }));
  assert.match((await s.run('triage')).notes.join(' '), /1 emptied record is still in originals\/\. triage empty tells what would go\./);
  const mend = failing(s.rootFS, 'read', (p) => p.endsWith('cache/linked.json'));
  await createProjectStore(s.rootFS).load({ projectId: s.id });
  assert.equal(names(s.rootFS, s.base).length, 3);
  mend();
  await createProjectStore(s.rootFS).load({ projectId: s.id });
  assert.deepEqual(names(s.rootFS, s.base), ['emptied.json']);
});

test('a file of originals/ that cannot be read: both lines say so, and nothing is emptied', async () => {
  const s = await lost(), before = names(s.rootFS, s.base);
  await tell(s);
  const mend = failing(s.rootFS, 'read', (p) => /originals\/[0-9A-Z]{26}\.json$/.test(p));
  for (const line of ['triage empty', DO]) await assert.rejects(s.run(line), /^Error: triage empty: originals\/ could not be read \(The disk says no\), so nothing was emptied\.$/);
  mend();
  assert.deepEqual(names(s.rootFS, s.base), before);
});

test('what holds an emptied file back: a later version\'s record that shares it, a record that cannot be read, and a copy that only gives', async () => {
  const side = (/** @type {[string, string][]} */ files) => createMemoryFS([...new Map(files)].map(([n, t]) => [`originals/${n}`, t]));
  const held = side([...kept(1, ['a', 'b']), ...kept(2, ['a']), ['emptied.json', JSON.stringify({ version: 1, ids: [ULID(1), ULID(2)], later: [ULID(2)] })]]);
  assert.equal((await joinOriginals([await originalsIn(held, '')])).emptied.records, 1);
  assert.deepEqual(names(held), [`${sha('a')}.glif`, `${ULID(2)}.json`, 'emptied.json'].sort());

  const unread = side([...kept(1, ['a']), ...kept(2, ['a']), list(1)]), mend = failing(unread, 'read', (p) => p.endsWith(`${ULID(2)}.json`));
  assert.deepEqual((await joinOriginals([await originalsIn(unread, '')])).emptied.stuck, { why: 'record', file: `${ULID(2)}.json` });
  mend();
  assert.equal(names(unread).length, 4);

  // One of a later version in this one's shape may keep files in a way nobody here knows.
  const newer = side([...kept(1, ['a']), list(1), ...kept(2, [], { version: 2, also: [sha('a')] })]);
  assert.deepEqual((await joinOriginals([await originalsIn(newer, '')])).emptied.stuck, { why: 'record', file: `${ULID(2)}.json` });
  assert.equal(names(newer).length, 4);

  const own = side([...kept(1, ['a']), list(1)]), trash = side(kept(1, ['a']));
  assert.equal((await joinOriginals([await originalsIn(trash, '', { into: false }), await originalsIn(own, '')])).emptied.records, 1);
  assert.deepEqual([names(own), names(trash).length], [['emptied.json'], 2]);
});

test('a record that only a later version listed goes with the person\'s own word', async () => {
  const s = await lost(), id = names(s.rootFS, s.base).find((n) => /^[0-9A-Z]{26}\.json$/.test(n))?.slice(0, 26);
  await s.rootFS.write(`${s.base}originals/emptied.json`, JSON.stringify({ version: 1, ids: [id], later: [id] }));
  const told = await tell(s);
  assert.deepEqual([told.records, told.files, told.waiting], [1, 1, undefined]);
  assert.equal((await s.run(DO)).emptied, 1);
  assert.deepEqual(names(s.rootFS, s.base), ['emptied.json']);
});

test('a source that a sync removes from the folder has its kept file there again first', async () => {
  const s = await openBroken({}), disk = createMemoryFS();
  await link(s, disk);
  const theirs = marked(dec(disk.files.get(O))), name = `originals/${sha(theirs)}.glif`;
  disk.files.set(O, enc(theirs));
  await s.run('new Other --discard');
  const opened = createProjectStore(createMemoryFS()), r = await opened.importFiles({ files: [...disk.files].map(([p, d]) => [`X.stemma/${p}`, d]), linked: true });
  const { font } = await opened.load({ projectId: r.projectId });
  delete font.glyphs.o;
  await opened.save({ font });
  const { write } = disk;
  let taken = false;
  disk.write = async (p, d) => { await write.call(disk, p, d); if (p === name && !taken) { taken = true; disk.files.delete(name); } };
  await opened.syncLinked({ projectId: r.projectId, linkedFS: disk });
  assert.deepEqual([taken, disk.files.has(O), dec(disk.files.get(name))], [true, false, theirs]);
});

test('a load with no list asks once for it and never lists originals/; with a list and nothing left, one listing more', async () => {
  const s = await lost(), count = async () => {
    /** @type {string[]} */
    const asked = [];
    const { read, children } = s.rootFS;
    s.rootFS.read = async (p) => { if (p.includes('/originals/')) asked.push(`read ${p.split('/').at(-1)}`); return read.call(s.rootFS, p); };
    s.rootFS.children = async (p) => { if (p?.endsWith('/originals')) asked.push('list'); return children.call(s.rootFS, p); };
    await createProjectStore(s.rootFS).load({ projectId: s.id });
    s.rootFS.read = read; s.rootFS.children = children;
    return asked;
  };
  const without = await count();
  assert.deepEqual([without.filter((a) => a === 'list').length, without.filter((a) => a === 'read emptied.json').length], [0, 1]);
  await tell(s); await s.run(DO);
  const withList = await count();
  assert.deepEqual([withList.filter((a) => a === 'list').length, withList.filter((a) => a === 'read emptied.json').length], [1, 1]);
});

/** The font with a bad place as a folder on disk, saved once. */
async function onDisk() {
  const dir = await tempDir('stemma-empty-'), at = join(dir, 'Test.stemma'), s = await lost();
  for (const p of await s.rootFS.list(s.base)) if (!p.includes('/cache/')) { const to = join(at, p.slice(s.base.length)); await mkdir(dirname(to), { recursive: true }); await writeFile(to, /** @type {Uint8Array} */ (await s.rootFS.read(p))); }
  const there = async () => (await readdir(join(at, 'originals'))).filter((n) => n !== '.gitignore').sort();
  const bin = new URL('../bin/stemma.mjs', import.meta.url).pathname;
  return { at, there, run: (/** @type {string[]} */ ...lines) => spawnSync(process.execPath, [bin, at, ...lines.flatMap((l) => ['-e', l])], { encoding: 'utf8', input: '' }) };
}

test('in the binary each run is a new open, so the two lines go in one; the files go from the disk', async () => {
  const b = await onDisk(), before = await b.there();
  const told = b.run('triage empty');
  assert.match(told.stdout, /removes them from the disk for good\. Each run of stemma is a new open, so give both in one: stemma .*Test\.stemma -e 'triage empty' -e 'triage empty --permanently'/, told.stderr);
  b.run(DO);
  assert.deepEqual(await b.there(), before, 'told in another run');
  const done = b.run('triage empty', DO);
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /They are gone from the disk/);
  assert.deepEqual(await b.there(), ['emptied.json']);
  const next = b.run('triage', 'edit setWidth width=640 -- Wider', 'save');
  assert.equal(next.status, 0, next.stderr);
  assert.deepEqual(await b.there(), ['emptied.json']);
});

test('in the binary: an emptying that cannot reach the disk emptied nothing, also not with the next save', async (t) => {
  t.after(() => useSurface('node'));
  const b = await onDisk(), before = await b.there(), host = await openHost({ folder: b.at, caller: 'shell' });
  await host.run('triage empty');
  await chmod(join(b.at, 'originals'), 0o555);
  try { await assert.rejects(host.run(DO), /triage empty: nothing was emptied, since .* could not be written: .*\. Run it again\./); } finally { await chmod(join(b.at, 'originals'), 0o755); }
  await host.run('edit setWidth width=640 -- Wider');
  await host.run('save');
  assert.deepEqual(await b.there(), before);
  await host.run('triage empty');
  assert.equal((await host.run(DO)).emptied, 1);
  assert.deepEqual(await b.there(), ['emptied.json']);
});

test('in the binary: a folder that another program emptied gives its records up at the open, and the next save takes them from the disk, but not when it is refused or another record came', async (t) => {
  t.after(() => useSurface('node'));
  for (const how of ['saved', 'refused', 'a record came']) {
    const b = await onDisk(), before = await b.there(), id = before.find((n) => /^[0-9A-Z]{26}\.json$/.test(n))?.slice(0, 26), file = before.find((n) => /^[0-9a-f]{64}/.test(n)) ?? '';
    await writeFile(join(b.at, 'originals', 'emptied.json'), JSON.stringify({ version: 1, ids: [id] }));
    const host = await openHost({ folder: b.at, caller: 'shell' });
    assert.equal((await host.run('triage')).places?.length ?? 0, 0, how);
    await host.run('edit setWidth width=640 -- Wider');
    if (how === 'refused') await writeFile(join(b.at, N), (await readFile(join(b.at, N), 'utf8')).replace(/<advance[^>]*>/, '<advance width="999"/>'));
    if (how === 'a record came') await writeFile(join(b.at, 'originals', `${ULID(9)}.json`), JSON.stringify({ version: 1, id: ULID(9), t: '2026-12-23T00:00:00Z', from: null, files: [{ file: N, sha256: file.slice(0, 64), kept: true, lost: null }], places: [], morePlaces: 0, settled: [] }));
    const err = await host.run('save').then(() => null, (/** @type {Error} */ e) => e);
    assert.equal(!!err, how === 'refused', err?.message);
    const now = await b.there();
    if (how === 'saved') assert.deepEqual(now, ['emptied.json']);
    else assert.ok(before.every((n) => how === 'refused' ? now.includes(n) : n !== file || now.includes(n)), `${how}: ${now}`);
  }
});

test('in the binary: the telling counts what only the disk still has', async (t) => {
  t.after(() => useSurface('node'));
  for (const how of ['listed', 'needed']) {
    const b = await onDisk(), before = await b.there(), id = before.find((n) => /^[0-9A-Z]{26}\.json$/.test(n))?.slice(0, 26), file = before.find((n) => /^[0-9a-f]{64}/.test(n)) ?? '';
    if (how === 'listed') await writeFile(join(b.at, 'originals', 'emptied.json'), JSON.stringify({ version: 1, ids: [id] }));
    const host = await openHost({ folder: b.at, caller: 'shell' });
    // A record that came after the open, and names the same kept file.
    if (how === 'needed') await writeFile(join(b.at, 'originals', `${ULID(9)}.json`), JSON.stringify({ version: 1, id: ULID(9), t: '2026-12-23T00:00:00Z', from: null, files: [{ file: N, sha256: file.slice(0, 64), kept: true, lost: null }], places: [], morePlaces: 0, settled: [] }));
    const told = await host.run('triage empty');
    assert.deepEqual([told.records, told.files, told.waiting ?? 0], how === 'listed' ? [0, 1, 1] : [1, 0, 0], `${how}: ${told.note}`);
    const done = await host.run(DO);
    assert.equal(done.files, told.files, how);
    assert.deepEqual(await b.there(), how === 'listed' ? ['emptied.json'] : [`${ULID(9)}.json`, file, 'emptied.json'].sort(), how);
  }
});

/** Run fn with one call of node:fs/promises put in the way of the binary. @param {'writeFile' | 'rm'} name @param {(path: string) => void | Promise<void>} first what happens just before it @param {() => Promise<any>} fn */
async function during(name, first, fn) {
  const was = /** @type {any} */ (fsp)[name];
  Object.assign(fsp, { [name]: async (/** @type {any[]} */ ...a) => { await first(String(a[0])); return was(...a); } });
  syncBuiltinESMExports();
  try { return await fn(); } finally { Object.assign(fsp, { [name]: was }); syncBuiltinESMExports(); }
}

test('in the binary\'s own writing: a record that comes meanwhile keeps its file, a file that will not go keeps its record, and a kept file that was taken away comes back', async (t) => {
  t.after(() => useSurface('node'));
  const emptiedThere = async () => {
    const b = await onDisk(), before = await b.there(), id = before.find((n) => /^[0-9A-Z]{26}\.json$/.test(n))?.slice(0, 26), file = before.find((n) => /^[0-9a-f]{64}/.test(n)) ?? '';
    await writeFile(join(b.at, 'originals', 'emptied.json'), JSON.stringify({ version: 1, ids: [id] }));
    const host = await openHost({ folder: b.at, caller: 'shell' });
    await host.run('edit setWidth width=640 -- Wider');
    return { ...b, host, before, file };
  };
  const a = await emptiedThere(), { writeFile: write } = fsp;
  let came = false;
  const said = await during('writeFile', async (p) => {
    if (came || !p.includes('glyphs')) return;
    came = true;
    await write(join(a.at, 'originals', `${ULID(9)}.json`), JSON.stringify({ version: 1, id: ULID(9), t: '2026-12-23T00:00:00Z', from: null, files: [{ file: N, sha256: a.file.slice(0, 64), kept: true, lost: null }], places: [], morePlaces: 0, settled: [] }));
  }, () => a.host.run('save'));
  assert.ok(came);
  assert.match(said.notice, /1 emptied record is still in originals\/: another program wrote originals\/01KC6YT7AG0000000000000009\.json meanwhile/);
  assert.deepEqual(await a.there(), [...a.before, `${ULID(9)}.json`, 'emptied.json'].sort());
  await a.host.run('save');
  assert.deepEqual(await a.there(), [a.file, `${ULID(9)}.json`, 'emptied.json'].sort(), 'the next save takes the record alone');

  const b = await emptiedThere();
  const stuck = await during('rm', (p) => { if (/originals.[0-9a-f]{64}/.test(p)) throw new Error('The disk says no'); }, () => b.host.run('save'));
  assert.match(stuck.notice, /1 emptied record is still in originals\/: The disk says no/);
  assert.deepEqual(await b.there(), [...b.before, 'emptied.json'].sort());
  await b.host.run('save');
  assert.deepEqual(await b.there(), ['emptied.json']);

  const c = await onDisk(), mine = join(c.at, O), theirs = marked(await readFile(mine, 'utf8')), name = `${sha(theirs)}.glif`;
  await writeFile(mine, theirs);
  const host = await openHost({ folder: c.at, caller: 'shell' });
  await host.run(`edit ${JSON.stringify([{ op: 'setWidth', glyph: 'o', args: { width: 640 } }])} -- Wider`);
  let gone = false;
  await during('writeFile', async (p) => { if (!gone && p.includes('history') && (await c.there()).includes(name)) { gone = true; await fsp.rm(join(c.at, 'originals', name)); } }, () => host.run('save'));
  assert.ok(gone);
  assert.notEqual(await readFile(mine, 'utf8'), theirs);
  assert.equal(await readFile(join(c.at, 'originals', name), 'utf8'), theirs);
});
