// All projects in one file, out and in (src/store/projectsFile.js, src/store/storeProjects.js):
// docs/design/stemma-project-folder.md, "All projects in one file", pull request 2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { sha256Hex } from '../src/formats/filePaths.js';
import { createMemoryFS } from '../src/store/fs.js';
import { loadProject, outgoingTree, saveProject } from '../src/store/project.js';
import { INDEX, readProjects, writeProjects } from '../src/store/projectsFile.js';
import { createStoreClient } from '../src/store/client.js';
import { createProjectStore } from '../src/store/store.js';
import { unzipTree, zipTree } from '../src/store/zip.js';
import { fakeWorker, page } from './fixtures/storePage.js';
import { stopping, tabLocks } from './support/stopping.js';
import { replacing } from './support/replacing.js';

/** @typedef {ReturnType<typeof createMemoryFS>} MemoryFS */
/** @typedef {Iterable<[string, Uint8Array]>} Files */

const A = '01KC6YT7AGQ7FDMNS9NPY36HPT', B = '01KC6YT7AGQ7FDMNS9NPY36HPV', ROOT = 'StemmaTest.stemma', AT = `projects/${A}/`;
const enc = (/** @type {string} */ t) => new TextEncoder().encode(t), dec = (/** @type {Uint8Array | null | undefined} */ d) => new TextDecoder().decode(d ?? undefined);
/** Files as text, to compare. @param {Files} files */
const shown = (files) => Object.fromEntries([...files].map(([p, d]) => [p, dec(d)]).sort(([a], [b]) => (a < b ? -1 : 1)));
/** The record of what a project was opened from (src/store/openHere.js), which every way in writes beside the files. @param {string} p */
const isRecord = (p) => p.endsWith('/cache/opened-from.json');
/** The files of one project in a store, as text, without that record. @param {MemoryFS} root @param {string} id */
const of = (root, id) => shown([...root.files].filter(([p]) => p.startsWith(`projects/${id}/`) && !isRecord(p)).map(([p, d]) => [p.slice(`projects/${id}/`.length), d]));
/** What a project of a store hands over, as text. @param {MemoryFS} root @param {string} id */
const handed = async (root, id) => shown((await outgoingTree(createMemoryFS([...root.files].filter(([p]) => p.startsWith(`projects/${id}/`)).map(([p, d]) => [p.slice(`projects/${id}/`.length), d])))).tree);
const names = (/** @type {{ name: string }[]} */ list) => list.map((p) => p.name);

/** A saved project's files. @param {string} [id] @param {string} [name] */
async function saved(id = A, name = undefined) {
  const fs = createMemoryFS(), font = createSampleFont();
  await saveProject(fs, { ...font, familyName: name ?? font.familyName, project: /** @type {any} */ ({ dir: null, manifest: { id } }) });
  return fs.files;
}
/** Those files with a second project in a deeper folder. @param {Map<string, Uint8Array>} files */
async function withDeeper(files) {
  const out = new Map(files);
  for (const [p, d] of await saved(B, 'Deeper')) if (!p.includes('/cache/')) out.set(p.replace(/^Deeper\.stemma/, `${ROOT}/kept/Deeper.stemma`), d);
  return out;
}
/** A store's file system with these projects. @param {Record<string, Files>} projects */
const inStore = (projects) => createMemoryFS(Object.entries(projects).flatMap(([id, files]) => [...files].map(([p, d]) => /** @type {[string, Uint8Array]} */ ([`projects/${id}/${p}`, d]))));
/** @param {any} root @param {any} [locks] */
const storeOn = (root, locks = tabLocks()) => createProjectStore(root, { locks });
/** The file of all projects of a store with these. @param {Record<string, Files>} projects @returns {Promise<Uint8Array>} */
const fileOf = async (projects) => /** @type {Uint8Array} */ ((await storeOn(inStore(projects)).exportProjects()).bytes);
/** The file made again with its index or its zips changed. @param {Uint8Array} bytes @param {(index: any, files: Map<string, Uint8Array>) => unknown} change */
async function changed(bytes, change) {
  const files = await unzipTree(bytes), index = JSON.parse(dec(files.get(INDEX)));
  const other = await change(index, files);
  files.set(INDEX, enc(typeof other === 'string' ? other : JSON.stringify(index)));
  return zipTree(files);
}
/** Put a project's zip made from these files in place of the first. @param {Files} files */
const holding = (files) => async (/** @type {any} */ index, /** @type {Map<string, Uint8Array>} */ zips) => {
  const zip = await zipTree(files);
  zips.set(index.projects[0].file, zip);
  index.projects[0].sha256 = await sha256Hex(zip);
};

