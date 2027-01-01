// An open asks before it takes the place of a project here that may have work the file does not have (src/store/openHere.js, #1349).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ulid, ulidTime } from '../src/core/ids.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createMemoryFS } from '../src/store/fs.js';
import { createProjectStore } from '../src/store/store.js';
import { notOpenedText, placeQuestion, projectLabels } from '../src/store/openingReport.js';
import { unzipTree, zipTree } from '../src/store/zip.js';
import { setup } from './support/files.js';
import { tabLocks } from './support/stopping.js';

/** @typedef {Map<string, Uint8Array>} Tree */
const ROOT = 'StemmaTest.stemma', N = '/StemmaTest-Light.ufo/glyphs/n.glif';
const enc = (/** @type {string} */ t) => new TextEncoder().encode(t), dec = (/** @type {any} */ d) => new TextDecoder().decode(d);
const wider = (/** @type {any} */ font, /** @type {number} */ by) => { const f = { ...font, glyphs: { ...font.glyphs, n: structuredClone(font.glyphs.n) } }; f.glyphs.n.layers['m-light'].width += by; return f; };
const copyOf = (/** @type {any} */ fs) => [...fs.files].map(([p, d]) => [p, Buffer.from(d).toString('latin1')]).sort();
/** @param {Tree} tree @param {string} end @param {(text: string) => string} by */
const changed = (tree, end, by) => new Map([...tree].map(([p, d]) => [p, p.endsWith(end) ? enc(by(dec(d))) : d]));
const without = (/** @type {Tree} */ tree, /** @type {RegExp} */ what) => new Map([...tree].filter(([p]) => !what.test(p)));
/** A change to a project's files with the mark that every save leaves (project.js, SAVE_TOKEN). */
let saves = 0;
const saved = (/** @type {any} */ root, /** @type {string} */ id, /** @type {(at: string) => void} */ act) => { const at = `projects/${id}/${ROOT}/`; act(at); root.files.set(`${at}cache/saved.json`, enc(`{"saved":"${++saves}"}\n`)); };
/** The folder of stemma.json as a picked folder gives it. @param {Tree} tree */
const own = (tree) => [...tree].filter(([p]) => p.startsWith(`${ROOT}/`)).map(([p, d]) => /** @type {[string, Uint8Array]} */ ([p.slice(ROOT.length + 1), d]));

/** A project as a file has it, before it was ever here: its id and its files. */
async function file() {
  const store = createProjectStore(createMemoryFS(), { locks: null }), { projectId } = await store.save({ font: createSampleFont() });
  return { id: projectId, tree: await unzipTree((await store.exportZip({ projectId })).bytes) };
}
/** A store with nothing in it, and what the tests ask of it. @param {any} [root] */
function browser(root = createMemoryFS()) {
  const store = createProjectStore(root, { locks: tabLocks() });
  return {
    root, store,
    zip: async (/** @type {Tree} */ tree, /** @type {string} */ replace) => store.importZip({ bytes: await zipTree(tree), name: 'F.zip', ...(replace ? { replace } : {}) }),
    linked: (/** @type {Tree} */ tree) => store.importFiles({ files: own(tree), linked: true, name: ROOT }),
    folder: (/** @type {Tree} */ tree) => store.importFiles({ files: [...tree], name: 'fonts' }),
    save: async (/** @type {string} */ id, by = 40) => store.save({ font: wider((await store.load({ projectId: id })).font, by) }),
    exported: async (/** @type {string} */ id) => unzipTree((await store.exportZip({ projectId: id })).bytes),
  };
}

test('a zip, a linked folder and one that is not linked ask over work saved here, and write nothing', async () => {
  const { id, tree } = await file(), newer = changed(tree, N, (t) => t.replace('<glyph', '<!-- theirs --><glyph'));
  for (const as of /** @type {const} */ (['zip', 'linked', 'folder'])) {
    const b = browser();
    await b[as](tree, '');
    await b.save(id);
    const was = copyOf(b.root), r = await b[as](newer, '');
    assert.deepEqual([Object.keys(r), r.here.id, r.here.name], [['here'], id, 'Stemma Test'], as);
    assert.equal(r.here.differs.glyphs, 1, as);
    assert.deepEqual(copyOf(b.root), was, as);
  }
});

