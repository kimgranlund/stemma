// Opening a zip or a folder of a project that is here already (src/store/storeImport.js, #1349): one hold of the
// project's lock from the look whether it is here to the last file written, and the file is read before anything moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createMemoryFS } from '../src/store/fs.js';
import { createProjectStore } from '../src/store/store.js';
import { zipTree } from '../src/store/zip.js';
import { stopping, tabLocks } from './support/stopping.js';

const width = (/** @type {any} */ font) => font.glyphs.n.layers['m-light'].width;
const wider = (/** @type {any} */ font, /** @type {number} */ by) => { const f = { ...font, glyphs: { ...font.glyphs, n: structuredClone(font.glyphs.n) } }; f.glyphs.n.layers['m-light'].width += by; return f; };
const soon = () => new Promise((r) => { setTimeout(r, 15); });
const copyOf = (/** @type {any} */ fs) => [...fs.files].map(([p, d]) => [p, Buffer.from(d).toString('latin1')]).sort();
const inTrash = async (/** @type {any} */ root) => [...new Set((await root.list('trash')).map((/** @type {string} */ p) => p.split('/')[1]))];
/** The font on disk, read by a store of its own. */
const onDisk = async (/** @type {any} */ root, /** @type {string} */ projectId) => (await createProjectStore(createMemoryFS(root.files), { locks: null }).load({ projectId })).font;

/** A project saved here after a zip of it was made, n 40 wider in it; cut: the zip is of a save that stopped, whose journal is ready. */
async function here({ cut = false } = {}) {
  const root = createMemoryFS(), store = createProjectStore(root, { locks: null });
  const { projectId } = await store.save({ font: createSampleFont() });
  let files = [...root.files];
  if (cut) {
    const at = createMemoryFS(files), font = wider((await store.load({ projectId })).font, 7), steps = /** @type {string[]} */ ([]);
    await createProjectStore(stopping(createMemoryFS(files), Infinity, steps), { locks: null }).save({ font });
    const ready = steps.findLastIndex((s) => /^write .*journal\.jsonl$/.test(s));
    await assert.rejects(createProjectStore(stopping(at, ready + 2), { locks: null }).save({ font }), /stopped/);
    files = [...at.files];
    assert.ok(files.some(([p]) => p.endsWith('journal.jsonl')));
  }
  const tree = new Map(files.map(([p, d]) => [p.slice(`projects/${projectId}/`.length), d]));
  const { font } = await store.load({ projectId });
  await store.save({ font: wider(font, 40) });
  return { root, projectId, tree, bytes: await zipTree(tree) };
}

for (const deferCopy of [false, true]) for (const cut of [false, true]) {
  test(`a save of another tab during an open lands on the new files${deferCopy ? ', written after the answer' : ''}${cut ? ', with a journal in the file' : ''}`, async () => {
    // The save asks for the lock at each step the open takes on storage, one step in each round.
    const steps = /** @type {string[]} */ ([]);
    { const { root, bytes } = await here({ cut }); await createProjectStore(stopping(root, Infinity, steps), { locks: null }).importZip({ bytes }); }
    const lost = [];
    const moves = steps.map((s, i) => [s, i]).filter(([s]) => /** @type {string} */ (s).startsWith('rename')).map(([, i]) => /** @type {number} */ (i));
    assert.ok(moves.length > 5, 'the project here goes to the trash');
    for (const at of [0, moves[1], /** @type {number} */ (moves.at(-1)), /** @type {number} */ (moves.at(-1)) + 1, /** @type {number} */ (moves.at(-1)) + 3, steps.length - 1]) {
      const { root, projectId, bytes } = await here({ cut }), locks = tabLocks();
      const other = createProjectStore(root, { locks, remember: true });
      const { font } = await other.load({ projectId });
      /** @type {Promise<any> | null} */
      let saved = null;
      const tab = createProjectStore(stopping(root, Infinity, [], async (n) => { if (n === at) { saved = other.save({ font: wider(font, 1000) }); await soon(); } }), { locks, deferCopy });
      const r = await tab.importZip({ bytes });
      await tab.settle();
      assert.ok(saved, 'the other tab saved in the middle');
      await saved;
      if (width(await onDisk(root, projectId)) !== width(font) + 1000) lost.push(steps[at]);
      assert.equal(width(r.font), width(createSampleFont()) + (cut ? 7 : 0), 'the file as it opened');
    }
    assert.deepEqual(lost, []);
  });
}