test('projects of every kind go from one browser to an empty one, byte for byte', async () => {
  const full = new Map([...await saved(), [`${ROOT}/originals/01KC6YT7AGQ7FDMNS9NPY36HPA.json`, enc('{}')], [`${ROOT}/history/checkpoints/one.json`, enc('{"name":"one"}')], [`${ROOT}/proposals/p.json`, enc('{}')], [`${ROOT}/attachments/a.png`, new Uint8Array([137, 80, 0, 255])], [`${ROOT}/.DS_Store`, enc('a Mac was here')]]);
  const manifest = JSON.parse(dec(full.get(`${ROOT}/stemma.json`)));
  /** @param {string | undefined} text */
  const one = (text, files = full) => new Map([...files, [`${ROOT}/stemma.json`, enc(text ?? '')]]);
  const noId = '01KC6YT7AGQ7FDMNS9NPY36HP1', odd = '01KC6YT7AGQ7FDMNS9NPY36HP2', broken = '01KC6YT7AGQ7FDMNS9NPY36HP3';
  const from = inStore({
    [A]: full,
    [noId]: one(JSON.stringify({ ...manifest, id: undefined, name: 'No id' })),
    [odd]: one('{ not JSON'),
    [broken]: new Map([...one(JSON.stringify({ ...manifest, name: 'Broken' }))].map(([p, d]) => [p, p.endsWith('.designspace') ? enc('<designspace') : d])),
    'my-font.v1': one(JSON.stringify({ ...manifest, id: 'my-font.v1', name: 'Older' })),
    '(kept) 1': one(JSON.stringify({ ...manifest, id: '(kept) 1', name: 'Odd folder' })),
  });
  const before = shown(from.files), source = storeOn(from);
  await assert.rejects(source.load({ projectId: broken }));
  const file = await source.exportProjects();
  assert.deepEqual(shown(from.files), before, 'nothing is written');
  assert.deepEqual([file.fileName, file.missing], ['stemma-projects.zip', []]);
  assert.deepEqual(file.renamed.map(({ name, was }) => [name, was]), [['Odd folder', '(kept) 1']]);
  const [{ id: given }] = file.renamed;
  assert.match(given, /^[0-9A-Z]{26}$/);

  const files = await unzipTree(/** @type {Uint8Array} */ (file.bytes)), index = JSON.parse(dec(files.get(INDEX)));
  assert.deepEqual([index.format, index.formatVersion], ['stemma-projects', 1]);
  assert.match(index.stemma, /^Stemma \d/);
  assert.deepEqual(index.projects.map((/** @type {any} */ p) => p.file), [1, 2, 3, 4, 5, 6].map((n) => `projects/${n}.stemma.zip`));
  // Each is what the project's own export gives, so it opens on its own.
  const own = index.projects.find((/** @type {any} */ p) => p.id === A);
  assert.deepEqual(files.get(own.file), (await source.exportZip({ projectId: A })).bytes);

  const to = createMemoryFS(), r = await storeOn(to).importProjects({ bytes: /** @type {Uint8Array} */ (file.bytes) });
  assert.ok(r);
  assert.deepEqual([r.brought.length, r.same, r.kept, r.failed, r.missing], [6, [], [], [], []]);
  assert.ok(r.brought.every((p) => p.note === null));
  for (const id of [A, noId, odd, broken, 'my-font.v1', '(kept) 1']) {
    const now = id === '(kept) 1' ? given : id;
    assert.deepEqual(of(to, now), await handed(from, id), id);
  }
  assert.ok(`${ROOT}/attachments/a.png` in of(to, A) && !(`${ROOT}/.DS_Store` in of(to, A)));
  assert.deepEqual((await storeOn(to).list()).map((p) => p.name).sort(), ['Broken', 'No id', 'Odd folder', 'Older', manifest.name, odd].sort());
  assert.equal((await storeOn(to).load({ projectId: given })).font.project.manifest.id, given);
});

test('a project that cannot be read, one past the limits and one that another tab holds are named, and the others are in the file', async () => {
  const cutOutside = new Map([...await saved(B, 'Outside'), ['Outside.stemma/cache/journal.jsonl', enc('{"begin":1,"files":["../../x"],"remove":[]}\n{"ready":true}\n')]]);
  const held = '01KC6YT7AGQ7FDMNS9NPY36HPW', root = inStore({ [A]: await saved(), [B]: cutOutside, [held]: await saved(held, 'Held') }), locks = tabLocks();
  /** @type {() => void} */
  let free = () => {};
  void locks.request(`stemma-store:${held}`, () => new Promise((r) => { free = () => r(null); }));
  const r = await storeOn(root, locks).exportProjects();
  free();
  assert.deepEqual(names(r.projects), ['Stemma Test']);
  assert.deepEqual(r.missing.map((m) => [m.id, m.name]), [[B, 'Outside'], [held, 'Held']]);
  assert.match(r.missing[0].why, /outside the project/);
  assert.match(r.missing[1].why, /Another tab is using it/);
  const back = await storeOn(createMemoryFS()).importProjects({ bytes: /** @type {Uint8Array} */ (r.bytes) });
  assert.deepEqual(back?.missing, r.missing);
  assert.deepEqual(names(back?.brought ?? []), ['Stemma Test']);

  const many = new Map(Array.from({ length: 65535 }, (_, i) => /** @type {[string, Uint8Array]} */ ([`X.stemma/${i}`, new Uint8Array(1)]))), small = { tree: await saved(), root: ROOT };
  const w = await writeProjects([{ id: B, name: 'Many' }, { id: A, name: 'Small' }], async (id) => (id === B ? { tree: many, root: 'X.stemma' } : small), { most: [...small.tree.values()].reduce((n, d) => n + d.length, 0) }); // one that is not in the file does not count
  assert.deepEqual([names(w.projects), names(w.missing)], [['Small'], ['Many']]);
  assert.match(w.missing[0].why, /65,534 files.*Chrome or Edge, link a folder.*Firefox and Safari cannot/);
  // With no project to put in, there is no file.
  assert.deepEqual((await writeProjects([{ id: A, name: 'Gone' }], async () => ({ tree: new Map(), root: null }))).bytes, null);
});