test('nothing is asked where nothing can be lost', async () => {
  const { id, tree } = await file(), theirs = changed(tree, N, (t) => t.replace(/advance width="\d+"/, 'advance width="701"'));
  const mac = new Map([...tree, [`${ROOT}/.DS_Store`, enc('x')], [`__MACOSX/${ROOT}/._stemma.json`, enc('x')]]);
  const deeper = new Map([...tree].map(([p, d]) => [`fonts/${p}`, d])), opens = async (/** @type {any} */ r) => assert.equal((await r).here, undefined);
  for (const as of /** @type {const} */ (['zip', 'linked', 'folder'])) {
    const b = browser();
    await opens(b[as](tree, ''));
    await opens(b[as](tree, '')); // the same again
    await opens(b[as](theirs, '')); // another version over a copy that was never saved here
    await opens(b[as](tree, '')); // and an older one
    if (as !== 'linked') for (const t of [mac, deeper]) await opens(b[as](t, ''));
  }
  // What is here was saved and exported since, and comes back as it is.
  const b = browser();
  await b.zip(tree, '');
  await b.save(id);
  const out = await b.exported(id), kept = new Map([...out, [`${ROOT}/originals/${'a'.repeat(64)}.glif`, enc('x')]]);
  await opens(b.zip(out, ''));
  await opens(b.zip(kept, ''));
  // An unfinished import left files and no stemma.json.
  const cut = createMemoryFS([[`projects/${id}/${ROOT}/sources/x.txt`, enc('x')]]);
  await opens(browser(cut).zip(tree, ''));
});

test('the same zip asks nothing after a yes, and the copy that was here is in the trash', async () => {
  const { id, tree } = await file(), b = browser();
  await b.zip(tree, '');
  await b.save(id);
  const { here } = await b.zip(tree, '');
  assert.equal((await b.zip(tree, here.seen)).projectId, id);
  assert.ok([...b.root.files.keys()].some((p) => p.startsWith(`trash/${id}-`) && p.endsWith(N)));
  assert.equal((await b.zip(tree, '')).here, undefined);
});

test('a project that the file of all projects brought asks after a save here, and not before', async () => {
  const from = browser(), { id, tree } = await file(), newer = changed(tree, N, (t) => t.replace('<glyph', '<!-- theirs --><glyph'));
  await from.zip(tree, '');
  const all = (await from.store.exportProjects()).bytes, b = browser();
  await b.store.importProjects({ bytes: all });
  assert.equal((await b.zip(newer, '')).here, undefined);
  const c = browser();
  await c.store.importProjects({ bytes: all });
  await c.save(id);
  assert.ok((await c.zip(newer, '')).here);
});

test('a glyph deleted, a glyph file renamed, a file added, and a project from before the record each ask', async () => {
  const { id, tree } = await file(), at = `projects/${id}/${ROOT}/`;
  /** @type {[string, (root: any) => void][]} */
  const cases = [
    ['deleted', (root) => { for (const p of [...root.files.keys()]) if (p.endsWith(N)) root.files.delete(p); }],
    ['renamed', (root) => { for (const p of [...root.files.keys()]) if (p.endsWith(N)) { root.files.set(p.replace('n.glif', 'm.glif'), root.files.get(p)); root.files.delete(p); } }],
    ['added', (root) => root.files.set(`${at}proof/mine.json`, enc('{}'))],
    ['no record', (root) => { for (const p of [...root.files.keys()]) if (/cache\/(opened-from|linked)\.json$/.test(p)) root.files.delete(p); }],
    ['a damaged record', (root) => { for (const p of [...root.files.keys()]) if (/cache\/(opened-from|linked)\.json$/.test(p)) root.files.set(p, enc('{')); }],
  ];
  const newer = changed(tree, '/o.glif', (t) => t.replace('<glyph', '<!-- theirs --><glyph'));
  for (const as of /** @type {const} */ (['zip', 'linked'])) for (const [what, act] of cases) {
    const b = browser();
    await b[as](tree, '');
    saved(b.root, id, () => act(b.root));
    assert.ok((await b[as](newer, '')).here, `${what}, ${as}`);
    // As many files under other names are not the same files as those it came from.
    if (what === 'renamed') assert.ok((await b[as](tree, '')).here, `${what}, ${as}, the same file`);
  }
});

