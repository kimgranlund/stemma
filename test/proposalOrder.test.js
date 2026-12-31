// Open proposals come back in the order they were made (#1341): an open numbers them by the names of their files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryFS } from '../src/store/fs.js';
import { createProjectStore } from '../src/store/store.js';
import { createFileService } from '../src/store/files.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';

/** A session on the project store at rootFS. @param {any} rootFS @param {() => number} now */
function on(rootFS, now) {
  const session = createSession({ font: createSampleFont(), glyph: 'n' });
  const files = createFileService({ store: createProjectStore(rootFS), session, download() {}, now, newSessionId: () => 'test0001' });
  let n = 0;
  return {
    session, files,
    edit: (/** @type {string} */ why) => session.tools.edit([{ op: 'setWidth', args: { width: 700 + ++n } }], { glyph: 'n', propose: true, why }),
    hold: (/** @type {string} */ format) => files.export({ format, propose: true, caller: 'person' }),
    /** What is open, by number: the why of an edit and the format of an export. */
    open: () => [...session.state.proposals.values(), ...session.state.exports.values()].sort((a, b) => a.id.slice(2) - b.id.slice(2)).map((/** @type {any} */ p) => p.format ?? p.why),
  };
}
const NOW = Date.UTC(2026, 11, 31);

test('edits and exports made in one millisecond come back in the order they were made, a later save\'s after them', async () => {
  const fs = createMemoryFS(), a = on(fs, () => NOW);
  for (const why of ['1', '2', '3']) a.edit(why);
  await a.hold('ufo');
  for (const why of ['5', '6', '7']) a.edit(why);
  const made = ['1', '2', '3', 'ufo', '5', '6', '7'];
  assert.deepEqual(a.open(), made);
  await a.files.save();
  for (const why of ['8', '9']) a.edit(why);
  await a.files.save();

  const b = on(fs, () => NOW);
  await b.files.open({ project: a.files.projectId });
  assert.deepEqual(b.open(), [...made, '8', '9']);
  // The next run goes on after them, at the same moment and with a clock set back.
  for (const why of ['10', '11']) b.edit(why);
  await b.files.save();
  const c = on(fs, () => NOW - 60000);
  await c.files.open({ project: a.files.projectId });
  for (const why of ['12', '13']) c.edit(why);
  await c.files.save();
  const d = on(fs, () => NOW);
  await d.files.open({ project: a.files.projectId });
  assert.deepEqual(d.open(), [...made, '8', '9', '10', '11', '12', '13']);
});

test('beside files with other names, new proposals get names of their own and keep their order', async () => {
  const fs = createMemoryFS(), a = on(fs, () => NOW);
  a.edit('one'); a.edit('two'); a.edit('three');
  // Names from a hand or from somebody's zip: not a ULID, the last ULID there is, and the last that a clock can give.
  const names = ['by-hand', 'Z'.repeat(26), `7${'Z'.repeat(25)}`];
  [...a.session.state.proposals.values()].forEach((/** @type {any} */ p, i) => { p.fileId = names[i]; });
  await a.files.save();
  for (let i = 0; i < 4; i++) { a.edit(`new ${i}`); await a.files.save(); }
  const ids = [...a.session.state.proposals.values()].map((/** @type {any} */ p) => p.fileId);
  assert.deepEqual(ids.slice(0, 3), names);
  assert.equal(new Set(ids).size, 7);
  assert.deepEqual(ids.slice(3), ids.slice(3).sort());
  const b = on(fs, () => NOW);
  await b.files.open({ project: a.files.projectId });
  assert.deepEqual(b.open(), ['three', 'new 0', 'new 1', 'new 2', 'new 3', 'two', 'one']);
});

test('two sessions that go on after the same proposal give their own files other names', async () => {
  const fs = createMemoryFS(), a = on(fs, () => NOW);
  a.edit('one');
  await a.files.save();
  const names = [];
  for (const why of ['two', 'other two']) {
    // The clock is behind the first one's, so each name is made from it.
    const b = on(fs, () => NOW - 1000);
    await b.files.open({ project: a.files.projectId });
    b.edit(why);
    /** @type {any} */
    const extra = { extraFiles: {}, removeFiles: [] };
    for (const hook of b.files.hooks.beforeSave) await hook(extra);
    names.push(Object.keys(extra.extraFiles).filter((p) => p.startsWith('proposals/')).sort()[1]);
  }
  assert.equal(names[0].slice(0, 20), names[1].slice(0, 20));
  assert.notEqual(names[0], names[1]);
});

