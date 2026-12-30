// A master whose id is a word every JavaScript object has, which versions to 0.4.1 gave one called constructor (#1277): it gets
// another as its file is read, and what the project kept under the old id (checkpoints, proposals, originals/) is read by the same rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMemoryFS } from '../src/store/fs.js';
import { checkpointWithOwnIds, lostMasters, ownIdAmong, ownIdIn, ownIdOf, ownMasterId, ownRecord, projectWithOwnIds, recordAsBefore, sharedIdInProposal } from '../src/store/masterIds.js';
import { defaultMasterOf } from '../src/core/model.js';
import { registry } from '../src/kernel/index.js';
import { setup } from './support/files.js';
import { PLIST, richFont } from './support/problemKinds.js';
import { lostItems } from '../src/store/lostItems.js';
import { readGlyphs } from '../src/store/glyphsApp/readGlyphs.js';

const OLD = 'constructor', NEW = 'constructor**';
/** A font with the id in place of a master's, wherever the font has it. @param {any} font @param {string} id @returns {any} */
const withId = (font, id) => JSON.parse(JSON.stringify(font).replaceAll(`"${id}"`, `"${OLD}"`));
/** What of a font names a master. @param {any} f */
const drawn = (f) => JSON.parse(JSON.stringify([
  f.masters.map((/** @type {any} */ m) => [m.id, m.name, m.location, m.kerning]), defaultMasterOf(f).id, f.designspace.instances.map((/** @type {any} */ i) => [i.id, i.styleName, i.linkedMaster]), f.designspace.intermediates?.map((/** @type {any} */ im) => [im.id, im.master]),
  Object.values(f.glyphs).map((g) => [g.name, g.layers, g.intermediates, g.smartLayers, g.skeleton]), f.settings?.font?.system ?? null,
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
    const { rootFS, font } = await older(id, [`system set stem=80 --master ${richFont().masters.find((/** @type {any} */ m) => m.id === id)?.name}`, 'draw H -- H', 'save', 'checkpoint one']);
    const then = renamed(drawn(font));
    assert.ok(JSON.stringify(then).includes(NEW) && !JSON.stringify(then).includes(`"${OLD}"`));
    const first = await opened(rootFS);
    assert.deepEqual(drawn(first.session.font), then, id);
    await first.run('edit setWidth width=655 --glyph n -- Wide');
    assert.deepEqual((await first.run('system redraw H --plan')).unchanged, ['H'], 'as it was drawn');
    for (const gone of id === 'm-bold' ? ['nn', 'H'] : ['nn']) await first.run(`edit deleteGlyph glyph=${gone} -- Gone`);
    await first.run('save');
    // The font's part has smart layers in Light alone: a save under the old id listed an empty folder for them in the other master, and this one lists none.
    assert.deepEqual(read(rootFS, /\/originals\/.*\.json$/).flatMap(([, text]) => JSON.parse(text).files.map((/** @type {any} */ x) => x.file)), id === 'm-light' ? [] : EMPTY(id), `${id}: the save says it lost nothing else`);
    assert.ok(read(rootFS, /lib\.plist$/).every(([, text]) => !text.includes(`<string>${OLD}</string>`)));
    // The files have the new id now, and the checkpoint the old one.
    const { session, run, out } = await opened(rootFS);
    assert.deepEqual(out.problems, []);
    assert.equal(session.font.glyphs.n.layers['m-light']?.width ?? session.font.glyphs.n.layers[NEW].width, 655);
    const back = await run('restore one');
    assert.deepEqual([back.applied, back.notes, back.changed, back.created], [true, [], ['n'], id === 'm-bold' ? ['nn', 'H'] : ['nn']]);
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
  for (const rec of [{ master: OLD }, { master: `${OLD}~i1` }, { base: { g: { [OLD]: 'h' } } }, { on: { glyphs: { g: { layers: { [OLD]: {} } } } } }, { on: { glyphs: { g: { layers: {}, smartLayers: { [OLD]: [] } } } } }, { on: { masters: [{ id: OLD }] } }, { on: { kerning: [{ id: OLD }] } }, { steps: [{ op: 'setDerivedStyle', args: { target: OLD } }] }]) assert.equal(sharedIdInProposal(rec), OLD, JSON.stringify(rec));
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

test('each place of a checkpoint that names a master follows (#1277)', () => {
  const c = { name: 'one', masters: ['m-light', OLD], defaultMaster: OLD, glyphs: { g1: { name: 'n', masters: { 'm-light': 'a', [OLD]: 'b' }, intermediates: { i1: { master: OLD, object: 'c' } }, smartLayers: { [OLD]: ['d'] } } } };
  assert.deepEqual(checkpointWithOwnIds(c, ownMasterId), renamed(c));
  const plain = { ...c, masters: ['m-light'], defaultMaster: 'm-light' };
  assert.equal(checkpointWithOwnIds(plain, ownMasterId), plain);
  const project = { masters: [{ id: OLD }], defaultMaster: OLD, designspace: null };
  assert.deepEqual(projectWithOwnIds(project, ownMasterId), renamed(project));
  assert.throws(() => checkpointWithOwnIds({ name: 'one', masters: [OLD, `${NEW}2`], glyphs: {} }, ownIdIn([OLD, `${NEW}2`], [])), /restore: one has two masters whose ids cannot be told apart .*Restore another checkpoint/);
  const spaced = { ...project, designspace: { axes: [], instances: [{ id: OLD, linkedMaster: OLD }, { id: 'inst2' }], intermediates: [{ id: 'i1', master: OLD }] } };
  assert.deepEqual(projectWithOwnIds(spaced, ownMasterId).designspace, { axes: [], instances: [{ id: OLD, linkedMaster: NEW }, { id: 'inst2' }], intermediates: [{ id: 'i1', master: NEW }] });
});

test('where the files have both ids, each master, link and value stays with its own (#1277)', async () => {
  const font = withId(richFont(), 'm-bold'), text = JSON.stringify(font).replaceAll('"m-medium"', JSON.stringify(NEW));
  const both = JSON.parse(text);
  both.defaultMaster = OLD;
  both.masters[2].location = { wght: 300 }; // where Light is, so the lib names the default
  both.designspace.instances = [{ id: 'inst1', styleName: 'A', linkedMaster: NEW, design: { wght: 500 } }, { id: 'inst2', styleName: 'B', linkedMaster: OLD, design: { wght: 300 } }];
  const rootFS = createMemoryFS(), made = setup({ rootFS, font: both });
  for (const line of ['system set stem=80 --master Medium', 'system set stem=120 --master Bold', 'draw H -- H', 'save', 'checkpoint one']) await made.run(line);
  for (const _ of [1, 2]) {
    const { session, run } = await opened(rootFS), { font: f } = session, named = (/** @type {string} */ id) => f.masters.find((/** @type {any} */ m) => m.id === id)?.name;
    assert.deepEqual(f.masters.map((/** @type {any} */ m) => [m.name, m.id]), [['Light', 'm-light'], ['Medium', NEW], ['Bold', `${NEW}2`]]);
    assert.deepEqual([f.defaultMaster, Object.keys(f.glyphs.H.skeleton.values).map(named).sort()], [`${NEW}2`, ['Bold', 'Light', 'Medium']]);
    assert.deepEqual((await run('system redraw H --plan')).unchanged, ['H']);
    assert.deepEqual(f.designspace.instances.map((/** @type {any} */ i) => named(i.linkedMaster)), ['Medium', 'Bold']);
    assert.deepEqual(Object.entries(f.settings.font.system.masters).map(([id, v]) => [named(id), Object.values(/** @type {any} */ (v))[0].stem]).sort(), [['Bold', 120], ['Medium', 80]]);
    await run('edit setWidth width=655 --glyph n -- Wide');
    const asIt = JSON.stringify([f.settings.font.system, f.glyphs.H.skeleton]), back = await run('restore one');
    assert.deepEqual([back.changed, JSON.stringify([session.font.settings.font.system, session.font.glyphs.H.skeleton])], [['n'], asIt]);
    assert.equal((await run('restore one')).unchanged, true);
    await run('edit setWidth width=655 --glyph n -- Wide');
    await run('save');
  }
  assert.deepEqual(read(rootFS, /\/originals\/.*\.json$/).filter(([, x]) => !/smart\.1/.test(x)), []);
});

test('a checkpoint with both ids tells them apart by itself, also where one master is gone (#1277)', async () => {
  const both = JSON.parse(JSON.stringify(withId(richFont(), 'm-bold')).replaceAll('"m-medium"', JSON.stringify(NEW)));
  const rootFS = createMemoryFS(), made = setup({ rootFS, font: both });
  for (const line of ['system set stem=80 --master Medium', 'system set stem=120 --master Bold', 'draw H -- H', 'save', 'checkpoint one']) await made.run(line);
  const { session, run } = await opened(rootFS);
  await run('export ttf');
  assert.deepEqual((await run(`sample compare --text n --target ${OLD}`)).target, (await run(`sample compare --text n --target ${NEW}2`)).target);
  await run('edit deleteMaster master=Bold -- Gone');
  await run('edit deleteGlyph glyph=H -- Gone');
  await run('restore one');
  assert.deepEqual((await run('system redraw H --plan')).unchanged, ['H']);
  assert.deepEqual(session.font.masters.map((/** @type {any} */ m) => [m.name, m.id]), [['Light', 'm-light'], ['Medium', NEW], ['Bold', `${NEW}2`]]);
});

test('a file from before that comes back beside the new ones is read as it was (#1277)', async () => {
  const { rootFS } = await older('m-medium', ['system set stem=80 --master Medium', 'draw H -- H', 'save'], true), was = new Map(rootFS.files);
  const first = await opened(rootFS), then = drawn(first.session.font), widths = Object.fromEntries(Object.values(first.session.font.glyphs.v.layers).map((/** @type {any} */ l) => [l.masterId, l.width]));
  await first.run('edit setWidth width=655 --glyph v -- Wide');
  await first.run('save');
  const back = [/settings\/font\.json$/, /Medium\.ufo\/glyphs\/H_\.glif$/, /StemmaTest\.designspace$/, /Medium\.ufo\/lib\.plist$/];
  for (const path of back) {
    const fs = createMemoryFS([...rootFS.files].map(([p, bytes]) => [p, path.test(p) ? was.get(p) ?? bytes : bytes]));
    assert.ok(read(fs, path)[0][1].includes(OLD) && !read(fs, path)[0][1].includes(NEW), String(path));
    const { session } = await opened(fs);
    assert.equal(session.font.glyphs.v.layers['m-light'].width, 655);
    for (const l of Object.values(session.font.glyphs.v.layers)) l.width = widths[l.masterId];
    assert.deepEqual(drawn(session.font), then, String(path));
  }
});

test('the rule: two stars, and **2 for one beside a master that has them already (#1277)', () => {
  const own = (/** @type {string[]} */ ids, id = OLD) => ownIdAmong(ids)(id);
  assert.deepEqual([own([]), own([OLD]), own([NEW]), own([NEW, `${NEW}*`]), own([OLD, NEW]), own([NEW, `${NEW}2`]), own([OLD, NEW], 'm-light')], [NEW, NEW, NEW, NEW, `${NEW}2`, `${NEW}2`, 'm-light']);
  assert.deepEqual([ownIdIn([OLD], [NEW])(OLD), ownIdIn([OLD, NEW], [NEW])(OLD), ownIdIn([OLD], [NEW, `${NEW}2`])(OLD)], [NEW, `${NEW}2`, `${NEW}2`]);
});

test('each part of a drawn letter can name a master the font lacks, and an id stays where the new one is nobody\'s (#1277)', () => {
  const said = (/** @type {object} */ skeleton) => lostMasters({ defaultMaster: 'm', masters: [{ id: 'm', name: 'M' }], glyphs: { H: { name: 'H', skeleton } } }, undefined, 'T.designspace').flatMap((p) => p.places?.map((x) => x.at.at(-1)));
  assert.deepEqual([said({ values: { [NEW]: {}, m: {}, gone: {} } }), said({ drawn: { [OLD]: 'h' } }), said({ copied: [`${NEW}2`, 'm'] }), said({ values: { m: {} } })], [[NEW], [OLD], [`${NEW}2`], []]);
  assert.doesNotMatch(lostMasters({ defaultMaster: 'm', masters: [{ id: 'm', name: 'M' }], glyphs: {} }, { inst1: OLD }, 'T.designspace')[0].fix ?? '', /settings/);
  assert.deepEqual([ownIdOf(ownMasterId, ['m'])(OLD), ownIdOf(ownMasterId, [NEW])(OLD)], [OLD, NEW]);
});

test('two masters whose files have the same such id get two (#1277)', async () => {
  const { rootFS } = await older('m-bold', ['save']);
  const [[light, text]] = read(rootFS, /Light\.ufo\/lib\.plist$/);
  await rootFS.write(light, text.replace('<string>m-light</string>', `<string>${OLD}</string>`));
  const { session: { font } } = await opened(rootFS);
  assert.deepEqual([font.masters.map((/** @type {any} */ m) => m.id), Object.keys(font.glyphs.n.layers).length], [[NEW, 'm-medium', `${NEW}*`], 3]);
});

/** The stem a master has in the spec. @param {any} f @param {string} name */
const stemOf = (f, name) => { const of = f.settings.font.system.masters?.[f.masters.find((/** @type {any} */ m) => m.name === name).id]; return of && Object.values(of)[0].stem; };
const LOST = /The files keep something for a master whose id no master has now: stem values of the system spec, the record of the drawn H, the link of an instance\. .* it may be meant for /;

test('what an older file leaves for a master that no id tells is kept and said, not lost in silence (#1277)', async () => {
  // Two masters with one id: a save gives the second a star more, and its older lib.plist says no more than the first one's did.
  const { rootFS } = await older('m-bold', ['save']), light = /Light\.ufo\/lib\.plist$/;
  const [[path, text]] = read(rootFS, light);
  await rootFS.write(path, text.replace('<string>m-light</string>', `<string>${OLD}</string>`));
  const [[bold, before]] = read(rootFS, /Bold\.ufo\/lib\.plist$/), first = await opened(rootFS);
  for (const line of ['system set stem=120 --master Bold', 'draw H -- H', 'edit setInstance instance=Linked linkedMaster=Bold -- Follow', 'save']) await first.run(line);
  await rootFS.write(bold, before);
  const again = await opened(rootFS);
  assert.match(again.out.problems.map((/** @type {any} */ p) => p.problem).join('\n'), new RegExp(`${LOST.source}Light or Bold$`, 'm'));
  assert.match(again.out.problems.map((/** @type {any} */ p) => p.fix).join('\n'), /until system\.masters\.constructor\*\*\* is taken out of settings\/font\.json\./);
  const lost = `${NEW}*`, { font } = again.session;
  assert.ok(font.settings.font.system.masters[lost] && font.glyphs.H.skeleton.values[lost], 'the files keep it');
  assert.ok((await again.run('triage')).listedOnly.some((/** @type {any} */ x) => x.kind === 'left-out' && x.count >= 3));
  await again.run('edit setWidth width=655 --glyph n -- Wide');
  await again.run('save');
  assert.match((await opened(rootFS)).out.problems.map((/** @type {any} */ p) => p.problem).join('\n'), /stem values of the system spec, the record of the drawn H\./);
});

test('with one of two such masters deleted, an older file of the other is said, and an older spec takes nothing over (#1277)', async () => {
  const both = JSON.parse(JSON.stringify(withId(richFont(), 'm-bold')).replaceAll('"m-medium"', JSON.stringify(NEW)));
  both.designspace.instances = [{ id: 'inst1', styleName: 'A', linkedMaster: OLD, design: { wght: 700 } }];
  const rootFS = createMemoryFS(), made = setup({ rootFS, font: both });
  for (const line of ['system set stem=120 --master Bold', 'system set stem=80 --master Medium', 'draw H -- H', 'save']) await made.run(line);
  const was = new Map(rootFS.files), first = await opened(rootFS);
  await first.run('edit deleteMaster master=Medium -- Gone');
  await first.run('save');
  const withOld = (/** @type {RegExp} */ path) => createMemoryFS([...rootFS.files].map(([p, bytes]) => [p, path.test(p) ? was.get(p) ?? bytes : bytes]));
  const lib = await opened(withOld(/Bold\.ufo\/lib\.plist$/));
  assert.match(lib.out.problems.map((/** @type {any} */ p) => p.problem).join('\n'), new RegExp(`${LOST.source}Bold$`, 'm'));
  // The other one deleted: the older spec has a value for both ids, and Medium keeps its own.
  const fs = createMemoryFS([...was]), second = await opened(fs);
  for (const line of ['edit setInstance instance=A linkedMaster=null -- Free', 'edit deleteMaster master=Bold -- Gone', 'save']) await second.run(line);
  await fs.write([...fs.files.keys()].find((p) => /settings\/font\.json$/.test(p)) ?? '', new TextDecoder().decode(was.get([...was.keys()].find((p) => /settings\/font\.json$/.test(p)) ?? '')));
  const spec = await opened(fs);
  assert.equal(stemOf(spec.session.font, 'Medium'), 80);
  assert.match(spec.out.problems.map((/** @type {any} */ p) => p.problem).join('\n'), /stem values of the system spec\./);
});

test('a copied master in a drawn letter follows, a build is compared with its master, and a .glyphs file says which one (#1277)', async () => {
  const rec = { skeleton: { case: 'upper' }, values: { [OLD]: { stem: 1 } }, drawn: { [OLD]: 'h', 'm-light': 'i' }, copied: [OLD, 'm-light'] };
  assert.deepEqual(ownRecord(rec, ownMasterId), renamed(rec));
  assert.deepEqual(recordAsBefore(ownRecord(rec, ownMasterId), [OLD, 'm-light'], ownMasterId), rec);
  const { rootFS } = await older('m-bold', ['save']);
  const { run } = await opened(rootFS);
  await run('export ttf');
  assert.deepEqual((await run(`sample compare --text n --target ${OLD}`)).target, (await run(`sample compare --text n --target ${NEW}`)).target);
  await assert.rejects(run('sample compare --text n --target toString'), /no master or instance with the id toString/);
  const file = `{ familyName = T; unitsPerEm = 1000; fontMaster = ({ id = ${OLD}; ascender = 7OO; }); glyphs = (); }`;
  const two = file.replace(`{ id = ${OLD};`, `{ id = "${NEW}"; }, { id = ${OLD};`);
  assert.ok(JSON.stringify(readGlyphs(two, { fileName: 'T.glyphs' }).report).includes(`"master":"${NEW}2"`));
  assert.ok(JSON.stringify(readGlyphs(file, { fileName: 'T.glyphs' }).report).includes(`"master":"${NEW}"`));
});

test('a save still says what is lost beside an id that changed (#1277)', () => {
  const plist = (/** @type {string} */ ids) => `<?xml version="1.0"?><plist version="1.0"><dict><key>com.stemma.designspace</key><dict><key>links</key><dict>${ids}</dict></dict></dict></plist>`;
  const link = (/** @type {string} */ id, /** @type {string} */ to) => `<key>${id}</key><string>${to}</string>`;
  assert.deepEqual(lostItems('x/lib.plist', plist(link('inst1', OLD)), plist(link('inst1', NEW))), []);
  assert.deepEqual(lostItems('x/lib.plist', plist(link('inst1', OLD)), plist(link('inst1', `${NEW}*`))), []);
  assert.equal(lostItems('x/lib.plist', plist(link('inst1', OLD)), plist(link('inst1', `${OLD}*`))).length, 1);
  assert.equal(lostItems('x/lib.plist', plist(link('inst1', OLD)), plist(link('inst1', 'm-light'))).length, 1);
  assert.equal(lostItems('x/lib.plist', plist(link('inst1', OLD)), plist(link('inst1', 'constructor-1'))).length, 1);
  assert.equal(lostItems('x/lib.plist', plist(link('inst1', OLD)), plist(link('inst2', NEW))).length, 1);
  // The same words where no master is meant.
  assert.equal(lostItems('x/lib.plist', PLIST(link('other', OLD)), PLIST(link('other', NEW))).length, 1);
});

test('restoreProject takes no master with such an id (#1277)', () => {
  const font = /** @type {any} */ (richFont());
  for (const id of [OLD, 'toString', '__proto__']) {
    const masters = font.masters.map((/** @type {any} */ m, /** @type {number} */ i) => (i ? m : { ...m, id }));
    assert.throws(() => registry.apply(font, { op: 'restoreProject', args: { masters } }), new RegExp(`a master's id cannot be ${id}, a word that every JavaScript object has`));
  }
});