test('a linked folder asks after a conflict that a sync left here, on a file its record names and on one it does not', async () => {
  const { id, tree } = await file();
  for (const named of [true, false]) {
    const b = browser(), disk = createMemoryFS(own(tree));
    await b.linked(tree);
    const path = named ? own(tree).find(([p]) => p.endsWith(N))?.[0] ?? '' : 'proof/mine.json';
    if (named) await b.save(id); else saved(b.root, id, (at) => b.root.files.set(`${at}${path}`, enc('{"here":1}')));
    disk.files.set(path, enc('changed there'));
    assert.deepEqual((await b.store.syncLinked({ projectId: id, linkedFS: disk })).conflicts, [path]);
    disk.files.set(path, own(tree).find(([p]) => p === path)?.[1] ?? enc('{}')); // one that opens
    const r = await b.store.importFiles({ files: [...disk.files], linked: true, name: ROOT });
    assert.ok(r.here, path);
  }
});

test('a linked folder that a save reached opens with no question after somebody changed it there', async () => {
  const { id, tree } = await file(), b = browser(), disk = createMemoryFS(own(tree));
  await b.linked(tree);
  await b.save(id);
  assert.deepEqual((await b.store.syncLinked({ projectId: id, linkedFS: disk })).conflicts, []);
  const at = [...disk.files.keys()].find((p) => p.endsWith('/o.glif')) ?? '';
  disk.files.set(at, enc(dec(disk.files.get(at)).replace('<glyph', '<!-- theirs --><glyph')));
  disk.files.set('.DS_Store', enc('x'));
  disk.files.set(`${at}.stemma-tmp`, enc('x'));
  assert.equal((await b.store.importFiles({ files: [...disk.files], linked: true, name: ROOT })).here, undefined);
});

test('where nothing was saved since the open, or since a sync that reached the folder, no file of the project is compared', async () => {
  const { id, tree } = await file(), theirs = changed(tree, N, (t) => t.replace('<glyph', '<!-- theirs --><glyph')), at = `projects/${id}/${ROOT}/`;
  const reads = async (/** @type {any} */ b, /** @type {Tree} */ t) => {
    const seen = /** @type {string[]} */ ([]), { read } = b.root;
    b.root.read = async (/** @type {string} */ p) => { seen.push(p); return read.call(b.root, p); };
    const { here } = await b.linked(t);
    b.root.read = read;
    return { here: !!here, glyphs: seen.filter((p) => p.startsWith(at) && p.endsWith('.glif')).length };
  };
  const b = browser(), disk = createMemoryFS(own(tree));
  await b.linked(tree);
  assert.deepEqual(await reads(b, theirs), { here: false, glyphs: 0 });
  await b.linked(tree);
  await b.save(id);
  const after = await reads(b, tree);
  assert.ok(after.here && after.glyphs > 3, 'a save that did not reach the folder');
  await b.store.syncLinked({ projectId: id, linkedFS: disk });
  assert.deepEqual(await reads(b, theirs), { here: false, glyphs: 0 }, 'one that did');
  // A sync with a conflict does not say that the folder has all of it.
  const c = browser();
  await c.linked(tree);
  await c.save(id);
  const path = own(tree).find(([p]) => p.endsWith(N))?.[0] ?? '';
  disk.files.clear(); for (const [p, d] of own(theirs)) disk.files.set(p, d);
  assert.deepEqual((await c.store.syncLinked({ projectId: id, linkedFS: disk })).conflicts, [path]);
  assert.ok((await reads(c, theirs)).here);
  // And a save cut short is not one that never was.
  const d = browser();
  await d.linked(tree);
  d.root.files.set(`${at}cache/journal.jsonl`, enc('{"begin":1,"files":[],"remove":[]}\n'));
  assert.ok((await reads(d, theirs)).glyphs > 3);
});