test('more than the most bytes of files make no file, and the words say what to do', async () => {
  const root = inStore({ [A]: await saved(), [B]: await saved(B, 'Two') }), size = [...root.files].filter(([p]) => !p.includes('/cache/')).reduce((n, [, d]) => n + d.length, 0);
  await assert.rejects(storeOn(root).exportProjects({ most: size - 1 }), /No file was made.*one at a time and export each/);
  assert.equal((await storeOn(root).exportProjects({ most: size })).projects.length, 2);
});

test('a second import writes nothing, and a project that is here in another way keeps its bytes', async () => {
  const files = await saved(), bytes = await fileOf({ [A]: files });
  const root = createMemoryFS();
  await storeOn(root).importProjects({ bytes });
  /** @type {string[]} */
  const steps = [];
  const again = await storeOn(stopping(root, Infinity, steps)).importProjects({ bytes });
  assert.deepEqual([again?.brought, names(again?.same ?? []), steps], [[], ['Stemma Test'], []]);

  const { font } = await loadProject(createMemoryFS(files)), next = structuredClone(font), log = /** @type {string[]} */ ([]);
  for (const l of Object.values(next.glyphs.n.layers)) l.width = 777;
  next.project.manifest.name = next.familyName = 'Stemma Sans';
  await saveProject(stopping(createMemoryFS(files), Infinity, log), next);
  for (const at of [log.length, log.indexOf(`rename ${ROOT}/stemma.json`), log.indexOf(`rename ${ROOT}/stemma.json`) + 1]) {
    const cut = createMemoryFS(files);
    await saveProject(stopping(cut, at), next).catch(() => {});
    if (at < log.length) assert.ok(cut.files.has(`${ROOT}/cache/journal.jsonl`));
    const here = inStore({ [A]: cut.files }), before = shown(here.files), r = await storeOn(here).importProjects({ bytes });
    assert.deepEqual([names(r?.kept ?? []), r?.same, r?.brought, r?.failed], [['Stemma Test'], [], [], []]);
    assert.deepEqual(shown(here.files), before);
  }
  // The same files, told also where a save cut short is still to be finished: the file has that save.
  const cut = createMemoryFS(files);
  await saveProject(stopping(cut, log.indexOf(`rename ${ROOT}/stemma.json`)), next).catch(() => {});
  const here = inStore({ [A]: cut.files }), whole = await fileOf({ [A]: cut.files }), before = shown(here.files);
  assert.deepEqual(names((await storeOn(here).importProjects({ bytes: whole }))?.same ?? []), ['Stemma Sans']);
  assert.deepEqual(shown(here.files), before);
});

test('a folder with no project in it that holds an old proposal and a ready journal gives the project of the file and nothing else', async () => {
  const files = await saved(), bytes = await fileOf({ [A]: files });
  const root = inStore({ [A]: new Map([[`${ROOT}/proposals/old.json`, enc('{}')], [`${ROOT}/x.json.stemma-tmp`, enc('old')], [`${ROOT}/cache/journal.jsonl`, enc(`{"begin":1,"files":["${ROOT}/x.json"],"remove":["${ROOT}/settings/font.json"]}\n{"ready":true}\n`)]]) });
  const r = await storeOn(root).importProjects({ bytes });
  assert.equal(r?.brought.length, 1);
  assert.deepEqual(of(root, A), await handed(inStore({ [A]: files }), A));
});

/** Every file of the project of the file, whatever was left before it. */
const LEFT = { [A]: new Map([[`${ROOT}/proposals/old.json`, enc('{}')], [`${ROOT}/cache/journal.jsonl`, enc('{"begin":1,"files":[],"remove":[]}\n{"ready":true}\n')]]) };

