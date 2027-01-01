// What a project hands over (src/store/project.js, outgoingTree) and the one way to find its folder (projectRoot), for a
// save that was cut short: docs/design/stemma-project-folder.md, "All projects in one file", pull request 1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createMemoryFS } from '../src/store/fs.js';
import { loadProject, outgoingTree, saveProject, SAVE_TOKEN } from '../src/store/project.js';
import { createProjectStore } from '../src/store/store.js';
import { unzipTree, zipTree, ZIP_MOST } from '../src/store/zip.js';
import { page } from './fixtures/storePage.js';
import { stopping } from './support/stopping.js';

/** @typedef {ReturnType<typeof createMemoryFS>} MemoryFS */

const ID = '01KC6YT7AGQ7FDMNS9NPY36HPT', AT = `projects/${ID}/`, ROOT = 'StemmaTest.stemma', DIR = `${ROOT}/sources/StemmaTest-Light.ufo/glyphs`;
const enc = (/** @type {string} */ t) => new TextEncoder().encode(t), dec = (/** @type {Uint8Array | null | undefined} */ d) => new TextDecoder().decode(d ?? undefined);
/** Files as text, to compare. @param {Iterable<[string, Uint8Array]>} files */
const shown = (files) => Object.fromEntries([...files].map(([p, d]) => [p, dec(d)]).sort(([a], [b]) => (a < b ? -1 : 1)));
/** One lock for every name, as if no other tab were there. */
const locks = /** @type {any} */ ({ request: async (/** @type {string} */ _n, /** @type {any} */ a, /** @type {any} */ b) => (b ?? a)({}) });
/** The project's files as a store has them. @param {Iterable<[string, Uint8Array]>} files */
const inStore = (files) => createMemoryFS([...files].map(([p, d]) => /** @type {[string, Uint8Array]} */ ([AT + p, d])));

/**
 * A saved project that has another project in it, whose stemma.json no save of the first writes; and the font of one save
 * that changes n, adds w, deletes v and renames the family. other: where that other project is.
 */