test('a save that left every file as it was is found by the comparison, also with files beside them that do not count', async () => {
  const { id, tree } = await file(), theirs = changed(tree, N, (t) => t.replace('<glyph', '<!-- theirs --><glyph')), nothing = () => {};
  const kept = `${ROOT}/originals/${'a'.repeat(64)}.glif`, litter = `${ROOT}/sources/.DS_Store`;
  for (const as of /** @type {const} */ (['zip', 'linked', 'folder'])) {
    const b = browser(), brought = new Map([...tree, [kept, enc('x')], [litter, enc('x')]]);
    await b[as](brought, '');
    saved(b.root, id, nothing);
    assert.equal((await b[as](theirs, '')).here, undefined, as);
  }
  // Files that come and go here without a word, the sheet of an emptying of originals/ among them, and a record that names one.
  for (const act of [
    (/** @type {string} */ at, /** @type {any} */ f) => f.set(`${at}sources/.DS_Store`, enc('x')),
    (/** @type {string} */ at, /** @type {any} */ f) => f.set(`${at}originals/emptied.json`, enc('{}')),
    ...['sources/.DS_Store', 'sources/x.glif.stemma-tmp'].map((name) => (/** @type {string} */ at, /** @type {any} */ f) => { const r = `${at}cache/opened-from.json`, was = JSON.parse(dec(f.get(r))); f.set(r, enc(JSON.stringify({ ...was, files: { ...was.files, [name]: 'x' } }))); }),
  ]) {
    const b = browser();
    await b.zip(tree, '');
    saved(b.root, id, (at) => act(at, b.root.files));
    assert.equal((await b.zip(theirs, '')).here, undefined, String(act));
  }
  // The folder has a file under another name: its entry says so before the hash.
  const b = browser();
  await b.linked(tree);
  const record = `projects/${id}/${ROOT}/cache/linked.json`, was = JSON.parse(dec(b.root.files.get(record))), path = Object.keys(was).find((p) => p.endsWith(N)) ?? '';
  saved(b.root, id, () => b.root.files.set(record, enc(JSON.stringify({ ...was, [path]: `elsewhere:${was[path]}` }))));
  assert.equal((await b.linked(theirs)).here, undefined);
});

/** A project whose sources lie beside its folder. @param {Tree} tree */
function sourcesBeside(tree) {
  const manifest = JSON.parse(dec(tree.get(`${ROOT}/stemma.json`)));
  const at = `${ROOT}/${manifest.sources.designspace}`, folder = at.slice(0, at.lastIndexOf('/') + 1), space = at.slice(folder.length);
  return new Map([...tree].map(([p, d]) => [p.startsWith(folder) ? `sources/${p.slice(folder.length)}` : p, p.endsWith('/stemma.json') ? enc(JSON.stringify({ ...manifest, sources: { ...manifest.sources, designspace: `../sources/${space}` } })) : d]));
}

test('sources beside the project\'s folder count', async () => {
  const { id, tree } = await file(), beside = sourcesBeside(tree);
  for (const as of /** @type {const} */ (['zip', 'folder'])) {
    const b = browser();
    await b[as](beside, '');
    const [n] = [...b.root.files.keys()].filter((p) => p.endsWith(N));
    assert.ok(n.includes('/sources/') && !n.includes(ROOT), n);
    saved(b.root, id, () => b.root.files.set(n, enc(dec(b.root.files.get(n)).replace('<glyph', '<!-- mine --><glyph'))));
    const { here } = await b[as](beside, '');
    assert.deepEqual(here?.differs, { glyphs: 1, files: 0 }, as);
  }
});

test('a sync that leaves out sources beside the folder does not say that the folder has all of it', async () => {
  const { id, tree } = await file(), b = browser(), beside = sourcesBeside(tree);
  await b.zip(beside, '');
  await b.save(id);
  assert.ok((await b.store.syncLinked({ projectId: id, linkedFS: createMemoryFS() })).skipped.some((/** @type {string} */ p) => p.endsWith(N)));
  assert.deepEqual((await b.zip(beside, '')).here?.differs.glyphs, 1);
});