test('a held picture of the app and a held skill are not saved with the others', async () => {
  const fs = createMemoryFS(), a = on(fs, () => NOW);
  a.edit('one');
  a.session.holdExport({ format: 'image', why: 'a picture' });
  a.session.holdExport({ kind: 'skill', name: 'mine', why: 'a skill' });
  await a.hold('ufo');
  await a.files.save();
  const saved = await createProjectStore(fs).readFiles({ projectId: a.files.projectId, prefix: 'proposals/' });
  const records = saved.sort().map(([, text]) => JSON.parse(text));
  assert.deepEqual(records.map((r) => r.format ?? r.why), ['one', 'ufo']);
  assert.deepEqual(records.map((r) => r.created), ['2026-12-31T00:00:00Z', '2026-12-31T00:00:00Z']);
});

test('proposals made or closed while a save writes the others', async () => {
  const fs = createMemoryFS(), a = on(fs, () => NOW);
  await a.hold('glyphs');
  for (const why of ['1', '2', '3', '4']) a.edit(why);
  await a.files.save();
  const [first, , third] = [...a.session.state.proposals.values()], [held] = [...a.session.state.exports.values()];
  /** @type {any} */
  const extra = { extraFiles: {}, removeFiles: [] };
  const writing = (async () => { for (const hook of a.files.hooks.beforeSave) await hook(extra); })();
  // The export is written, and the record of the first edit is awaited now.
  assert.equal(Object.keys(extra.extraFiles).filter((p) => p.startsWith('proposals/')).length, 1);
  a.edit('5');
  await a.hold('ufo');
  a.edit('7');
  a.session.tools.commit(third.id, { reject: true });
  a.session.tools.commit(held.id, { reject: true });
  // The first edit's own record is awaited: accepted, it is in the font that the save takes after this.
  a.session.tools.commit(first.id, { byPerson: true });
  await writing;
  const files = Object.entries(extra.extraFiles).filter(([p]) => p.startsWith('proposals/')).sort();
  assert.deepEqual(files.map(([, text]) => JSON.parse(text)).map((r) => r.format ?? r.why), ['2', '4', '5', 'ufo', '7']);
  for (const [path, text] of files) assert.equal(path, `proposals/${JSON.parse(text).id}.json`);
  assert.deepEqual(extra.removeFiles.filter((/** @type {string} */ p) => p.startsWith('proposals/')), [held, first, third].map((p) => `proposals/${p.fileId}.json`));
});

for (const how of ['save', 'saveAs']) test(`${how}: an edit accepted while the proposals are written is in the font that is saved, and no longer a proposal`, async () => {
  const fs = createMemoryFS(), a = on(fs, () => NOW);
  if (how === 'saveAs') await a.files.save(); // the original, which the copy is made from
  a.edit('one'); a.edit('two');
  const [first] = [...a.session.state.proposals.values()];
  // As soon as the first proposal has its name, its record is awaited.
  a.files.hooks.beforeSave.forEach((/** @type {any} */ hook, /** @type {number} */ i, /** @type {any[]} */ all) => {
    all[i] = async (/** @type {any} */ extra) => {
      const had = first.fileId, writing = hook(extra);
      if (!had && first.fileId) a.session.tools.commit(first.id, { byPerson: true });
      await writing;
    };
  });
  await (how === 'save' ? a.files.save() : a.files.saveAs({ familyName: 'Another' }));
  assert.ok(first.fileId);
  const b = on(fs, () => NOW);
  await b.files.open({ project: a.files.projectId });
  assert.deepEqual(b.open(), ['two']);
  for (const s of [a, b]) assert.ok(Object.values(s.session.font.glyphs.n.layers).some((l) => l.width === 701), 'the accepted width');
  assert.equal(b.session.font.familyName, how === 'save' ? 'Stemma Test' : 'Another');
  if (how === 'save') await a.files.save(); // the edit came after the history of the save was taken, so its line comes with the next one
  const [[, history]] = await createProjectStore(fs).readFiles({ projectId: a.files.projectId, prefix: 'history/index.jsonl' });
  assert.equal(history.split('\n').filter((l) => l.includes('"one"')).length, 1, 'one history line for it');
});
