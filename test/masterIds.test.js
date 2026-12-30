// A master whose id is a word every JavaScript object has, which versions to 0.4.1 gave one called constructor (#1277): it gets
// another as its file is read, and what the project kept under the old id (checkpoints, proposals, originals/) is read by the same rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMemoryFS } from '../src/store/fs.js';
import { checkpointWithOwnIds, projectWithOwnIds, sharedIdInProposal } from '../src/store/masterIds.js';
import { defaultMasterOf } from '../src/core/model.js';
import { registry } from '../src/kernel/index.js';
import { setup } from './support/files.js';
import { richFont } from './support/problemKinds.js';

const OLD = 'constructor', NEW = 'constructor**';
/** A font with the id in place of a master's, wherever the font has it. @param {any} font @param {string} id @returns {any} */
const withId = (font, id) => JSON.parse(JSON.stringify(font).replaceAll(`"${id}"`, `"${OLD}"`));
/** What of a font names a master. @param {any} f */
const drawn = (f) => JSON.parse(JSON.stringify([
  f.masters.map((/** @type {any} */ m) => [m.id, m.name, m.location, m.kerning]), defaultMasterOf(f).id, f.designspace.instances.map((/** @type {any} */ i) => [i.id, i.styleName, i.linkedMaster]), f.designspace.intermediates?.map((/** @type {any} */ im) => [im.id, im.master]),
  Object.values(f.glyphs).map((g) => [g.name, g.layers, g.intermediates, g.smartLayers]),
]));
/** @param {string} id */
const EMPTY = (id) => { const ufo = `sources/StemmaTest-${id === 'm-bold' ? 'Bold' : 'Medium'}.ufo`; return [`${ufo}/layercontents.plist`, `${ufo}/glyphs.com.stemma.smart.1/contents.plist`]; };
const renamed = (/** @type {unknown} */ v) => JSON.parse(JSON.stringify(v).replaceAll(`"${OLD}"`, `"${NEW}"`));
const read = (/** @type {any} */ fs, /** @type {RegExp} */ path) => [...fs.files].filter(([p]) => path.test(p)).map(([p, bytes]) => [p, new TextDecoder().decode(bytes)]);

/** The project a version to 0.4.1 left: a save writes the ids of the font it has. @param {string} id the master that has the id @param {string[]} lines @param {boolean} [chosen] whether it is the default, where the master before it stands at the same place */
async function older(id, lines, chosen = false) {
  const font = richFont();
  font.designspace.instances = [{ id: 'inst1', styleName: 'Linked', linkedMaster: id, design: { ...font.masters.find((/** @type {any} */ m) => m.id === id)?.location } }];
  if (chosen) Object.assign(font, { defaultMaster: id }).masters[1].location = { wght: 300 };
  const rootFS = createMemoryFS(), made = setup({ rootFS, font: withId(font, id) });
  for (const line of lines) await made.run(line);
  return { rootFS, font: made.session.font };
}
/** The one project, opened in a new session. @param {any} rootFS */
async function opened(rootFS) {
  const it = setup({ rootFS }), out = await it.run(`open ${(await it.run('projects'))[0].id}`);
  return { ...it, out };
}

