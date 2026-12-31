// A change to the open font while Save as makes the copy (#1342): the copy lacks it and would take its place, so there is no copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryFS } from '../src/store/fs.js';
import { runCommand } from '../src/agent/cli.js';
import { setup } from './support/files.js';

const width = (/** @type {any} */ s) => s.font.glyphs.n.layers['m-light'].width;
const set = (/** @type {any} */ s, /** @type {number} */ to, /** @type {object} */ how = { by: 'person' }) => s.tools.edit([{ op: 'setWidth', args: { width: to } }], { glyph: 'n', ...how });
const projects = async (/** @type {any} */ files) => (await files.list()).map((/** @type {any} */ p) => p.name);

/** What a person or an agent does meanwhile, on a font with one open proposal, and what is to be there afterwards. @type {Record<string, { act: (s: any, first: any) => unknown, after: [number, number] }>} */
const ACTS = {
  'an edit': { act: (s) => set(s, 701), after: [701, 1] },
  'an accept': { act: (s, first) => s.tools.commit(first.id, { byPerson: true }), after: [650, 0] },
  'an undo': { act: (s) => runCommand(s, 'undo', { by: 'person' }), after: [560, 1] },
  'a proposal': { act: (s) => set(s, 720, { propose: true, why: 'later' }), after: [610, 2] },
  'a rejected proposal': { act: (s, first) => runCommand(s, `reject ${first.id}`, { by: 'person' }), after: [610, 0] },
  'a proposal in place of a rejected one': { act: (s, first) => { runCommand(s, `reject ${first.id}`, { by: 'person' }); set(s, 720, { propose: true, why: 'later' }); }, after: [610, 1] },
};
for (const [name, { act, after }] of Object.entries(ACTS)) for (const at of ['save', 'load', 'after the hooks']) for (const before of [true, false]) {
  test(`${name} while the copy is made (${at}, ${before ? 'of a saved project' : 'of a font never saved'}) stays in the open font, and there is no copy`, async () => {
    const { store, session, files, rootFS } = setup({ rootFS: createMemoryFS() });
    set(session, 610);
    set(session, 650, { propose: true, why: 'first' });
    if (before) await files.save();
    const was = files.projectId, list = await projects(files), [first] = session.state.proposals.values();
    let done = false;
    const once = () => { if (!done) { done = true; act(session, first); } };
    if (at === 'after the hooks') files.hooks.beforeSave.push(async () => { once(); });
    else {
      const real = store[at].bind(store);
      store[at] = async (/** @type {any} */ req) => { const r = await real(req); once(); return r; };
    }
    const copy = files.saveAs({ familyName: 'Another' });
    // Before the font is written an edit still goes into the copy; the proposals are written by then.
    if (at === 'after the hooks' && (name === 'an edit' || name === 'an undo')) { await copy; assert.deepEqual([session.font.familyName, width(session)], ['Another', after[0]]); return; }
    await assert.rejects(copy, /^Error: Stemma Test changed while the copy was being made, so no copy was kept\. The change is in the open font\. Save it as Another again\.$/);
    assert.ok(done);
    assert.deepEqual([session.font.familyName, files.projectId, width(session), session.state.proposals.size], ['Stemma Test', was, ...after]);
    assert.deepEqual(await projects(files), list, 'no project is left behind');
    assert.ok([...rootFS.files.keys()].some((p) => p.startsWith('trash/')), 'the copy is in the trash');
    // Again, with nothing in between: the change is in the copy.
    await files.saveAs({ familyName: 'Another' });
    assert.deepEqual([session.font.familyName, width(session), session.state.proposals.size], ['Another', ...after]);
  });
}