test('an import stopped at any step leaves no project, which the next import brings, or a whole one', async () => {
  const files = await withDeeper(await saved()), bytes = await fileOf({ [A]: files }), want = await handed(inStore({ [A]: files }), A);
  /** @type {string[]} */
  const steps = [];
  await storeOn(stopping(inStore(LEFT), Infinity, steps)).importProjects({ bytes });
  const first = steps.findIndex((s) => s.startsWith('rename ')), deeper = `${AT}${ROOT}/kept/Deeper.stemma/stemma.json`;
  assert.equal(steps[first], `rename ${AT}${ROOT}/stemma.json`);
  assert.equal(steps[first + 1], `rename ${deeper}`);
  const seen = { none: 0, here: 0 };
  for (let at = 0; at < steps.length; at++) {
    const root = inStore(LEFT), said = `${at} ${steps[at]}`, r = await storeOn(stopping(root, at)).importProjects({ bytes });
    assert.ok(r);
    const list = await storeOn(root).list();
    // The ready line is the write just before the first rename.
    if (at < first) {
      seen.none++;
      assert.deepEqual([list, r.brought, r.failed.length], [[], [], 1], said);
      assert.equal((await storeOn(root).importProjects({ bytes }))?.brought.length, 1, said);
      assert.deepEqual(of(root, A), want, said);
      continue;
    }
    seen.here++;
    assert.deepEqual([names(r.brought), r.failed], [['Stemma Test'], []], said);
    assert.match(r.brought[0].note ?? '', /next open finishes/, said);
    assert.deepEqual(list, [{ id: A, name: 'Stemma Test', root: ROOT }], said);
    if (at === first + 1) assert.ok(root.files.has(`${AT}${ROOT}/stemma.json`) && !root.files.has(deeper), 'the project\'s own is the one in place');
    const before = shown(root.files);
    assert.equal((await storeOn(root).importProjects({ bytes }))?.same.length, 1, said);
    assert.deepEqual(shown(root.files), before, said);
    assert.equal((await storeOn(root).load({ projectId: A })).font.familyName, 'Stemma Test', said);
    assert.deepEqual(await handed(root, A), want, said);
  }
  assert.ok(seen.none > 10 && seen.here >= 3, JSON.stringify(seen));
});

/** A file system on which the steps that fail(step) says fail, and the others go on. @param {MemoryFS} fs @param {(step: string, data?: unknown) => boolean} fail */
function failing(fs, fail) {
  const step = (/** @type {string} */ s, /** @type {unknown} */ d = undefined) => { if (fail(s, d)) throw new Error('disk full'); };
  return {
    ...fs,
    async read(/** @type {string} */ p) { step(`read ${p}`); return fs.read(p); },
    async write(/** @type {string} */ p, /** @type {any} */ d) { step(`write ${p}`, d); return fs.write(p, d); },
    async remove(/** @type {string} */ p) { step(`remove ${p}`); return fs.remove(p); },
    async removeTree(/** @type {string} */ p) { step(`clear ${p}`); return fs.removeTree(p); },
    async rename(/** @type {string} */ a, /** @type {string} */ b) { step(`rename ${b}`); return fs.rename(a, b); },
  };
}
const NOTE = `${AT}${ROOT}/cache/journal.jsonl`;
const isReady = (/** @type {unknown} */ d) => String(d).includes('"ready"');

test('a write that fails before the journal is ready leaves nothing of the project, and one whose removal fails too leaves no project', async () => {
  const files = await withDeeper(await saved()), bytes = await fileOf({ [A]: files, [B]: await saved(B, 'Two') });
  /** @type {[string, (s: string, d?: unknown) => boolean][]} */
  const places = [
    ['a glyph', (s) => s === `write ${AT}${ROOT}/sources/StemmaTest-Light.ufo/glyphs/n.glif`],
    ['the first line of the journal', (s, d) => s === `write ${NOTE}` && !isReady(d)],
    ['a stemma.json', (s) => s === `write ${AT}${ROOT}/kept/Deeper.stemma/stemma.json.stemma-tmp`],
    ['the ready line', (s, d) => s === `write ${NOTE}` && isReady(d)],
  ];
  for (const [what, fails] of places) for (const stuck of [false, true]) {
    const root = createMemoryFS();
    let failed = false;
    const fs = failing(root, (s, d) => (fails(s, d) ? (failed = true) : stuck && failed && s.startsWith(`clear ${AT.slice(0, -1)}`)));
    const r = await storeOn(fs).importProjects({ bytes });
    assert.deepEqual([names(r?.failed ?? []), names(r?.brought ?? [])], [['Stemma Test'], ['Two']], what);
    assert.match(r?.failed[0].why ?? '', stuck ? /disk full.*Part of it is left.*the next import or Free storage takes away.*Then import the file again$/ : /disk full.*Nothing of it is left here/, what);
    if (!stuck) assert.deepEqual(of(root, A), {}, what);
    assert.deepEqual(names(await storeOn(root).list()), ['Two'], `${what}, removal ${stuck ? 'fails' : 'works'}`);
    assert.equal((await storeOn(root).importProjects({ bytes }))?.brought.length, 1, what);
  }
});