test('an open, a save and another open keep what a master with the id constructor has, and an older checkpoint puts it back (#1277)', async () => {
  for (const id of ['m-light', 'm-medium', 'm-bold']) {
    const { rootFS, font } = await older(id, ['save', 'checkpoint one']);
    const then = renamed(drawn(font));
    assert.ok(JSON.stringify(then).includes(NEW) && !JSON.stringify(then).includes(`"${OLD}"`));
    const first = await opened(rootFS);
    assert.deepEqual(drawn(first.session.font), then, id);
    await first.run('edit setWidth width=655 --glyph n -- Wide');
    await first.run('edit deleteGlyph glyph=nn -- Gone');
    await first.run('save');
    // The font's part has smart layers in Light alone: a save under the old id listed an empty folder for them in the other master, and this one lists none.
    assert.deepEqual(read(rootFS, /\/originals\/.*\.json$/).flatMap(([, text]) => JSON.parse(text).files.map((/** @type {any} */ x) => x.file)), id === 'm-light' ? [] : EMPTY(id), `${id}: the save says it lost nothing else`);
    assert.ok(read(rootFS, /lib\.plist$/).every(([, text]) => !text.includes(`<string>${OLD}</string>`)));
    // The files have the new id now, and the checkpoint the old one.
    const { session, run, out } = await opened(rootFS);
    assert.deepEqual(out.problems, []);
    assert.equal(session.font.glyphs.n.layers['m-light']?.width ?? session.font.glyphs.n.layers[NEW].width, 655);
    const back = await run('restore one');
    assert.deepEqual([back.applied, back.notes], [true, []]);
    assert.deepEqual(drawn(session.font), then, `${id}: restored`);
    assert.equal((await run('restore one')).unchanged, true);
    // A derived italic, which such an id refused.
    const { name } = session.font.masters.find((/** @type {any} */ m) => m.id === NEW) ?? {};
    await run(`derive set ${name} --angle 9`);
    assert.deepEqual(Object.keys(session.font.settings.font.derivedStyles), [NEW]);
  }
});

test('the default master that a save named by such an id is the default still, also where the axis has no default to read (#1277)', async () => {
  const { rootFS } = await older('m-medium', ['save', 'checkpoint one'], true);
  const [[, text]] = read(rootFS, /sources\/StemmaTest\.designspace$/);
  assert.match(text, /<key>defaultMaster<\/key>\s*<string>constructor<\/string>/);
  const { session, run } = await opened(rootFS);
  assert.deepEqual([session.font.defaultMaster, session.font.designspace.instances[0].linkedMaster], [NEW, NEW]);
  await run('edit setWidth width=655 --glyph n -- Wide');
  await run('save');
  assert.deepEqual([(await run('restore one')).applied, session.font.defaultMaster], [true, NEW]);
  // Its place is the default where the axis has none that can be read, and no file holds the id of a glyph.
  const { rootFS: other } = await older('m-medium', ['save'], true);
  for (const [glif, was] of read(other, /\.glif$/)) await other.write(glif, was.replace(/<key>com\.stemma\.glyphId<\/key>\s*<string>[^<]*<\/string>/, ''));
  const [[file, whole]] = read(other, /sources\/StemmaTest\.designspace$/);
  await other.write(file, whole.replace('default="300"', 'default="3OO"').replace(/(Medium\.ufo"[^]*?xvalue=")300/, '$1400'));
  const { session: { font }, out } = await opened(other);
  assert.match(out.problems[0].problem, /is now 400, the place of Medium, the default master/);
  assert.deepEqual([font.designspace.axes[0].default, font.defaultMaster, font.masters.map((/** @type {any} */ m) => m.location.wght)], [400, NEW, [300, 400, 700]]);
});

test('a glyph without a layer in that master no longer stops a save, a checkpoint, an export or a look (#1277)', async () => {
  const { rootFS } = await older('m-medium', ['save']);
  const { session, run } = await opened(rootFS);
  const { [NEW]: _, ...layers } = session.font.glyphs.n.layers;
  session.font.glyphs.n.layers = layers;
  for (const line of ['checkpoint two', 'save --as Other', 'export glyphs', 'find "* / all >> node"', 'landmarks n', 'metrics n']) await run(line);
  await run('edit addMaster name=Fourth copy=outlines from=Medium location.wght=900 -- Fourth');
  assert.ok(session.font.masters.some((/** @type {any} */ m) => m.name === 'Fourth'));
});