test('a save that lands while a sync reads the files is asked about, also with no locks', async () => {
  const { id, tree } = await file(), root = createMemoryFS(), store = createProjectStore(root, { locks: null }), disk = createMemoryFS(own(tree));
  await store.importFiles({ files: own(tree), linked: true, name: ROOT });
  const { font } = await store.load({ projectId: id }), { read } = disk;
  let done = false;
  disk.read = async (/** @type {string} */ p) => { if (!done) { done = true; await createProjectStore(root, { locks: null }).save({ font: wider(font, 1000) }); } return read.call(disk, p); };
  assert.deepEqual((await store.syncLinked({ projectId: id, linkedFS: disk })).conflicts, []);
  assert.ok(done && !dec(disk.files.get(own(tree).find(([p]) => p.endsWith(N))?.[0] ?? '')).includes('1600'));
  assert.ok((await store.importFiles({ files: [...disk.files], linked: true, name: ROOT })).here);
});

test('a save whose mark lands right after the sync looked for a journal is asked about', async () => {
  const { id, tree } = await file(), root = createMemoryFS(), store = createProjectStore(root, { locks: null }), disk = createMemoryFS(own(tree));
  await store.importFiles({ files: own(tree), linked: true, name: ROOT });
  // That save, as it ran: its files, and the mark it puts in place first.
  const later = createMemoryFS([...root.files]);
  await createProjectStore(later, { locks: null }).save({ font: wider((await store.load({ projectId: id })).font, 1000) });
  const MARK = `projects/${id}/${ROOT}/cache/saved.json`, diskRead = disk.read;
  /** @type {string[]} */
  const steps = [];
  for (const how of /** @type {const} */ (['read', 'exists'])) {
    const was = root[how];
    if (was) root[how] = async (/** @type {string} */ p) => { const got = await was.call(root, p); if (p.endsWith('cache/journal.jsonl') && !steps.length) { steps.push('mark'); root.files.set(MARK, later.files.get(MARK)); } return got; };
  }
  disk.read = async (/** @type {string} */ p) => { if (steps.length === 1) { steps.push('files'); for (const [q, d] of later.files) root.files.set(q, d); } return diskRead.call(disk, p); };
  await store.syncLinked({ projectId: id, linkedFS: disk });
  assert.deepEqual(steps, ['mark', 'files']);
  assert.ok(!dec(disk.files.get(own(tree).find(([p]) => p.endsWith(N))?.[0] ?? '')).includes('1600'));
  assert.ok((await store.importFiles({ files: [...disk.files], linked: true, name: ROOT })).here);
});

test('a record that a file brings with it is not believed', async () => {
  const { id, tree } = await file(), b = browser();
  await b.zip(tree, '');
  await b.save(id);
  // The copy here, made to look like one that a folder gave as it is: its own record says so, and a file cannot.
  const planted = new Map([...tree, [`${ROOT}/cache/opened-from.json`, enc('{"files":{}}')], [`${ROOT}/cache/linked.json`, enc('{}')]]);
  const { here } = await b.zip(planted, '');
  await b.zip(planted, here.seen);
  const c = await b.root.read(`projects/${id}/${ROOT}/cache/opened-from.json`);
  assert.ok(Object.keys(JSON.parse(dec(c)).files).length > 5);
  assert.equal(await b.root.read(`projects/${id}/${ROOT}/cache/linked.json`), null, 'the planted one is not here');
  assert.equal((await b.zip(changed(tree, N, (t) => t.replace('<glyph', '<!-- theirs --><glyph')), '')).here, undefined);
  // Nor one that the journal of a save cut short puts in place.
  const marks = ['cache/linked.json', 'cache/saved.json'], cut = new Map([...tree, ...marks.map((p) => /** @type {[string, Uint8Array]} */ ([`${ROOT}/${p}.stemma-tmp`, enc('{}')])), [`${ROOT}/cache/journal.jsonl`, enc(`${JSON.stringify({ begin: 1, files: marks.map((p) => `${ROOT}/${p}`), remove: [] })}\n{"ready":true}\n`)]]);
  const d = browser();
  assert.equal((await d.zip(cut, '')).projectId, id);
  assert.deepEqual([...d.root.files.keys()].filter((p) => marks.some((m) => p.includes(m))), []);
  // Nor beside plain sources, which are copied as they are.
  const plain = new Map([...tree].filter(([p]) => p.startsWith(`${ROOT}/sources/`)).map(([p, t]) => [p.slice(ROOT.length + 1), t])), e = browser();
  await e.zip(new Map([...plain, ...marks.map((p) => /** @type {[string, Uint8Array]} */ ([`sources/${p}`, enc('{"theirs":1}')]))]), '');
  assert.ok([...e.root.files.keys()].some((p) => p.endsWith(N)));
  assert.deepEqual([...e.root.files].filter(([, t]) => dec(t).includes('theirs')), []);
});