test('the save that a file was cut in is finished before the file is written here', async () => {
  for (const deferCopy of [false, true]) {
    const { root, projectId, bytes } = await here({ cut: true }), store = createProjectStore(root, { locks: tabLocks(), deferCopy });
    const { report } = await store.importZip({ bytes });
    await store.settle();
    assert.equal(report.recovered, 'finished');
    assert.deepEqual([...root.files.keys()].filter((p) => p.startsWith('projects/') && /journal\.jsonl$|\.stemma-tmp$/.test(p)), []);
    assert.equal(width(await onDisk(root, projectId)), width(createSampleFont()) + 7);
  }
});

test('a project that another tab makes while an open waits for it goes to the trash whole', async () => {
  const { root: from, projectId, bytes } = await here(), font = wider(await onDisk(from, projectId), 500);
  const root = createMemoryFS(), locks = tabLocks();
  const tab = createProjectStore(root, { locks });
  /** @type {Promise<any> | null} */
  let opened = null;
  // The other tab writes it for the first time and holds its lock; the open starts then.
  const other = createProjectStore(stopping(root, Infinity, [], async (n) => { if (n === 0) { opened = tab.importZip({ bytes }); await soon(); } }), { locks });
  await other.save({ font });
  await opened;
  const [entry] = await inTrash(root);
  assert.ok(entry, 'it is in the trash');
  const kept = createMemoryFS([...root.files].filter(([p]) => p.startsWith(`trash/${entry}/`)).map(([p, d]) => [p.replace(`trash/${entry}`, `projects/${projectId}`), d]));
  assert.equal(width(await onDisk(kept, projectId)), width(font));
  assert.equal(width(await onDisk(root, projectId)), width(createSampleFont()));
});

test('a file that does not open leaves the project here, and the trash, as they were', async () => {
  const { root, tree } = await here(), store = createProjectStore(root, { locks: tabLocks() });
  const broken = new Map(tree), at = [...tree.keys()].find((p) => p.endsWith('.designspace')) ?? '';
  broken.set(at, new TextEncoder().encode('<<<<<<< ours\n<designspace format="5.0">'));
  const was = copyOf(root);
  await assert.rejects(store.importZip({ bytes: await zipTree(broken) }), /designspace/);
  for (const linked of [true, false]) await assert.rejects(store.importFiles({ files: [...broken], linked, name: 'StemmaTest.stemma' }), /designspace/);
  assert.deepEqual(copyOf(root), was);
});

test('an open that fails at any step on storage lets the project go: another tab saves', async () => {
  const steps = /** @type {string[]} */ ([]);
  { const { root, bytes } = await here(); await createProjectStore(stopping(root, Infinity, steps), { locks: null }).importZip({ bytes }); }
  const stuck = [];
  for (let at = 0; at < steps.length; at += 3) {
    const { root, projectId, bytes } = await here(), locks = tabLocks();
    const font = await onDisk(root, projectId);
    await assert.rejects(createProjectStore(stopping(root, at), { locks }).importZip({ bytes }), /stopped/);
    const done = createProjectStore(root, { locks }).save({ font: wider(font, 3) }).then(() => true);
    if (!await Promise.race([done, new Promise((r) => { setTimeout(r, 500, false); })])) stuck.push(steps[at]);
  }
  assert.deepEqual(stuck, []);
});

test('an open that cannot look into the trash lets the project go too', async () => {
  const { root, projectId, bytes } = await here(), locks = tabLocks(), font = await onDisk(root, projectId);
  const blind = Object.assign(Object.create(root), { children: async (/** @type {string} */ p) => { if (p === 'trash') throw new Error('no look'); return root.children(p); } });
  for (const deferCopy of [false, true]) await assert.rejects(createProjectStore(blind, { locks, deferCopy }).importZip({ bytes }), /no look/);
  const done = createProjectStore(root, { locks }).save({ font: wider(font, 3) }).then(() => true);
  assert.ok(await Promise.race([done, new Promise((r) => { setTimeout(r, 500, false); })]));
});