test('a ready line that reached the disk though its write threw, with nothing read back: the project is whole or gone', async () => {
  const files = await withDeeper(await saved()), bytes = await fileOf({ [A]: files }), want = await handed(inStore({ [A]: files }), A);
  for (const stuck of [false, true]) {
    const root = createMemoryFS();
    let threw = false;
    const fs = failing(root, (s) => threw && (s === `read ${NOTE}` || (stuck && s === `remove ${NOTE}`))), { write } = fs;
    fs.write = async (p, d) => { await write(p, d); if (p === NOTE && isReady(d)) { threw = true; throw new Error('disk full'); } };
    const r = await storeOn(fs).importProjects({ bytes });
    assert.equal(r?.failed.length, 1);
    if (!stuck) { assert.deepEqual(of(root, A), {}); continue; }
    assert.match(r?.failed[0].why ?? '', /may be here whole. Import the file again/);
    assert.deepEqual(names((await storeOn(root).importProjects({ bytes }))?.same ?? []), ['Stemma Test']);
    assert.equal((await storeOn(root).load({ projectId: A })).font.familyName, 'Stemma Test');
    assert.deepEqual(await handed(root, A), want);
  }
  // Read back, it says that it is ready: the project is here.
  const root = createMemoryFS(), fs = failing(root, () => false), { write } = fs;
  fs.write = async (p, d) => { await write(p, d); if (p === NOTE && isReady(d)) throw new Error('disk full'); };
  const r = await storeOn(fs).importProjects({ bytes });
  assert.deepEqual([r?.brought.length, r?.failed], [1, []]);
  assert.deepEqual(await handed(root, A), want);
});

test('a step that fails after the journal is ready removes nothing: the project is brought, with a word, and opens whole', async () => {
  const files = await withDeeper(await saved()), bytes = await fileOf({ [A]: files }), want = await handed(inStore({ [A]: files }), A);
  for (const s of [`rename ${AT}${ROOT}/stemma.json`, `rename ${AT}${ROOT}/kept/Deeper.stemma/stemma.json`, `remove ${NOTE}`]) {
    const root = createMemoryFS();
    /** @type {string[]} */
    const cleared = [];
    let failed = false;
    const r = await storeOn(failing(root, (step) => { if (failed && step.startsWith('clear ')) cleared.push(step); return step === s && (failed = true); })).importProjects({ bytes });
    assert.deepEqual([names(r?.brought ?? []), r?.failed, cleared], [['Stemma Test'], [], []], s);
    assert.match(r?.brought[0].note ?? '', /here whole.*disk full/, s);
    const { font } = await storeOn(root).load({ projectId: A });
    assert.equal(font.familyName, 'Stemma Test', s);
    assert.deepEqual(of(root, A), want, s);
  }
});

test('cache/ and temporary files that somebody put in one of the zips are not written', async () => {
  const files = await saved(), clean = await handed(inStore({ [A]: files }), A);
  const extra = [[`${ROOT}/cache/saved.json`, enc('x')], [`${ROOT}/cache/journal.jsonl`, enc(`{"begin":1,"files":[],"remove":["${ROOT}/stemma.json"]}\n{"ready":true}\n`)], [`${ROOT}/stemma.json.stemma-tmp`, enc('{}')], ['cache/x', enc('x')]];
  const bytes = await changed(await fileOf({ [A]: files }), holding(/** @type {Files} */ ([...Object.entries(clean).map(([p, t]) => [p, enc(t)]), ...extra])));
  const root = createMemoryFS();
  assert.equal((await storeOn(root).importProjects({ bytes }))?.brought.length, 1);
  assert.deepEqual(of(root, A), clean);
});