test('a save between the question and the yes asks again, and is kept', async () => {
  const { id, tree } = await file(), b = browser();
  await b.zip(tree, '');
  await b.save(id);
  const first = (await b.zip(tree, '')).here;
  await b.save(id, 100);
  const was = copyOf(b.root), again = (await b.zip(tree, first.seen)).here;
  assert.ok(again && again.seen !== first.seen);
  assert.deepEqual(copyOf(b.root), was);
  assert.equal((await b.zip(tree, again.seen)).projectId, id);
});

test('a copy whose save was cut short is compared as that save finished, and one that cannot be read says so', async () => {
  const { id, tree } = await file(), at = `projects/${id}/${ROOT}/`;
  const b = browser();
  await b.zip(tree, '');
  const n = [...b.root.files.keys()].find((p) => p.endsWith(N)) ?? '', path = n.slice(at.length);
  b.root.files.set(`${n}.stemma-tmp`, enc(dec(b.root.files.get(n)).replace('<glyph', '<!-- mine --><glyph')));
  b.root.files.set(`${at}cache/journal.jsonl`, enc(`${JSON.stringify({ begin: 1, files: [`${ROOT}/${path}`], remove: [] })}\n{"ready":true}\n`));
  assert.deepEqual((await b.zip(tree, '')).here?.differs, { glyphs: 1, files: 0 });

  b.root.files.set(`${at}cache/journal.jsonl`, enc('{"begin":1,"files":["../../x"],"remove":[]}\n{"ready":true}\n'));
  const was = copyOf(b.root), { here } = await b.zip(tree, '');
  assert.deepEqual([here.differs, here.times.here], [null, null]);
  assert.match(placeQuestion(here, 'F.zip').join(' '), /The one here could not be read, so the two were not compared\./);
  assert.deepEqual(copyOf(b.root), was);
  assert.equal((await b.zip(tree, here.seen)).projectId, id);
});

test('an open that must ask leaves the open project, its unsaved changes and its undo, and the next save writes what it would have', async () => {
  const { tree } = await file(), bytes = await zipTree(tree);
  const after = async (/** @type {boolean} */ asked) => {
    const s = setup({ remember: true });
    await s.files.openZip({ bytes, name: 'F.zip', discard: true });
    await s.run('edit setWidth width=640 --glyph n');
    await s.run('save');
    await s.run('edit setWidth width=650 --glyph n');
    const { font, state } = s.session, undo = [...state.undoStack];
    if (asked) {
      for (const open of [() => s.files.openZip({ bytes, name: 'F.zip', discard: true }), () => s.files.openFiles({ files: own(tree), handle: { name: ROOT }, discard: true })]) {
        const err = await open().then(() => null, (/** @type {any} */ e) => e);
        assert.match(err.message, /was not opened: this browser has Stemma Test already, and it may have work .* It is as it was\. To open .* in its place, export the one here if you want to keep it, delete it, then open/);
        assert.ok(err.here.seen);
        assert.ok(err.here.times.here > 0, 'when the one here was last edited');
        assert.equal(err.here.times.file, null, 'the file has no history');
      }
    }
    assert.ok(s.session.font === font && s.files.dirty() && s.files.linked === null);
    assert.deepEqual([...s.session.state.undoStack], undo);
    const r = await s.run('save');
    return { changed: r.filesChanged, glif: [...s.rootFS.files].filter(([p]) => p.startsWith('projects/') && p.endsWith(N)).map(([, d]) => dec(d)) };
  };
  const [plain, asked] = [await after(false), await after(true)];
  assert.deepEqual(asked, plain);
  assert.match(plain.glif[0], /width="650"/);
});

