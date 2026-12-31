// A project's files name others by path (the save journal) and the project by its id, which is a folder's name in the
// browser's storage. Neither reaches another project there (#1322, docs/design/stemma-project-folder.md, 30 December 2026).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createMemoryFS, subFS } from '../src/store/fs.js';
import { createProjectStore } from '../src/store/store.js';
import { unzipTree, zipTree } from '../src/store/zip.js';

const ID = '01JZZZZZZZZZZZZZZZZZZZZZZZ';
const text = (/** @type {Uint8Array} */ b) => new TextDecoder().decode(b);
const inOrder = (/** @type {Iterable<[string, any]>} */ files) => new Map([...files].map(([p, d]) => /** @type {[string, string]} */ ([p, text(d)])).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * A browser with one saved project, and a zip of another whose files change() may alter.
 * @param {(tree: Map<string, any>, other: { id: string, root: string }, root: string) => void} change
 */
async function withAnother(change) {
  const rootFS = createMemoryFS([]), store = createProjectStore(rootFS);
  const saved = await store.save({ font: createSampleFont() });
  const elsewhere = createProjectStore(createMemoryFS([]));
  const mine = await elsewhere.save({ font: createSampleFont() });
  const tree = await unzipTree((await elsewhere.exportZip({ projectId: mine.projectId })).bytes);
  withId(tree, `${mine.root}/stemma.json`, ID);
  change(tree, { id: saved.projectId, root: saved.root }, mine.root);
  const all = () => inOrder(rootFS.files), its = () => new Map([...all()].filter(([p]) => p.startsWith(`projects/${saved.projectId}/`)));
  return { store, rootFS, tree, bytes: await zipTree(tree), all, its, before: its(), id: saved.projectId };
}

/** @param {Map<string, any>} tree @param {string} at @param {unknown} id @param {string} [to] */
function withId(tree, at, id, to = at) { tree.set(to, JSON.stringify({ ...JSON.parse(typeof tree.get(at) === 'string' ? tree.get(at) : text(tree.get(at))), id })); }

const journal = (/** @type {object} */ begin) => `${JSON.stringify({ begin: 1, files: [], remove: [], ...begin })}\n${JSON.stringify({ ready: true })}\n`;

test('a zip whose save journal names a file of another project is refused, and nothing in the storage changes', async () => {
  for (const key of ['files', 'remove']) for (const here of [false, true]) {
    const s = await withAnother((tree, other, root) => {
      const own = [...tree.keys()].find((p) => p.endsWith('.glif')) ?? '';
      tree.set(`${own}.stemma-tmp`, 'new');
      const names = { files: [own], remove: /** @type {string[]} */ ([]) };
      names[/** @type {'files' | 'remove'} */ (key)].push(`../${other.id}/${other.root}/stemma.json`);
      tree.set(`${root}/cache/journal.jsonl`, journal(names));
      if (here) withId(tree, `${root}/stemma.json`, other.id); // the zip says it is the project that is here: that one does not go to the trash
    });
    const all = s.all();
    await assert.rejects(s.store.importZip({ bytes: s.bytes }), /names \.\.\/.*, which is outside the project\. The project was not opened, and nothing was changed/, key);
    assert.deepEqual(s.all(), all);
  }
});

test('a folder of two projects is held to the journals of both, whichever of them would be opened', async () => {
  for (const [first, second] of [['B', 'A'], ['A', 'B']]) for (const bad of ['A', 'B']) {
    const s = await withAnother((tree, other, root) => {
      const files = [...tree].map(([p, d]) => /** @type {[string, any]} */ ([p.slice(root.length + 1), d]));
      tree.clear();
      for (const name of [first, second]) for (const [p, d] of files) tree.set(`${name}.stemma/${p}`, d);
      withId(tree, `${first}.stemma/stemma.json`, other.id);
      tree.set(`${bad}.stemma/cache/journal.jsonl`, journal({ files: ['../X/y'] }));
    });
    const all = s.all(); // as files, since Stemma's own zips are sorted
    await assert.rejects(s.store.importFiles({ files: [...s.tree] }), /nothing was changed/, `${first}, ${second}: ${bad}`);
    assert.deepEqual(s.all(), all);
  }
});

test('a folder of two projects opens one under its own id, whichever is named first in it', async () => {
  const ids = /** @type {Record<string, string>} */ ({ A: ID, B: ID.replace('01J', '01K') });
  for (const names of [['B', 'A'], ['A', 'B']]) {
    const s = await withAnother((tree, _, root) => {
      const files = [...tree].map(([p, d]) => /** @type {[string, any]} */ ([p.slice(root.length + 1), d]));
      tree.clear();
      for (const name of names) for (const [p, d] of files) tree.set(`${name}.stemma/${p}`, d);
      for (const name of names) withId(tree, `${name}.stemma/stemma.json`, ids[name]);
    });
    const r = await s.store.importFiles({ files: [...s.tree] });
    assert.deepEqual([r.projectId, r.font.project.dir, r.font.project.manifest.id], [ids.A, 'A.stemma', ids.A]);
  }
});

test('a journal already in the storage that names a file of another project is refused before anything is moved', async () => {
  const s = await withAnother(() => {});
  const { projectId, font } = await s.store.importZip({ bytes: s.bytes });
  const root = `projects/${projectId}/${font.project.dir}`, own = [...s.rootFS.files.keys()].find((p) => p.startsWith(root) && p.endsWith('.glif')) ?? '';
  const mine = own.slice(`projects/${projectId}/`.length);
  for (const key of ['files', 'remove']) {
    const names = { files: [mine], remove: /** @type {string[]} */ ([]) };
    names[/** @type {'files' | 'remove'} */ (key)].push(`../${s.id}/x`);
    await s.rootFS.write(`${own}.stemma-tmp`, 'new');
    await s.rootFS.write(`${root}/cache/journal.jsonl`, journal(names));
    const all = s.all();
    await assert.rejects(s.store.load({ projectId }), /nothing was changed/, key);
    assert.deepEqual(s.all(), all);
  }
});

test('the id in a file does not choose the folder a save goes to, whatever its form and wherever it comes from', async () => {
  /** @type {[string, (tree: Map<string, any>, other: { id: string, root: string }, root: string) => void][]} */
  const ways = [
    ['a path', (tree, other, root) => withId(tree, `${root}/stemma.json`, `x/../${other.id}`)],
    ['a path out of projects/', (tree, _, root) => withId(tree, `${root}/stemma.json`, '../trash/y')],
    ['a number', (tree, _, root) => withId(tree, `${root}/stemma.json`, 5)],
    ['the trash', (tree, _, root) => withId(tree, `${root}/stemma.json`, 'trash')],
    ['the other\'s own id, put in place by a journal', (tree, other, root) => {
      withId(tree, `${root}/stemma.json`, other.id, `${root}/stemma.json.stemma-tmp`);
      tree.set(`${root}/cache/journal.jsonl`, journal({ files: [`${root}/stemma.json`] }));
    }],
  ];
  for (const [way, change] of ways) for (const again of [false, true]) {
    const s = await withAnother(change);
    const { projectId, font: first } = await s.store.importZip({ bytes: s.bytes });
    const font = again ? (await s.store.load({ projectId })).font : first;
    assert.notEqual(projectId, s.id);
    assert.equal(font.project.manifest.id, projectId, way);
    delete font.glyphs.v;
    const r = await s.store.save({ font });
    assert.equal(r.projectId, projectId, way);
    assert.deepEqual(s.its(), s.before, way);
    assert.deepEqual([...new Set([...s.rootFS.files.keys()].map((p) => p.split('/').slice(0, 2).join('/')))].sort(), [`projects/${projectId}`, `projects/${s.id}`].sort(), way);
    assert.deepEqual((await s.store.list()).map((p) => p.id).sort(), [projectId, s.id].sort());
  }
});

test('a save of a font with an id that is no folder of its own gets a new one', async () => {
  const s = await withAnother(() => {});
  await s.rootFS.write('projects/trash/x', ''); // even where there is such a folder: its lock is the trash's own
  for (const id of [`x/../${s.id}`, '../x', 'trash', '..', '', 5, 'atlas', '"><b>']) {
    const font = createSampleFont();
    /** @type {any} */ (font).project = { dir: null, manifest: { id } };
    const r = await s.store.save({ font });
    assert.match(r.projectId, /^[0-9A-Z]{26}$/);
    assert.equal(r.manifest.id, r.projectId);
  }
  assert.deepEqual(s.its(), s.before);
  assert.ok([...s.rootFS.files.keys()].every((p) => p === 'projects/trash/x' || /^projects\/[0-9A-Z]{26}\//.test(p)));
});

test('a project that an earlier version kept under an id of another form opens, saves in its place and can be deleted', async () => {
  const s = await withAnother(() => {});
  const old = [...s.before].map(([p, d]) => /** @type {[string, string]} */ ([p.replace(s.id, 'atlas'), p.endsWith('stemma.json') ? JSON.stringify({ ...JSON.parse(d), id: 'atlas' }) : d]));
  for (const [p, d] of old) await s.rootFS.write(p, d);
  const { font } = await s.store.load({ projectId: 'atlas' });
  assert.equal((await s.store.save({ font })).projectId, 'atlas');
  assert.deepEqual((await s.store.list()).map((p) => p.id).sort(), ['atlas', s.id].sort());
  await s.store.remove({ projectId: 'atlas' });
  assert.deepEqual((await s.store.list()).map((p) => p.id), [s.id]);
  await assert.rejects(s.store.remove({ projectId: `../projects/${s.id}` }), /is not a project id/);
  assert.deepEqual(s.its(), s.before);
});

test('a folder of the store refuses every path that leaves it, and takes one that turns back inside', async () => {
  const fs = createMemoryFS([['projects/a/x', '1'], ['projects/ab/y', '2']]), a = subFS(fs, 'projects/a');
  for (const p of ['../ab/y', 'z/../../ab/y', '../../x', '..']) {
    for (const call of [() => a.read(p), () => a.write(p, '3'), () => a.remove(p), () => a.removeTree(p), () => a.rename('x', p), () => a.rename(p, 'x'), () => a.list(p), () => a.children(p), () => a.stamp(p)])
      await assert.rejects(async () => call(), /leads out of its folder/, p);
  }
  for (const base of ['projects/x/../ab', 'projects/..', '../projects/a']) assert.throws(() => subFS(fs, base), /is not the name of a folder/);
  assert.deepEqual([...fs.files].map(([p, d]) => [p, text(d)]), [['projects/a/x', '1'], ['projects/ab/y', '2']]);
  assert.equal(text(/** @type {Uint8Array} */ (await a.read('sources/../x'))), '1');
  assert.deepEqual(await a.list(), ['x']);
});