test('a file that breaks a rule of its index is refused whole, and another zip is left to the ordinary open', async () => {
  const bytes = await fileOf({ [A]: await saved(), [B]: await saved(B, 'Two') });
  /** @type {[RegExp, (index: any, files: Map<string, Uint8Array>) => unknown][]} */
  const broken = [
    [/newer version of Stemma/, (i) => { i.formatVersion = 2; }],
    [/cannot be read/, () => '{ not JSON'],
    [/cannot be read/, () => 'null'],
    [/cannot be read/, (i) => { i.format = 'other'; }],
    [/cannot be read/, (i) => { i.formatVersion = '1'; }],
    [/does not say which projects it holds/, (i) => { i.projects = {}; }],
    [/does not say which projects it holds/, (i) => { i.projects[1] = null; }],
    [/does not say which projects it holds/, (i) => { i.projects[1].name = 7; }],
    [/does not say which projects are missing/, (i) => { i.missing = null; }],
    [/does not say which projects are missing/, (i) => { i.missing = [{ id: A }]; }],
    [/not the id of a Stemma project/, (i) => { i.projects[1].id = '../trash'; }],
    [/not the id of a Stemma project/, (i) => { i.projects[1].id = 'trash'; }],
    [/not the id of a Stemma project/, (i) => { i.projects[1].id = '__proto__/x'; }],
    [/not one of this file's projects/, (i) => { i.projects[1].file = 'projects/../1.stemma.zip'; }],
    [/names the id .* twice/, (i) => { i.projects[1].id = i.projects[0].id; }],
    [/names projects\/1\.stemma\.zip twice/, (i) => { i.projects[1].file = i.projects[0].file; }],
  ];
  for (const [words, change] of broken) {
    /** @type {string[]} */
    const steps = [];
    await assert.rejects(storeOn(stopping(createMemoryFS(), Infinity, steps)).importProjects({ bytes: await changed(bytes, change) }), (/** @type {Error} */ err) => { assert.match(err.message, words); assert.match(err.message, /Nothing was imported/); return true; });
    assert.deepEqual(steps, []);
  }
  assert.equal(await storeOn(createMemoryFS()).importProjects({ bytes: await zipTree(await saved()) }), null);
  await assert.rejects(storeOn(createMemoryFS()).importProjects({ bytes: enc('no zip') }), /not a zip file/);
});

test('a project that cannot come out of the file is named with the reason, and the others go on', async () => {
  const bytes = await fileOf({ [A]: await saved(), [B]: await saved(B, 'Two') }), clean = [...await saved()].filter(([p]) => !p.includes('/cache/'));
  /** @type {[RegExp, (index: any, files: Map<string, Uint8Array>) => unknown][]} */
  const broken = [
    [/is not in the file/, (i, f) => { f.delete(i.projects[0].file); }],
    [/not the one that was put in this file/, (i) => { i.projects[0].sha256 = '0'.repeat(64); }],
    [/not a zip file/, async (i, f) => { f.set(i.projects[0].file, enc('no zip')); i.projects[0].sha256 = await sha256Hex(enc('no zip')); }],
    [/has no stemma\.json/, holding(clean.filter(([p]) => p !== `${ROOT}/stemma.json`))],
    [/has no stemma\.json/, holding(clean.map(([p, d]) => /** @type {[string, Uint8Array]} */ ([p === `${ROOT}/stemma.json` ? `${p}.stemma-tmp` : p, d])))],
  ];
  const root0 = createMemoryFS(), damagedZip = bytes.slice(), at = Buffer.from(damagedZip).indexOf('projects/1.stemma.zip') + 'projects/1.stemma.zip'.length + 200;
  damagedZip[at] ^= 255;
  const d = await storeOn(root0).importProjects({ bytes: damagedZip });
  assert.deepEqual([names(d?.failed ?? []), names(d?.brought ?? [])], [['Stemma Test'], ['Two']]);
  assert.match(d?.failed[0].why ?? '', /damaged/);
  assert.deepEqual(of(root0, A), {});
  for (const [words, change] of broken) {
    const root = createMemoryFS(), r = await storeOn(root).importProjects({ bytes: await changed(bytes, change) });
    assert.deepEqual([names(r?.failed ?? []), names(r?.brought ?? [])], [['Stemma Test'], ['Two']], String(words));
    assert.match(r?.failed[0].why ?? '', words);
    assert.deepEqual(of(root, A), {});
  }
  const more = await changed(bytes, (_, f) => { f.set('projects/9.stemma.zip', enc('x')); }), r = await storeOn(createMemoryFS()).importProjects({ bytes: more });
  assert.deepEqual([r?.brought.length, r?.failed.map((f) => [f.id, f.name])], [2, [[null, 'projects/9.stemma.zip']]]);
  assert.deepEqual((await readProjects(more))?.unnamed, ['projects/9.stemma.zip']);
});

test('a lock that another tab holds is named on the way in, and the others come', async () => {
  const bytes = await fileOf({ [A]: await saved(), [B]: await saved(B, 'Two') }), locks = tabLocks(), root = createMemoryFS();
  /** @type {() => void} */
  let free = () => {};
  void locks.request(`stemma-store:${A}`, () => new Promise((r) => { free = () => r(null); }));
  const r = await storeOn(root, locks).importProjects({ bytes });
  free();
  assert.deepEqual([names(r?.failed ?? []), names(r?.brought ?? [])], [['Stemma Test'], ['Two']]);
  assert.match(r?.failed[0].why ?? '', /Another tab is using/);
  assert.deepEqual(of(root, A), {});
});

test('with no Web Locks an empty browser gets every project, and a folder that holds files is left as it is', async () => {
  const files = await saved(), bytes = await fileOf({ [A]: files, [B]: await saved(B, 'Two') });
  const empty = createMemoryFS(), all = createProjectStore(empty, { locks: null });
  assert.equal((await all.importProjects({ bytes }))?.brought.length, 2);
  assert.equal((await all.importProjects({ bytes }))?.same.length, 2);
  assert.equal((await all.exportProjects()).projects.length, 2);
  for (const [words, here] of /** @type {[RegExp, Files][]} */ ([[/Part of a project is here/, LEFT[A]], [/has a project under the same id/, new Map([...files, [`${ROOT}/more.txt`, enc('more')]])]])) {
    const root = inStore({ [A]: here }), before = of(root, A), r = await createProjectStore(root, { locks: null }).importProjects({ bytes });
    assert.deepEqual([names(r?.failed ?? []), r?.kept, names(r?.brought ?? [])], [['Stemma Test'], [], ['Two']]);
    assert.match(r?.failed[0].why ?? '', words);
    assert.deepEqual(of(root, A), before);
  }
});

test('the first import into an empty browser asks it to keep the data, and one that brings nothing does not', async () => {
  const bytes = await fileOf({ [A]: await saved() }), was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let asked = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { storage: { persist: async () => { asked++; return true; } } } });
  try {
    const root = createMemoryFS(), client = () => createStoreClient({ factory: () => /** @type {any} */ (fakeWorker(storeOn(root))) });
    assert.equal((await client().importProjects({ bytes })).brought.length, 1);
    assert.equal(asked, 1);
    assert.equal((await client().importProjects({ bytes })).same.length, 1);
    assert.equal(await client().importProjects({ bytes: await zipTree(await saved()) }), null);
    assert.equal(asked, 1);
  } finally { if (was) Object.defineProperty(globalThis, 'navigator', was); }
});