test('a saved proposal that names a master by such an id stays on disk, and says to make the change again (#1277)', async () => {
  const lines = ['save', 'edit setWidth width=700 --glyph o --master Light --propose -- Mine', 'edit setKerningPair first=n second=o value=-40 masters=all --propose -- Pairs', 'save'];
  const { rootFS } = await older('m-bold', lines);
  const files = read(rootFS, /\/proposals\//);
  assert.equal(files.length, 2);
  for (const again of [1, 2]) {
    const { session, run, out } = await opened(rootFS);
    assert.equal(session.state.proposals.size, 0);
    assert.deepEqual(out.problems.map((/** @type {any} */ p) => [p.problem.replace(/"(Mine|Pairs)"/, 'P'), p.fix]), files.map(() => [
      'the saved proposal P no longer applies: it names a master by the id constructor, which every JavaScript object has, and that master has another id now. Make the change again', 'It is left on disk; delete the file to drop it.',
    ]));
    await run(`edit setWidth width=${600 + again} --glyph v -- V`);
    await run('save');
    assert.deepEqual(read(rootFS, /\/proposals\//), files);
  }
  // Each place that names one is enough, and a name that only looks so is not.
  for (const rec of [{ master: OLD }, { master: `${OLD}~i1` }, { base: { g: { [OLD]: 'h' } } }, { on: { glyphs: { g: { layers: { [OLD]: {} } } } } }, { on: { glyphs: { g: { layers: {}, smartLayers: { [OLD]: [] } } } } }, { on: { masters: [{ id: OLD }] } }, { on: { kerning: [{ id: OLD }] } }]) assert.equal(sharedIdInProposal(rec), OLD, JSON.stringify(rec));
  assert.equal(sharedIdInProposal({ master: NEW, base: { [OLD]: { 'm-light': 'h' } }, steps: [{ op: 'setWidth', glyph: OLD }] }), undefined);
});

test('a record of originals/ made under the old id tells of the same places (#1277)', async () => {
  const { rootFS } = await older('m-bold', ['edit setKerningPair first=n second=o value=-40 masters=all -- Pairs', 'save']);
  const [[path, text]] = read(rootFS, /Bold\.ufo\/kerning\.plist$/);
  await rootFS.write(path, text.replace(/<(integer|real)>[^<]*</, '<string>much</string><!--').replace(/<!--\/(integer|real)>/, ''));
  const first = await opened(rootFS);
  await first.run('edit setWidth width=655 --glyph n -- Wide');
  await first.run('save');
  const now = await (await opened(rootFS)).run('triage');
  assert.equal(now.places.length > 0, true);
  const [[record, held]] = read(rootFS, /\/originals\/.*\.json$/);
  assert.ok(held.includes(`"${NEW}"`));
  await rootFS.write(record, held.replaceAll(`"${NEW}"`, `"${OLD}"`));
  assert.deepEqual(await (await opened(rootFS)).run('triage'), now);
});

test('a checkpoint that holds the old id and the new cannot be told apart (#1277)', () => {
  const c = { name: 'one', masters: ['m-light', OLD], defaultMaster: OLD, glyphs: { g1: { name: 'n', masters: { 'm-light': 'a', [OLD]: 'b' }, intermediates: { i1: { master: OLD, object: 'c' } }, smartLayers: { [OLD]: ['d'] } } } };
  assert.deepEqual(checkpointWithOwnIds(c), renamed(c));
  const plain = { ...c, masters: ['m-light'], defaultMaster: 'm-light' };
  assert.equal(checkpointWithOwnIds(plain), plain);
  assert.throws(() => checkpointWithOwnIds({ ...c, masters: [OLD, NEW] }), { message: 'restore: one has two masters whose ids cannot be told apart (constructor), so none of it was put back' });
  const project = { masters: [{ id: OLD }], defaultMaster: OLD, designspace: null };
  assert.deepEqual(projectWithOwnIds(project), renamed(project));
  const spaced = { ...project, designspace: { axes: [], instances: [{ id: OLD, linkedMaster: OLD }, { id: 'inst2' }], intermediates: [{ id: 'i1', master: OLD }] } };
  assert.deepEqual(projectWithOwnIds(spaced).designspace, { axes: [], instances: [{ id: OLD, linkedMaster: NEW }, { id: 'inst2' }], intermediates: [{ id: 'i1', master: NEW }] });
});

test('restoreProject takes no master with such an id (#1277)', () => {
  const font = /** @type {any} */ (richFont());
  for (const id of [OLD, 'toString', '__proto__']) {
    const masters = font.masters.map((/** @type {any} */ m, /** @type {number} */ i) => (i ? m : { ...m, id }));
    assert.throws(() => registry.apply(font, { op: 'restoreProject', args: { masters } }), new RegExp(`a master's id cannot be ${id}, a word that every JavaScript object has`));
  }
});