test('the words of the question leave out what is not known, and a linked folder has no Keep both', () => {
  const when = (/** @type {number} */ at) => `day ${at}`, here = { id: 'x', linked: false, name: 'Exp', seen: 's', times: { here: 2, file: 1 }, differs: { glyphs: 3, files: 2 } };
  assert.deepEqual(placeQuestion(here, 'Exp.stemma.zip', when), [
    'The Exp in this browser is not the same as the one in Exp.stemma.zip. 3 glyphs and 2 other files differ. It may have work that Exp.stemma.zip does not have.',
    'Last edit here: day 2. In Exp.stemma.zip: day 1.',
    'Keep both opens the one in Exp.stemma.zip as another project, and the one here stays as it is. Replace puts it in place of the one here, which Stemma cannot bring back afterwards.',
  ]);
  assert.deepEqual(placeQuestion({ ...here, linked: true }, 'Exp.stemma', when).slice(2), [
    'Replace puts the one in Exp.stemma in place of the one here. Stemma cannot bring that one back afterwards. To keep it, cancel and export it first.',
    'A linked folder has no Keep both: the next save would turn the project in your folder into another one.',
  ]);
  const bare = { ...here, name: null, times: { here: null, file: null }, differs: { glyphs: 1, files: 0 } };
  assert.equal(placeQuestion(bare, 'F', when).length, 2);
  assert.match(placeQuestion(bare, 'F', when)[0], /^The project in this browser .* 1 glyph differs\./);
  assert.match(notOpenedText({ ...bare, differs: { glyphs: 0, files: 1 } }, 'F'), /this browser has the same project already.* 1 file differs\./);
});

test('kept both, the file is a project of its own that saves apart, and the one here and the trash are as they were', async () => {
  const { id, tree } = await file();
  for (const as of /** @type {const} */ (['importZip', 'importFiles'])) {
    const b = browser(), open = async (/** @type {Tree} */ t, more = {}) => b.store[as](as === 'importZip' ? { bytes: await zipTree(t), name: 'F.zip', ...more } : { files: [...t], name: 'fonts', ...more });
    await open(tree);
    await b.save(id);
    const { here } = await open(tree);
    assert.equal(here.linked, false);
    await b.store.importZip({ bytes: await zipTree(changed(tree, N, (x) => x.replace('<glyph', '<!-- x --><glyph'))), replace: here.seen }); // so that the trash has a copy too
    await b.save(id);
    const was = copyOf(b.root), r = await open(tree, { beside: true });
    assert.notEqual(r.projectId, id, as);
    assert.equal(r.font.project.manifest.id, r.projectId);
    const mine = (/** @type {[string, string][]} */ files) => files.filter(([p]) => !p.startsWith(`projects/${r.projectId}/`));
    assert.deepEqual(mine(copyOf(b.root)), was, as);
    // On disk too, with every other file as the zip has it.
    const out = await b.exported(r.projectId), manifest = JSON.parse(dec(out.get(`${ROOT}/stemma.json`))), before = JSON.parse(dec(tree.get(`${ROOT}/stemma.json`)));
    assert.deepEqual(manifest, { ...before, id: r.projectId });
    const rest = (/** @type {Tree} */ t) => [...t].filter(([p]) => p !== `${ROOT}/stemma.json`).map(([p, d]) => [p, dec(d)]).sort();
    assert.deepEqual(rest(out), rest(tree), as);
    // Its own file asks nothing, nor a newer one over a save that changed nothing, and its save stays in it.
    saved(b.root, r.projectId, () => {});
    assert.equal((await b.zip(changed(out, N, (x) => x.replace('<glyph', '<!-- newer --><glyph')), '')).projectId, r.projectId);
    assert.ok((await b.zip(out, '')).projectId);
    await b.save(r.projectId);
    assert.deepEqual(mine(copyOf(b.root)).filter(([p]) => !p.startsWith('trash/')), was.filter(([p]) => !p.startsWith('trash/')), as);
    // The file still has the first one's id, so it asks again.
    assert.equal((await open(tree)).here?.id, id, as);
  }
});

test('kept both where the one here is gone meanwhile, the file opens under its own id, and nothing is said of another', async () => {
  const { id, tree } = await file(), r = await setup({ remember: true }).files.openZip({ bytes: await zipTree(tree), name: 'F.zip', beside: true, discard: true });
  assert.equal(r.projectId, id);
  assert.ok(!r.notes.some((/** @type {string} */ n) => /that was here/.test(n)), r.notes.join());
});