test('the open font\'s next save after an import writes what it wrote without one', async () => {
  const bytes = await fileOf({ [B]: await saved(B, 'Two') });
  /** @param {boolean} importing */
  const run = async (importing) => {
    const root = createMemoryFS(), p = page(root);
    await p.files.save();
    if (importing) assert.equal((await p.client.importProjects({ bytes })).brought.length, 1);
    await p.run('edit setWidth width=640');
    /** @type {string[]} */
    const written = [], { write } = root;
    root.write = async (path, d) => { written.push(path.replace(/projects\/[^/]+\//, '')); return write(path, d); };
    await p.files.save();
    return { written: written.sort(), sent: p.log.filter((m) => m.method === 'save').map((m) => !!m.args.delta) };
  };
  const without = await run(false), with_ = await run(true);
  assert.ok(without.written.some((p) => /\/n\.glif/.test(p)));
  assert.deepEqual(with_, without);
});

test('an import drops what the store remembers of a project it brings', async () => {
  const files = await saved(), bytes = await fileOf({ [A]: files }), root = inStore({ [A]: files }), store = createProjectStore(root, { remember: true, locks: tabLocks() });
  const { font, base } = await store.load({ projectId: A });
  await root.removeTree(`projects/${A}`); // another tab deleted it
  assert.equal((await store.importProjects({ bytes }))?.brought.length, 1);
  assert.deepEqual(await store.save({ font: { ...font, glyphs: null }, delta: { base, order: Object.keys(font.glyphs), changed: {} } }), { stale: true });
});

test('a record of an earlier import under that id, still to be written, does not come into a project it brings', async () => {
  const files = await saved(), N = `${ROOT}/sources/StemmaTest-Light.ufo/glyphs/n.glif`;
  const theirs = new Map([...files].filter(([p]) => p.includes('/sources/')).map(([p, d]) => [p.replace(`${ROOT}/sources/`, 'Theirs/'), p === N ? enc(dec(d).replace('<outline>', '<!-- mine --><outline>')) : d]));
  const root = createMemoryFS(), store = createProjectStore(root, { locks: tabLocks() });
  const { projectId } = await store.importZip({ bytes: await zipTree(theirs) }), records = () => [...root.files.keys()].filter((p) => /originals\/[0-9A-Z]{26}\.json$/.test(p));
  await root.removeTree(`projects/${projectId}`); // another tab deleted it
  assert.equal((await store.importProjects({ bytes: await fileOf({ [projectId]: files }) }))?.brought.length, 1);
  await store.recordImport({ projectId });
  assert.deepEqual(records(), []);
});

test('a save over a project that was brought keeps what it would lose of that one, and not of the one opened before', async () => {
  const files = await saved(), O = `${ROOT}/sources/StemmaTest-Light.ufo/glyphs/o.glif`, root = inStore({ [A]: files }), store = createProjectStore(root, { locks: tabLocks() });
  const { font } = await store.load({ projectId: A });
  await root.removeTree(`projects/${A}`); // another tab deleted it
  const theirs = new Map([...files, [O, enc(dec(files.get(O)).replace(/<advance width="[^"]*"/, '<advance width="6OO"'))]]);
  assert.equal((await store.importProjects({ bytes: await fileOf({ [A]: theirs }) }))?.brought.length, 1);
  const r = await store.save({ font });
  assert.ok([...root.files].some(([p, d]) => p.startsWith(`${AT}${ROOT}/originals/`) && dec(d).includes('6OO')), JSON.stringify(r.originals));
});

test('a project whose name is no text goes out under its id, and the file comes back', async () => {
  const files = await saved(), manifest = JSON.parse(dec(files.get(`${ROOT}/stemma.json`)));
  for (const name of [7, true, ['x'], { a: 1 }]) {
    const odd = new Map([...files, [`${ROOT}/stemma.json`, enc(JSON.stringify({ ...manifest, name }))]]), root = createMemoryFS();
    const r = await storeOn(root).importProjects({ bytes: await fileOf({ [A]: odd, [B]: await saved(B, 'Two') }) });
    assert.deepEqual(names(r?.brought ?? []), [A, 'Two']);
    assert.deepEqual(of(root, A), await handed(inStore({ [A]: odd }), A));
  }
});

test('with no Web Locks, what a failed write leaves and a project that is here get the way that works', async () => {
  const files = await saved(), other = new Map([...files, [`${ROOT}/more.txt`, enc('more')]]), bytes = await fileOf({ [A]: files });
  const zip = /** @type {Uint8Array} */ ((await unzipTree(bytes)).get('projects/1.stemma.zip'));
  const root = createMemoryFS();
  let failed = false;
  const fs = failing(root, (s) => (s.endsWith('/n.glif') && s.startsWith('write') ? (failed = true) : failed && s.startsWith('clear ')));
  const r = await createProjectStore(fs, { locks: null }).importProjects({ bytes }), why = r?.failed[0].why ?? '';
  assert.match(why, /Part of it is left here, which is no project\. .*open the project's own \.stemma\.zip$/);
  assert.doesNotMatch(why, /import the file again|Free storage/);
  const store = createProjectStore(root, { locks: null });
  assert.equal((await store.importProjects({ bytes }))?.failed.length, 1, 'an import again does not help');
  await store.importZip({ bytes: zip });
  assert.equal((await store.importProjects({ bytes }))?.same.length, 1);
  // One that is here in another version: the zip takes its place, and it is in the trash.
  const root2 = inStore({ [A]: other }), store2 = createProjectStore(root2, { locks: null });
  assert.match((await store2.importProjects({ bytes }))?.failed[0].why ?? '', /takes the place of the one here, and Stemma asks first where that could lose work$/);
  await replacing(store2.importZip, { bytes: zip });
  assert.equal((await store2.list()).length, 1);
  assert.ok([...root2.files.keys()].some((p) => p.startsWith(`trash/${A}-`) && p.endsWith('/more.txt')));
});

test('the way to take the one from the file says what its own zip does to the projects here, with Web Locks and without', async () => {
  const files = await saved(), withId = (/** @type {string | undefined} */ id) => new Map([...files, [`${ROOT}/stemma.json`, enc(JSON.stringify({ ...JSON.parse(dec(files.get(`${ROOT}/stemma.json`))), id }))]]);
  for (const [folder, id, words, left] of /** @type {[string, string | undefined, RegExp, string[]][]} */ ([
    [A, A, /it takes the place of the one here, and Stemma asks first where that could lose work$/, [B]],
    ['my-font.v1', 'my-font.v1', /it opens beside the one here$/, ['my-font.v1', B]],
    [A, undefined, /it opens beside the one here$/, [A, B]],
    [A, B, new RegExp(`it opens under another id, ${B}, where it takes the place of a project that is here, and Stemma asks first where that could lose work$`), [A]],
  ])) for (const locks of [tabLocks(), null]) {
    const bytes = await fileOf({ [folder]: withId(id) }), root = inStore({ [folder]: new Map([...withId(id), [`${ROOT}/more.txt`, enc('more')]]), [B]: await saved(B, 'Two') }), store = createProjectStore(root, { locks });
    const r = await store.importProjects({ bytes });
    assert.match((locks ? r?.kept[0].way : r?.failed[0].why) ?? '', words);
    await replacing(store.importZip, { bytes: /** @type {Uint8Array} */ ((await unzipTree(bytes)).get('projects/1.stemma.zip')) }, { asks: id === A || id === B });
    // Those that were here and still are, as they were.
    assert.deepEqual((await store.list()).map((p) => p.id).filter((p) => [folder, B].includes(p) && (`more.txt` in Object.fromEntries(Object.keys(of(root, p)).map((f) => [f.split('/').pop(), 1])) || p === B && id !== B)).sort(), left.sort());
  }
});

test('a project here that cannot be read is kept, and an id that is no text in the file\'s own missing is left out', async () => {
  const files = await saved(), cut = new Map([...files, [`${ROOT}/cache/journal.jsonl`, enc('{"begin":1,"files":["../../x"],"remove":[]}\n{"ready":true}\n')]]), root = inStore({ [A]: cut }), before = of(root, A);
  const bytes = await changed(await fileOf({ [A]: files }), (i) => { i.missing = [{ id: 7, name: 'Gone', why: 'no' }]; }), r = await storeOn(root).importProjects({ bytes });
  assert.deepEqual([names(r?.kept ?? []), r?.same, r?.missing], [['Stemma Test'], [], [{ id: null, name: 'Gone', why: 'no' }]]);
  assert.deepEqual(of(root, A), before);
});

test('a project under the id of another with -1 behind it gives that one nothing from the trash', async () => {
  const files = await saved(), root = createMemoryFS(), store = storeOn(root), next = `${A}-1`;
  const theirs = new Map([...files, [`${ROOT}/stemma.json`, enc(JSON.stringify({ ...JSON.parse(dec(files.get(`${ROOT}/stemma.json`))), id: undefined }))], [`${ROOT}/originals/01KC6YT7AGQ7FDMNS9NPY36HPA.json`, enc(JSON.stringify({ version: 1, id: '01KC6YT7AGQ7FDMNS9NPY36HPA', t: '2025-12-11T15:00:02Z', from: null, files: [], places: [], morePlaces: 0, settled: [] }))]]);
  assert.equal((await store.importProjects({ bytes: await fileOf({ [next]: theirs }) }))?.brought[0].id, next);
  await store.remove({ projectId: next });
  await store.importZip({ bytes: await zipTree(files) });
  assert.deepEqual(Object.keys(of(root, A)).filter((p) => p.includes('/originals/')), []);
});