async function project(other = `${ROOT}/kept/Deeper.stemma`) {
  const fs = createMemoryFS();
  await saveProject(fs, { ...createSampleFont(), project: /** @type {any} */ ({ dir: null, manifest: { id: ID } }) });
  const deep = createMemoryFS();
  await saveProject(deep, { ...createSampleFont(), familyName: 'Deeper' });
  for (const [p, d] of deep.files) if (!p.includes('/cache/')) fs.files.set(p.replace(/^Deeper\.stemma/, other), d);
  fs.files.set(`${ROOT}/.DS_Store`, enc('a Mac was here'));
  const { font } = await loadProject(fs);
  const { v, ...rest } = font.glyphs, glyphs = structuredClone(rest);
  for (const l of Object.values(glyphs.n.layers)) l.width = 777;
  const next = { ...font, familyName: 'Stemma Sans', glyphs: { ...glyphs, w: { ...structuredClone(v), name: 'w', id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', unicodes: [] } } };
  next.project = { ...font.project, manifest: { ...font.project.manifest, name: 'Stemma Sans' } };
  return { files: [...fs.files], font, next };
}
/** The steps of a save. @param {Iterable<[string, Uint8Array]>} files @param {any} font @param {any} [opts] */
async function stepsOf(files, font, opts) {
  /** @type {string[]} */
  const steps = [];
  await saveProject(stopping(createMemoryFS(files), Infinity, steps), font, opts);
  return steps;
}
/** The files after a save that stopped before step `at`. @param {Iterable<[string, Uint8Array]>} files @param {any} font @param {number} at @param {any} [opts] */
async function cutAt(files, font, at, opts) {
  const fs = createMemoryFS(files);
  await assert.rejects(saveProject(stopping(fs, at), font, opts), /stopped/);
  return fs;
}
const MANIFEST = `rename ${ROOT}/stemma.json`;

test('a save stopped at any step: both doors give what an open there reads, and the export writes nothing', async () => {
  const { files, font, next } = await project(), steps = await stepsOf(files, next), bad = [];
  assert.ok(steps.includes(MANIFEST) && steps.includes(`rename ${DIR}/n.glif`));
  const families = new Set();
  for (let at = 0; at < steps.length; at++) {
    const cut = await cutAt(files, next, at), rootFS = inStore(cut.files), before = shown(rootFS.files);
    const store = createProjectStore(rootFS, { locks });
    try {
      const one = await store.exportZip({ projectId: ID }), two = await store.exportFile({ projectId: ID });
      assert.deepEqual(shown(rootFS.files), before, 'nothing is written');
      const opened = createMemoryFS(cut.files), { font: read } = await loadProject(opened);
      const want = shown((await outgoingTree(opened)).tree), got = shown(await unzipTree(one.bytes));
      // What the open left on disk, apart from what never goes out.
      assert.deepEqual(want, shown([...opened.files].filter(([p]) => !p.includes('/cache/') && !p.endsWith('.DS_Store'))));
      assert.deepEqual(got, want);
      assert.deepEqual(shown(await unzipTree(two.bytes)), want);
      assert.deepEqual([one.fileName, two.fileName], [`${ROOT}.zip`, `${ROOT}.zip`]);
      families.add(read.familyName);
    } catch (err) { bad.push(`${steps[at]}: ${/** @type {Error} */ (err).message.split('\n')[0]}`); }
  }
  assert.deepEqual(bad, []);
  assert.deepEqual([...families], [font.familyName, 'Stemma Sans']);
});

for (const [where, other] of [['deeper', `${ROOT}/kept/Deeper.stemma`], ['as deep and later by name', 'Zeta.stemma']]) test(`a save stopped as it put stemma.json in place: the project is taken, and not the font in a folder ${where}`, async () => {
  const { files, next } = await project(other), steps = await stepsOf(files, next), cut = await cutAt(files, next, steps.indexOf(MANIFEST));
  assert.ok(!cut.files.has(`${ROOT}/stemma.json`) && cut.files.has(`${ROOT}/stemma.json.stemma-tmp`) && cut.files.has(`${other}/stemma.json`));
  const store = createProjectStore(inStore(cut.files), { locks });
  assert.deepEqual(await store.list(), [{ id: ID, name: 'Stemma Sans', root: ROOT }]);
  assert.deepEqual((await store.storage()).unfinished, []);
  const zip = await store.exportZip({ projectId: ID }), tree = await unzipTree(zip.bytes);
  assert.equal(zip.fileName, `${ROOT}.zip`);
  assert.equal(JSON.parse(dec(tree.get(`${ROOT}/stemma.json`))).name, 'Stemma Sans');
  assert.equal(JSON.parse((await store.readFiles({ projectId: ID, paths: ['stemma.json.stemma-tmp'] }))[0][1]).name, 'Stemma Sans');
  // An import of that very folder finds it too, and so does the open.
  const imported = await createProjectStore(createMemoryFS(), { locks }).importFiles({ files: [...cut.files] });
  // Linked, its baseline names the files from the project's folder, as the first sync does.
  const root = createMemoryFS(), linked = createProjectStore(root, { locks }), brought = await linked.importFiles({ files: [...cut.files], linked: true });
  const baseline = Object.keys(JSON.parse(dec((await linked.readFiles({ projectId: brought.projectId, paths: ['cache/linked.json'], bytes: true }))[0][1])));
  assert.ok(baseline.includes('sources/StemmaTest-Light.ufo/glyphs/n.glif') && !baseline.some((p) => p.startsWith(`${ROOT}/`)));
  assert.deepEqual([imported.projectId, imported.font.familyName, imported.report.recovered], [ID, 'Stemma Sans', 'finished']);
  // What a linked folder kept joins the project's own originals/.
  const kept = 'originals/01KC6YT7AG0000000000000001.json', word = JSON.stringify({ version: 1, id: '01KC6YT7AG0000000000000001', t: '2026-12-23T00:00:00Z', from: null, files: [], places: [], morePlaces: 0, settled: [] });
  const rootFS = inStore(cut.files);
  await createProjectStore(rootFS, { locks }).joinLinked({ projectId: ID, linkedFS: createMemoryFS([['stemma.json', enc('{}')], [kept, enc(word)]]) });
  assert.deepEqual([...rootFS.files.keys()].filter((p) => p.endsWith(kept)), [`${AT}${ROOT}/${kept}`]);
  const { font, report } = await store.load({ projectId: ID });
  assert.deepEqual([font.familyName, font.project.dir, report.recovered], ['Stemma Sans', ROOT, 'finished']);
});

test('after a cut save, a copy, a font export and the sample comparison read the finished save', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); // a font holds the second it was made in, and two are compared
  const { files, next } = await project(), steps = await stepsOf(files, next);
  const cut = await cutAt(files, next, steps.indexOf(MANIFEST)), whole = createMemoryFS(files);
  await saveProject(whole, next);
  const [a, b] = [cut, whole].map((fs) => createProjectStore(inStore(fs.files), { locks }));
  const otf = async (/** @type {typeof a} */ s) => unzipTree((await s.exportFile({ projectId: ID, format: 'otf' })).bytes);
  const fonts = await otf(b);
  assert.deepEqual(await otf(a), fonts);
  assert.deepEqual(shown(await unzipTree((await a.exportFile({ projectId: ID, format: 'ufo' })).bytes)), shown(await unzipTree((await b.exportFile({ projectId: ID, format: 'ufo' })).bytes)));
  const bytes = /** @type {Uint8Array} */ ([...fonts].find(([p]) => p.endsWith('Light.otf'))?.[1]);
  const compared = await a.compareSample({ projectId: ID, text: 'no', bytes });
  assert.deepEqual(compared, await b.compareSample({ projectId: ID, text: 'no', bytes }));
  assert.equal(compared.differences, 0);
  const { projectId } = await a.copy({ projectId: ID, familyName: 'Copy' }), { font } = await a.load({ projectId });
  assert.deepEqual([font.glyphs.n.layers['m-light'].width, !!font.glyphs.w, !!font.glyphs.v], [777, true, false]);
});

test('a journal that names a file outside the project stops the export, and nothing is changed', async () => {
  const { files } = await project(), rootFS = inStore(files);
  rootFS.files.set(`${AT}${ROOT}/cache/journal.jsonl`, enc(`${JSON.stringify({ begin: 1, files: [], remove: ['../other/stemma.json'] })}\n{"ready":true}\n`));
  const before = shown(rootFS.files), store = createProjectStore(rootFS, { locks });
  for (const ask of [store.exportZip({ projectId: ID }), store.exportFile({ projectId: ID, format: 'ufo' }), store.copy({ projectId: ID, familyName: 'Copy' })]) await assert.rejects(ask, /outside the project\. The project was not read, and nothing was changed/);
  assert.deepEqual(shown(rootFS.files), before);
});

test('a journal whose lists are text and not lists is read as naming nothing', async () => {
  const { files } = await project(), odd = createMemoryFS(files), want = shown((await outgoingTree(odd)).tree);
  odd.files.set(`${ROOT}/cache/journal.jsonl`, enc('{"begin":1,"files":"a","remove":"b"}\n{"ready":true}\n'));
  assert.deepEqual(shown((await outgoingTree(odd)).tree), want);
});

test('a kept file that only a cut save\'s record still names goes out with it', async () => {
  const { files, next } = await project(), glif = '<glyph name="n" format="2"/>\n', digest = createHash('sha256').update(glif).digest('hex');
  const record = (/** @type {string} */ id) => JSON.stringify({ version: 1, id, t: '2026-12-23T00:00:00Z', from: null, files: [{ file: 'n.glif', sha256: digest, kept: true }], places: [], morePlaces: 0, settled: [] });
  const [old, fresh] = ['01KC6YT7AG0000000000000001', '01KC6YT7AG0000000000000002'], at = `${ROOT}/originals/`;
  const had = /** @type {[string, Uint8Array][]} */ ([...files, [`${at}${digest}.glif`, enc(glif)], [`${at}${old}.json`, enc(record(old))], [`${at}emptied.json`, enc(`${JSON.stringify({ version: 1, ids: [old] })}\n`)]]);
  const without = shown((await outgoingTree(createMemoryFS(had))).tree);
  assert.ok(!(`${at}${digest}.glif` in without), 'with no such save the file goes with its emptied record');
  const opts = { extraFiles: { [`originals/${fresh}.json`]: record(fresh) } }, steps = await stepsOf(had, next, opts);
  const cut = await cutAt(had, next, steps.indexOf(`rename ${at}${fresh}.json`), opts);
  assert.ok(!cut.files.has(`${at}${fresh}.json`));
  // Names as another program may write them: the same files.
  const loose = createMemoryFS(cut.files), journal = `${ROOT}/cache/journal.jsonl`;
  loose.files.set(journal, enc(dec(cut.files.get(journal)).replaceAll(`"${ROOT}/`, `"${ROOT}/./`)));
  assert.deepEqual(shown((await outgoingTree(loose)).tree), shown((await outgoingTree(cut)).tree));
  const store = createProjectStore(inStore(cut.files), { locks });
  for (const { bytes } of [await store.exportZip({ projectId: ID }), await store.exportFile({ projectId: ID })]) {
    const tree = shown(await unzipTree(bytes));
    assert.equal(tree[`${at}${digest}.glif`], glif);
    assert.ok(`${at}${fresh}.json` in tree && !(`${at}${old}.json` in tree));
  }
});

test('with no Web Locks, an export that a save lands in gives the new save whole, or says that it is being saved', async () => {
  const { files, next } = await project(), done = createMemoryFS(files);
  await saveProject(done, next);
  const want = shown((await outgoingTree(done)).tree), steps = await stepsOf(files, next), token = steps.indexOf(`rename ${ROOT}/${SAVE_TOKEN}`);
  assert.ok(token > 0);
  /** Export while something happens at one read of a file. @param {MemoryFS} start @param {number} nth @param {(fs: MemoryFS) => Promise<unknown>} then */
  const during = async (start, nth, then) => {
    const rootFS = inStore(start.files), read = rootFS.read;
    let n = 0;
    rootFS.read = async (p) => { if (++n === nth) { rootFS.read = read; const now = createMemoryFS([...rootFS.files].map(([q, d]) => [q.slice(AT.length), d])); await then(now); rootFS.files.clear(); for (const [q, d] of now.files) rootFS.files.set(AT + q, d); } return read(p); };
    return { tree: shown(await unzipTree((await createProjectStore(rootFS, { locks: null }).exportZip({ projectId: ID })).bytes)), reads: n };
  };
  // The token is in place before the export begins, and the rest of the save lands while it reads.
  const begun = await cutAt(files, next, token + 1);
  const inPlace = async (/** @type {MemoryFS} */ fs) => { for (const p of await fs.list()) if (p.endsWith('.stemma-tmp')) await fs.rename(p, p.slice(0, -'.stemma-tmp'.length)); };
  const bad = [];
  for (const [what, start, then] of /** @type {[string, MemoryFS, (fs: MemoryFS) => Promise<unknown>][]} */ ([['a whole save', createMemoryFS(files), (fs) => saveProject(fs, next)], ['the rest of one', begun, (fs) => loadProject(fs)], ['its files, and not yet the end of its journal', begun, inPlace]])) {
    const { tree: alone, reads } = await during(start, 0, async () => {});
    assert.ok(reads > 20);
    for (let nth = 1; nth <= reads; nth++) {
      const got = JSON.stringify((await during(start, nth, then)).tree);
      // At the last read the token has been looked at again, so a save that lands there comes after the export.
      if (got !== JSON.stringify(nth === reads ? alone : want)) bad.push(`${what} at read ${nth} of ${reads}`);
    }
  }
  assert.deepEqual(bad, []);
  // One that saves again and again.
  const rootFS = inStore(files), read = rootFS.read;
  let k = 0;
  rootFS.read = async (p) => { if (p.endsWith('contents.plist')) rootFS.files.set(`${AT}${ROOT}/${SAVE_TOKEN}`, enc(`other ${++k}`)); return read(p); };
  await assert.rejects(createProjectStore(rootFS, { locks: null }).exportZip({ projectId: ID }), /being saved in another tab, so its files were not read\. Try again/);
});

test('a sync to a linked folder waits for a cut save: nothing is written or removed on either side, and the next save brings it up to date', async () => {
  const { files, next } = await project(), steps = await stepsOf(files, next), linked = createMemoryFS();
  const start = createProjectStore(inStore(files), { locks });
  await start.syncLinked({ projectId: ID, linkedFS: linked });
  const synced = createMemoryFS(files);
  // As that sync left the project's own side.
  const state = shown(linked.files);
  synced.files.set(`${ROOT}/cache/linked.json`, enc(JSON.stringify(JSON.parse(dec((await start.readFiles({ projectId: ID, paths: ['cache/linked.json'], bytes: true }))[0][1])))));
  let stopped = 0;
  for (let at = 0; at < steps.length; at++) {
    const cut = await cutAt(synced.files, next, at), rootFS = inStore(cut.files), before = shown(rootFS.files);
    if (!cut.files.has(`${ROOT}/cache/journal.jsonl`)) continue;
    stopped++;
    const store = createProjectStore(rootFS, { locks }), disk = createMemoryFS(linked.files);
    await assert.rejects(store.syncLinked({ projectId: ID, linkedFS: disk }), (/** @type {any} */ e) => e.cutShort === true && /cut short, or is still running in another tab, so nothing was written to the folder\. Save again$/.test(e.message), steps[at]);
    assert.deepEqual([shown(disk.files), shown(rootFS.files)], [state, before], steps[at]);
    if (steps[at] !== MANIFEST) continue;
    await store.save({ font: next });
    await store.syncLinked({ projectId: ID, linkedFS: disk });
    assert.equal(JSON.parse(dec(disk.files.get('stemma.json'))).name, 'Stemma Sans');
    assert.ok(!disk.files.has(`${ROOT}/stemma.json`), 'no second copy of the project in it');
  }
  assert.ok(stopped > 20);
});

test('on the page, such a sync leaves the folder behind also where the save before it wrote nothing, and a first link is not kept', async () => {
  const root = createMemoryFS(), p = page(root), disk = createMemoryFS(), sync = p.store.syncLinked;
  let cut = false;
  // Another tab's save stops between this one's save and its sync.
  p.store.syncLinked = async (/** @type {any} */ { handle, ...ask }) => {
    const at = [...root.files.keys()].find((f) => f.endsWith('/stemma.json'))?.replace(/stemma\.json$/, 'cache/journal.jsonl') ?? '';
    if (cut) root.files.set(at, enc(`${JSON.stringify({ begin: 1, files: [], remove: [] })}\n{"ready":true}\n`));
    return sync.call(p.store, { ...ask, linkedFS: disk });
  };
  await p.files.save();
  cut = true;
  await assert.rejects(p.files.link({ name: 'Desk' }), /cut short/);
  assert.deepEqual([p.files.linked, p.files.dirty(), disk.files.size], [null, false, 0]);
  cut = false;
  await p.files.link({ name: 'Desk' });
  assert.deepEqual([p.files.linked?.name, p.files.dirty()], ['Desk', false]);
  const before = shown(disk.files);
  cut = true;
  const err = await p.files.save().then(() => null, (/** @type {any} */ e) => e);
  assert.deepEqual([err?.stage, err?.folder, p.files.dirty()], ['sync', 'Desk', true]);
  assert.deepEqual(shown(disk.files), before);
  cut = false;
  await p.files.save();
  assert.equal(p.files.dirty(), false);
  // Another folder in its place: refused, and the one linked before lacks that save too.
  cut = true;
  await assert.rejects(p.files.link({ name: 'Other' }), /or is still running in another tab.*Save again, then link the folder again$/);
  assert.deepEqual([p.files.linked?.name, p.files.dirty()], ['Desk', true]);
});

test('a picked project folder whose stemma.json is only a temp file at its top is brought in as before, and the project here stays', async () => {
  const { files, next } = await project(), rootFS = inStore(files), store = createProjectStore(rootFS, { locks }), before = shown(rootFS.files);
  const cut = await cutAt(files, next, (await stepsOf(files, next)).indexOf(MANIFEST));
  const own = [...cut.files].filter(([p]) => p.startsWith(`${ROOT}/`) && !p.includes('/kept/')).map(([p, d]) => /** @type {[string, Uint8Array]} */ ([p.slice(ROOT.length + 1), p.endsWith('journal.jsonl') ? enc(dec(d).replaceAll(`${ROOT}/`, '')) : d]));
  // Also where another such file, which no journal names, is deeper in it.
  for (const more of [[], [/** @type {[string, Uint8Array]} */ (['kept/Other.stemma/stemma.json.stemma-tmp', enc('{}')])]]) {
    const r = await store.importFiles({ files: [...own, ...more] });
    assert.notEqual(r.projectId, ID);
    assert.deepEqual(shown([...rootFS.files].filter(([p]) => p.startsWith(AT) || p.startsWith('trash/'))), before);
  }
  // With a whole project deeper in it, that one is the project for the import and for each open after it.
  const deep = createMemoryFS();
  await saveProject(deep, { ...createSampleFont(), familyName: 'Deeper' });
  const all = createProjectStore(createMemoryFS(), { locks });
  const { projectId } = await all.importFiles({ files: [...own, ...[...deep.files].map(([p, d]) => /** @type {[string, Uint8Array]} */ ([`kept/${p}`, d]))] });
  assert.deepEqual([(await all.list())[0].root, (await all.load({ projectId })).font.familyName], ['kept/Deeper.stemma', 'Deeper']);
});

test('a zip has room for 65,534 files, and one that would pass a limit is refused when it is made and when it is read', async () => {
  assert.deepEqual(ZIP_MOST, { files: 65534, bytes: 4294967294 });
  const many = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => /** @type {[string, Uint8Array]} */ ([`f/${i}`, new Uint8Array(0)]));
  assert.equal((await unzipTree(await zipTree(many(65534)))).size, 65534);
  await assert.rejects(zipTree(many(65535)), /room for 65,534 files, and this one would have 65,535\. No zip was made/);
  // As the writer before this one made them.
  for (const n of [65536, 70000]) await assert.rejects(zipTree(many(n), { most: { files: Infinity, bytes: Infinity } }).then(unzipTree), /does not end where the zip says/);
  // Stand-ins for 4 GB: one file, the places of many, and the list itself.
  const files = /** @type {[string, Uint8Array][]} */ ([['a', new Uint8Array(40)], ['b', new Uint8Array(40)]]), most = (/** @type {number} */ bytes) => ({ most: { files: 9, bytes } });
  assert.ok(await zipTree(files, most(142)));
  await assert.rejects(zipTree(files, most(141)), /room for 141 bytes, and this one would have 142/);
  await assert.rejects(zipTree(files, most(39)), /would have 40/);
  await assert.rejects(zipTree([['a'.repeat(60), new Uint8Array(0)], ['b'.repeat(60), new Uint8Array(0)]], most(200)), /would have 212/);
});