test('kept both, a project that another tab makes before the lock is given is asked about, and is as it was', async () => {
  const { id, tree } = await file(), root = createMemoryFS(), other = createProjectStore(root, { locks: null }), locks = tabLocks();
  let made = false, was = /** @type {string[][]} */ ([]);
  const request = async (/** @type {any[]} */ ...a) => {
    if (!made && String(a[0]).includes(id)) { made = true; await other.importZip({ bytes: await zipTree(tree) }); await other.save({ font: wider((await other.load({ projectId: id })).font, 40) }); was = copyOf(root); }
    return (/** @type {any} */ (locks)).request(...a);
  };
  const store = createProjectStore(root, { locks: /** @type {any} */ ({ ...locks, request }) });
  const r = await store.importZip({ bytes: await zipTree(tree), beside: true });
  assert.ok(made);
  assert.equal(r.here?.id, id);
  assert.deepEqual(copyOf(root), was);
});

test('a linked folder is never opened beside the project here, whoever asks', async () => {
  const { id, tree } = await file(), b = browser();
  await b.linked(tree);
  await b.save(id);
  const was = copyOf(b.root);
  assert.equal((await b.linked(tree)).here.linked, true);
  await assert.rejects(b.store.importFiles({ files: own(tree), linked: true, name: ROOT, beside: true }), /opens in place of the project here, not beside it\. Nothing was opened/);
  assert.deepEqual(copyOf(b.root), was);
});

test('kept both in the app, the message says so, the first is found by its id, and the list tells the two apart', async () => {
  const { id, tree } = await file(), bytes = await zipTree(tree), s = setup({ remember: true });
  await s.files.openZip({ bytes, name: 'F.zip', discard: true });
  await s.run('edit setWidth width=640 --glyph n');
  await s.run('save');
  const r = await s.files.openZip({ bytes, name: 'F.zip', discard: true, beside: true });
  assert.ok(r.projectId !== id && r.notes.includes('the project that was here is as it was, and Open… lists both'), r.notes.join());
  assert.equal(s.session.font.glyphs.n.layers['m-light'].width, 560);
  await s.run('edit setWidth width=700 --glyph n');
  await s.run('save');
  await assert.rejects(s.files.open({ project: 'Stemma Test' }), (/** @type {Error} */ e) => /2 projects are called/.test(e.message) && e.message.includes(id) && e.message.includes(r.projectId));
  await s.files.open({ project: id });
  assert.equal(s.session.font.glyphs.n.layers['m-light'].width, 640);
  await s.files.open({ project: r.projectId });
  assert.equal(s.session.font.glyphs.n.layers['m-light'].width, 700);
  assert.equal(new Set(projectLabels(await s.files.list(), String).values()).size, 2);
});

test('only projects with the same name say when they were made, and one whose id does not tell gives its id', () => {
  const [a, b] = [ulid(1000), ulid(2000)], when = (/** @type {number} */ at) => `at ${at}`;
  assert.deepEqual([...projectLabels([{ id: a, name: 'Exp' }, { id: b, name: 'Exp' }, { id: 'old-one', name: 'Exp' }, { id: ulid(3), name: 'Other' }], when).values()], ['Exp (made at 1000)', 'Exp (made at 2000)', 'Exp (old-one)', 'Other']);
  assert.deepEqual([...projectLabels([{ id: a, name: 'Exp' }, { id: b, name: 'Exp' }], () => 'the same second').values()], [`Exp (${a})`, `Exp (${b})`]);
  assert.deepEqual([ulidTime(a), ulidTime(`8${'Z'.repeat(25)}`), ulidTime('old-one')], [1000, null, null]);
});

test('only the binary\'s rereads of its own folder replace with no question', () => {
  const root = fileURLToPath(new URL('../', import.meta.url)), said = [];
  for (const dir of ['src', 'bin']) for (const f of readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })) {
    if (!/\.m?js$/.test(f) || f.includes('vendor')) continue;
    for (const line of readFileSync(join(root, dir, f), 'utf8').split('\n')) if (/replace:\s*['"`]any/.test(line)) said.push([`${dir}/${f}`, line.includes('keepHandles: true')]);
  }
  assert.deepEqual(said, [['bin/host.mjs', true]]);
});
