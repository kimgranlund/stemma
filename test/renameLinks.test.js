// A rename and the names that link styles (#1230): which names follow a new family or style name, and what a script or a proposal
// saved before that still gives (src/core/styleMap.js, src/ops/linkNames.js; docs/design/stemma-project-folder.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { replayScript, readScriptHeader, LINKS_MARK, NEWEST_FORMAT } from '../src/agent/scriptFile.js';
import { registry } from '../src/kernel/index.js';
import { runStepsOnFont } from '../src/core/compose.js';
import { defaultMasterOf } from '../src/core/model.js';
import { createMemoryFS } from '../src/store/fs.js';
import { createProjectStore } from '../src/store/store.js';
import { familyFileName } from '../src/store/storeExport.js';
import { compileFonts } from '../src/export/compile.js';
import { compileVariable } from '../src/export/variable.js';
import { readSfnt } from '../src/export/sfnt.js';
import { unzipTree } from '../src/store/zip.js';
import { setup } from './support/files.js';

/** @typedef {{ op: string, args: Record<string, unknown> }} Step */
const family = (/** @type {string} */ familyName, more = {}) => ({ op: 'setFamilyName', args: { familyName, ...more } });
const instance = (/** @type {string} */ id, /** @type {object} */ args) => ({ op: 'setInstance', args: { instance: id, ...args } });
const master = (/** @type {string} */ id, /** @type {object} */ args) => ({ op: 'setMaster', args: { master: id, ...args } });

/** The sample font as a family Lean whose two masters and one instance hold these names. @param {{ light?: object, bold?: object, inst?: any, names?: [string, string] }} held @returns {any} */
function lean({ light = {}, bold = {}, inst, names = ['Light', 'Bold'] } = {}) {
  const font = /** @type {any} */ (createSampleFont());
  font.familyName = 'Lean';
  font.masters = font.masters.slice(0, 2).map((/** @type {any} */ m, /** @type {number} */ i) => ({ ...m, name: names[i], ufo: { ...m.ufo, fontinfo: { ...[light, bold][i] } } }));
  font.designspace = { ...font.designspace, instances: inst ? [{ id: 'inst1', location: { wght: { design: 500 } }, extra: [], attrs: {}, src: '<instance/>', ...inst }] : [] };
  return font;
}
/** @param {any} font @param {Step} step @returns {any} */
const run = (font, step) => runStepsOnFont(registry, font, defaultMasterOf(font).id, [step]);
const link = (/** @type {string | undefined} */ f, /** @type {string | undefined} */ s, more = {}) => ({ ...(f == null ? {} : { styleMapFamilyName: f }), ...(s == null ? {} : { styleMapStyleName: s }), ...more });
const attrs = (/** @type {string | undefined} */ f, /** @type {string | undefined} */ s, /** @type {string | undefined} */ ps = undefined) => ({ ...(f == null ? {} : { stylemapfamilyname: f }), ...(s == null ? {} : { stylemapstylename: s }), ...(ps == null ? {} : { postscriptfontname: ps }) });

test('an instance\'s names follow a new family and a new style where they are made of the old ones', () => {
  /** [what it holds, the step's arguments, what it holds then, how many followed and were kept] @type {[any, any, any, [number, number] | null][]} */
  const rows = [
    // A family. The style-map family that is the family or starts with it follows; another is kept.
    [{ styleName: 'Light', attrs: attrs('Lean Light', 'regular') }, { family: 'Other Sans' }, { attrs: attrs('Other Sans Light', 'regular') }, [1, 0]],
    [{ styleName: 'Bold', attrs: attrs('Lean', 'bold') }, { family: 'Other Sans' }, { attrs: attrs('Other Sans', 'bold') }, [1, 0]],
    [{ styleName: 'Light', attrs: attrs('Sketch Light', 'regular') }, { family: 'Other' }, { attrs: attrs('Sketch Light', 'regular') }, [0, 1]],
    [{ styleName: 'Light', attrs: attrs('Leaner Light', 'regular') }, { family: 'Other' }, { attrs: attrs('Leaner Light', 'regular') }, [0, 1]],
    [{ styleName: 'Semibold', attrs: attrs(undefined, undefined, 'Lean-Semibold') }, { family: 'Other Sans' }, { attrs: attrs(undefined, undefined, 'OtherSans-Semibold') }, [1, 0]],
    [{ styleName: 'Semibold', attrs: attrs(undefined, undefined, 'LeanPro-Semibold') }, { family: 'Other' }, { attrs: attrs(undefined, undefined, 'LeanPro-Semibold') }, [0, 1]],
    [{ styleName: 'Light', familyName: 'Lean', name: 'Lean Light', attrs: attrs('Lean Light', 'regular') }, { family: 'Other' }, { familyName: 'Other', name: 'Other Light', attrs: attrs('Other Light', 'regular') }, [1, 0]],
    [{ styleName: 'Light', name: 'Lean L', attrs: {} }, { family: 'Other' }, { name: 'Lean L', attrs: {} }, null],
    // Another family, which the old one is the start of, is left whole.
    [{ styleName: 'Light', familyName: 'Lean Mono', name: 'Lean Mono Light', attrs: attrs('Lean Mono Light', 'regular', 'LeanMono-Light') }, { family: 'Other' }, { familyName: 'Lean Mono', name: 'Lean Mono Light', attrs: attrs('Lean Mono Light', 'regular', 'LeanMono-Light') }, null],
    [{ styleName: 'Light', attrs: attrs('Lean Light', 'regular') }, { familyName: 'Other' }, { familyName: 'Other', attrs: attrs('Other Light', 'regular') }, [1, 0]],
    // A style, to and from bold and italic.
    [{ styleName: 'Light Italic', attrs: attrs('Lean Light', 'italic', 'Lean-LightItalic') }, { styleName: 'Bold Italic' }, { attrs: attrs('Lean', 'bold italic', 'Lean-BoldItalic') }, [2, 0]],
    [{ styleName: 'Bold', attrs: attrs('Lean', 'bold') }, { styleName: 'Heavy' }, { attrs: attrs('Lean Heavy', 'regular') }, [1, 0]],
    [{ styleName: 'Light', name: 'Lean Light', attrs: attrs('Lean Light', 'regular') }, { styleName: 'Bold' }, { name: 'Lean Bold', attrs: attrs('Lean', 'bold') }, [1, 0]],
    // The style was set by hand: the family alone follows.
    [{ styleName: 'Semibold', attrs: attrs('Lean Semibold', 'bold') }, { styleName: 'Heavy' }, { attrs: attrs('Lean Heavy', 'bold') }, [1, 0]],
    [{ styleName: 'Semibold', attrs: attrs('Lean', 'bold') }, { styleName: 'Heavy' }, { attrs: attrs('Lean', 'bold') }, [0, 1]],
    // The link was chosen: both are kept.
    [{ styleName: 'Cond Light', attrs: attrs('Lean Condensed', 'regular') }, { styleName: 'Cond Thin' }, { attrs: attrs('Lean Condensed', 'regular') }, [0, 1]],
    // Both at once is the family first.
    [{ styleName: 'Light', name: 'Lean Light', attrs: attrs('Lean Light', 'regular', 'Lean-Light') }, { familyName: 'Other Sans', styleName: 'Bold' }, { familyName: 'Other Sans', name: 'Other Sans Bold', attrs: attrs('Other Sans', 'bold', 'OtherSans-Bold') }, [2, 0]],
    // None held, none made; and `links: "keep"` leaves them.
    [{ styleName: 'Light' }, { styleName: 'Bold' }, { attrs: {} }, null],
    [{ styleName: 'Light', attrs: attrs('Lean Light', 'regular') }, { styleName: 'Bold', links: 'keep' }, { attrs: attrs('Lean Light', 'regular') }, null],
  ];
  for (const [inst, { family: to, ...args }, want, said] of rows) {
    const font = lean({ inst }), before = structuredClone(font.designspace.instances[0]);
    const r = run(font, to ? family(to) : instance('inst1', args)), got = r.font.designspace.instances[0], what = JSON.stringify([inst, to ?? args]);
    assert.deepEqual({ familyName: got.familyName, name: got.name, attrs: got.attrs ?? {} }, { familyName: undefined, name: inst.name, ...want }, what);
    const names = r.results[0].linkedNames;
    if (said) assert.deepEqual([names?.followed, names?.kept], said, what);
    assert.deepEqual(font.designspace.instances[0], before, 'the font it ran on is as it was');
    if (JSON.stringify(got.attrs) !== JSON.stringify(before.attrs)) assert.equal(got.src, undefined, 'its source text is written again');
  }
});

const PREF = 'openTypeNamePreferredFamilyName', SUB = 'openTypeNamePreferredSubfamilyName', PS = 'postscriptFontName';

test('a master\'s names follow a new family and a new style, and one that is upright now has none', () => {
  /** [its name, its font info, the step's arguments, its font info then, followed and kept] @type {[string, any, any, any, [number, number] | null][]} */
  const rows = [
    ['Light Italic', link('Lean Light', 'italic', { [PREF]: 'Lean', [SUB]: 'Light Italic', [PS]: 'Lean-LightItalic' }), { family: 'Other Sans' }, link('Other Sans Light', 'italic', { [PREF]: 'Other Sans', [SUB]: 'Light Italic', [PS]: 'OtherSans-LightItalic' }), [3, 0]],
    ['Light Italic', link('Sketch', 'italic', { [PREF]: 'Lean Type', [PS]: 'LLI' }), { family: 'Other' }, link('Sketch', 'italic', { [PREF]: 'Lean Type', [PS]: 'LLI' }), [0, 3]],
    ['Light', { familyName: 'Lean Mono', ...link('Lean Mono Light', 'regular') }, { family: 'Other' }, { familyName: 'Lean Mono', ...link('Lean Mono Light', 'regular') }, null],
    ['Light Italic', link('Lean Light', 'italic', { [SUB]: 'Light Italic', [PS]: 'Lean-LightItalic' }), { name: 'Bold Italic' }, link('Lean', 'bold italic', { [SUB]: 'Bold Italic', [PS]: 'Lean-BoldItalic' }), [3, 0]],
    ['Light Italic', link('Lean Light', 'italic', { [SUB]: 'Thin Slanted' }), { name: 'Thin Italic' }, link('Lean Thin', 'italic', { [SUB]: 'Thin Slanted' }), [1, 1]],
    // Italic by its angle, as an import reads it; and upright by both, which holds none.
    ['Light', link('Lean Light', 'italic', { italicAngle: -9 }), { name: 'Bold' }, link('Lean', 'bold italic', { italicAngle: -9 }), [1, 0]],
    ['Light Italic', link('Lean Light', 'italic'), { name: 'Light' }, {}, [1, 0]],
    ['Bold Italic', link('Lean', 'bold italic'), { name: 'Heavy' }, {}, [1, 0]],
    ['Light Italic', link('Lean Condensed', 'italic'), { name: 'Light' }, link('Lean Condensed', 'italic'), [0, 1]],
    ['Light', {}, { name: 'Light Italic' }, {}, null],
    ['Light Italic', link('Lean Light', 'italic'), { name: 'Bold Italic', links: 'keep' }, link('Lean Light', 'italic'), null],
  ];
  for (const [name, light, { family: to, ...args }, want, said] of rows) {
    const font = lean({ light, names: [name, 'Black'] }), what = JSON.stringify([name, light, to ?? args]);
    const r = run(font, to ? family(to) : master(font.masters[0].id, args)), names = r.results[0].linkedNames;
    assert.deepEqual(r.font.masters[0].ufo.fontinfo, want, what);
    assert.deepEqual(names ? [names.followed, names.kept] : null, said, what);
  }
});

test('a new master that starts as a copy has the names of its own style, or none where its donor\'s were chosen', () => {
  /** [the donor's name, its font info, the new name, what the new master holds] @type {[string, any, string, any][]} */
  const rows = [
    ['Light Italic', link('Lean Light', 'italic', { [PREF]: 'Lean', [SUB]: 'Light Italic', [PS]: 'Lean-LightItalic' }), 'Medium Italic', link('Lean Medium', 'italic', { [PREF]: 'Lean', [SUB]: 'Medium Italic', [PS]: 'Lean-MediumItalic' })],
    ['Light Italic', link('Lean Light', 'italic'), 'Medium', {}],
    ['Light Italic', link('Lean Condensed', 'italic', { [SUB]: 'Thin', [PS]: 'LLI', copyright: 'Kim' }), 'Medium Italic', { copyright: 'Kim' }],
    ['Light', {}, 'Medium', {}],
  ];
  for (const [name, light, to, want] of rows) {
    const font = lean({ light, names: [name, 'Black'] }), add = (more = {}) => run(font, { op: 'addMaster', args: { name: to, location: { wght: 500 }, from: font.masters[0].id, ...more } }).font.masters;
    const had = add({ links: 'keep' }).find((/** @type {any} */ m) => m.name === to), got = add().find((/** @type {any} */ m) => m.name === to);
    assert.deepEqual([got.ufo.fontinfo, had.ufo.fontinfo], [want, light], JSON.stringify([name, to]));
  }
});

/** The names a font holds, by ID. @param {Uint8Array} bytes @returns {Record<number, string>} */
function namesOf(bytes) {
  const b = /** @type {Uint8Array} */ (readSfnt(bytes).tables.get('name')), v = new DataView(b.buffer, b.byteOffset, b.byteLength), at = v.getUint16(4);
  /** @type {Record<number, string>} */
  const out = {};
  for (let i = 0; i < v.getUint16(2); i++) {
    const r = 6 + i * 12;
    if (v.getUint16(r) !== 3) continue;
    out[v.getUint16(r + 6)] = new TextDecoder('utf-16be').decode(b.subarray(at + v.getUint16(r + 10), at + v.getUint16(r + 10) + v.getUint16(r + 8)));
  }
  return out;
}
const IDS = [1, 2, 4, 6, 16, 17];
const idsOf = (/** @type {Uint8Array} */ bytes) => { const n = namesOf(bytes); return IDS.map((i) => n[i]); };

/** An italic of two masters and one instance as a .glyphs file. */
const italicFile = `{\n.appVersion = "3343";\n.formatVersion = 3;\naxes = ({name = Weight; tag = wght;});\nfamilyName = Lean;\nunitsPerEm = 1000;\nmetrics = ({type = ascender;},{type = "italic angle";},{type = descender;});
instances = ({axesValues = (115); isItalic = 1; name = "Semibold Italic";});
fontMaster = (${['Light Italic', 'Bold Italic'].map((name, i) => `{axesValues = (${30 + i * 170}); id = ${'ab'[i]}; metricValues = ({pos = 800;},{pos = 9;},{pos = -200;}); name = "${name}";}`).join(',')});
glyphs = ({glyphname = l; unicode = 108; layers = (${['a', 'b'].map((id, i) => `{layerId = ${id}; width = ${200 + i * 60}; shapes = ({closed = 1; nodes = ((60,0,l),(${120 + i * 40},0,l),(${220 + i * 40},700,l),(160,700,l));});}`).join(',')});});\n}`;
const opened = async () => (await createProjectStore(createMemoryFS()).importGlyphs({ bytes: new TextEncoder().encode(italicFile), fileName: 'Lean.glyphs' })).font;
const built = async (/** @type {any} */ font) => (await compileFonts(font, { format: 'ttf', now: Date.UTC(2026, 11, 28) })).fonts;

test('every name of the fonts of a .glyphs italic is new after a rename', async () => {
  const font = await opened(), at = (/** @type {any[]} */ fonts, /** @type {string} */ style) => idsOf(fonts.find((f) => f.target.styleName === style).bytes);
  const before = await built(font);
  assert.deepEqual(at(before, 'Semibold Italic'), ['Lean Semibold', 'Italic', 'Lean Semibold Italic', 'Lean-SemiboldItalic', 'Lean', 'Semibold Italic']);
  assert.deepEqual(at(before, 'Light Italic'), ['Lean Light', 'Italic', 'Lean Light Italic', 'Lean-LightItalic', 'Lean', 'Light Italic']);
  const inst = font.designspace.instances[0].id, dark = font.masters.find((/** @type {any} */ m) => m.name === 'Light Italic').id;
  let to = run(font, family('Other Sans')).font;
  to = run(to, instance(inst, { styleName: 'Heavy Italic' })).font;
  to = run(to, master(dark, { name: 'Thin Italic' })).font;
  const after = await built(to);
  assert.deepEqual(at(after, 'Heavy Italic'), ['Other Sans Heavy', 'Italic', 'Other Sans Heavy Italic', 'OtherSans-HeavyItalic', 'Other Sans', 'Heavy Italic']);
  assert.deepEqual(at(after, 'Thin Italic'), ['Other Sans Thin', 'Italic', 'Other Sans Thin Italic', 'OtherSans-ThinItalic', 'Other Sans', 'Thin Italic']);
  const vf = compileVariable(to, { now: Date.UTC(2026, 11, 28) });
  const said = namesOf((await vf).font.bytes);
  assert.ok(!Object.values(said).some((n) => /Lean|Light/.test(n)), JSON.stringify(said));
  assert.deepEqual(IDS.map((i) => said[i]), ['Other Sans Thin', 'Italic', 'Other Sans Thin Italic', 'OtherSans-ThinItalic', 'Other Sans', 'Thin Italic']);
  // Without the names that follow, the static fonts are still of the old family there.
  const kept = await compileFonts(run(font, family('Other Sans', { links: 'keep' })).font, { format: 'ttf', now: Date.UTC(2026, 11, 28) });
  assert.equal(at(kept.fonts, 'Semibold Italic')[0], 'Lean Semibold');
  const linkNotes = (/** @type {string[]} */ notes) => notes.filter((n) => n.includes('the name that links styles'));
  assert.deepEqual(linkNotes(kept.notes), ['Light Italic, Bold Italic, Semibold Italic: the name that links styles is "Lean Light", "Lean", "Lean Semibold", which does not start with the family\'s, "Other Sans". If it is left over from a rename, rename the family back to the old name and then to the new one again.']);
  assert.deepEqual(linkNotes((await compileFonts(to, { format: 'ttf' })).notes), [], 'nothing is said of fonts whose names agree');
  // And what the line advises mends it.
  const back = run(run(run(font, family('Other Sans', { links: 'keep' })).font, family('Lean', { links: 'keep' })).font, family('Other Sans')).font;
  assert.equal(at(await built(back), 'Semibold Italic')[0], 'Other Sans Semibold');
});

test('a preferred family, a preferred style and a PostScript name reach the font as the rename leaves them', async () => {
  for (const [made, want] of /** @type {[any, any[]][]} */ ([
    [{ [PREF]: 'Lean', [SUB]: 'Light Italic', [PS]: 'Lean-LightItalic' }, ['Other Sans Thin', 'Italic', 'Other Sans Thin Italic', 'OtherSans-ThinItalic', 'Other Sans', 'Thin Italic']],
    [{ [PREF]: 'Lean Type', [SUB]: 'Fine Italic', [PS]: 'LLI' }, ['Other Sans Thin', 'Italic', 'Lean Type Fine Italic', 'LLI', 'Lean Type', 'Fine Italic']],
  ])) {
    const font = await opened(), light = font.masters.find((/** @type {any} */ m) => m.name === 'Light Italic');
    Object.assign(light.ufo.fontinfo, made);
    const to = run(run(font, family('Other Sans')).font, master(light.id, { name: 'Thin Italic' })).font;
    const { fonts } = await compileFonts(to, { format: 'ttf', only: light.id, now: Date.UTC(2026, 11, 28) });
    assert.deepEqual(idsOf(/** @type {any} */ (fonts[0]).bytes), want);
    const said = namesOf((await compileVariable(to, { now: Date.UTC(2026, 11, 28) })).font.bytes);
    assert.deepEqual(IDS.map((i) => said[i]), want, 'the variable font');
    // An instance holds a PostScript name of its own, and no preferred names.
    const semi = structuredClone(font.designspace.instances[0]);
    font.designspace.instances[0].attrs = { ...semi.attrs, postscriptfontname: made[PS] === 'LLI' ? 'LSI' : 'Lean-SemiboldItalic' };
    const heavy = run(run(font, family('Other Sans')).font, instance(semi.id, { styleName: 'Heavy Italic' })).font;
    const one = (await compileFonts(heavy, { format: 'ttf', only: 'Heavy Italic', now: Date.UTC(2026, 11, 28) })).fonts[0];
    assert.deepEqual(idsOf(/** @type {any} */ (one).bytes), ['Other Sans Heavy', 'Italic', 'Other Sans Heavy Italic', made[PS] === 'LLI' ? 'LSI' : 'OtherSans-HeavyItalic', 'Other Sans', 'Heavy Italic']);
  }
});

test('a name set again to what it is, and a family given to a font with none, change no other name', () => {
  const font = lean({ light: link('Lean Light', 'regular', { [SUB]: 'Light Display' }), names: ['Light', 'Black'] }), before = structuredClone(font.masters[0].ufo.fontinfo);
  const same = run(font, master(font.masters[0].id, { name: 'Light', metrics: { xHeight: 510 } }));
  assert.deepEqual([same.font.masters[0].ufo.fontinfo, same.font.masters[0].metrics.xHeight], [before, 510]);
  assert.deepEqual(run(font, family('Lean')).font.masters[0].ufo.fontinfo, before);
  // The instance of a font with no family takes the first one it is given, as it always did.
  const bare = lean({ inst: { styleName: 'Semibold', attrs: attrs('Quite Another', 'regular') } });
  delete bare.familyName;
  for (const links of ['follow', 'keep']) {
    const [i] = run(bare, family('New Sans', { links })).font.designspace.instances;
    assert.deepEqual([i.familyName, i.src, i.attrs.stylemapfamilyname], ['New Sans', undefined, 'Quite Another'], links);
  }
  // No old family, so none of a master's names is made of it: they stay as the file has them.
  const linked = lean({ light: HELD.light, names: HELD.names }), info = structuredClone(linked.masters[0].ufo.fontinfo);
  for (const none of [undefined, '']) assert.deepEqual(run({ ...linked, familyName: none }, family('New Sans')).font.masters[0].ufo.fontinfo, info);
  // An instance that Stemma does not read is left as the file has it.
  const odd = lean({ inst: { ...HELD.inst, unsupported: 'a location of its own' } });
  assert.deepEqual(run(odd, family('Other Sans')).font.designspace.instances, odd.designspace.instances);
});

test('a project opened from its files keeps these names in its UFOs after a rename, and one with none gets none', async () => {
  const rootFS = createMemoryFS(), t = setup({ rootFS });
  t.session.state.font = lean({ light: HELD.light, names: HELD.names });
  await t.run('save');
  const a = setup({ rootFS }), { id } = (await a.run('projects'))[0];
  await a.run(`open ${id}`);
  await a.run(`edit ${step(family('Other Sans'))}`);
  await a.run('save');
  const b = setup({ rootFS });
  await b.run(`open ${id}`);
  const infos = b.session.font.masters.map((/** @type {any} */ m) => m.ufo.fontinfo), has = (/** @type {any} */ i) => [i.styleMapFamilyName, i.styleMapStyleName, i[PREF], i[PS]];
  assert.deepEqual(infos.map(has), [['Other Sans Light', 'italic', 'Other Sans', 'OtherSans-LightItalic'], [undefined, undefined, undefined, undefined]]);
});

test('a .glyphs export of a renamed font opens with the names it had', async () => {
  const store = createProjectStore(createMemoryFS()), r = await store.importGlyphs({ bytes: new TextEncoder().encode(italicFile), fileName: 'Lean.glyphs' });
  const linksOf = (/** @type {any} */ f) => [...f.masters.map((/** @type {any} */ m) => [m.name, m.ufo.fontinfo.styleMapFamilyName, m.ufo.fontinfo.styleMapStyleName]), ...f.designspace.instances.map((/** @type {any} */ i) => [i.styleName, i.attrs.stylemapfamilyname, i.attrs.stylemapstylename])];
  const trip = async (/** @type {any} */ font) => {
    await store.save({ font, projectId: r.projectId, now: Date.UTC(2026, 11, 28) });
    const { bytes } = await store.exportFile({ projectId: r.projectId, format: 'glyphs' });
    return linksOf((await createProjectStore(createMemoryFS()).importGlyphs({ bytes, fileName: 'Other.glyphs' })).font);
  };
  const to = run(run(r.font, family('Other Sans')).font, instance(r.font.designspace.instances[0].id, { styleName: 'Heavy Italic' })).font;
  assert.deepEqual(linksOf(to), [['Light Italic', 'Other Sans Light', 'italic'], ['Bold Italic', 'Other Sans', 'bold italic'], ['Heavy Italic', 'Other Sans Heavy', 'italic']]);
  assert.deepEqual(await trip(to), linksOf(to));
  // A master's link that was chosen by hand is not in the file, which has no place for it that Stemma writes.
  const chosen = structuredClone(to);
  chosen.masters[0].ufo.fontinfo.styleMapFamilyName = 'Quite Another';
  assert.deepEqual(await trip(chosen), linksOf(to));
});

test('the font info of a variable font follows the family, and one of another family is left whole', () => {
  const dict = (/** @type {Record<string, string>} */ o) => `<dict>${Object.entries(o).map(([k, v]) => `<key>${k}</key><string>${v}</string>`).join('')}</dict>`;
  const own = { familyName: 'Lean', styleName: 'Bold', styleMapFamilyName: 'Lean', postscriptFontName: 'Lean-Bold', trademark: 'Lean' }, mono = { familyName: 'Lean Mono', postscriptFontName: 'LeanMono-Light', styleMapFamilyName: 'Lean Light' };
  const xml = (/** @type {any} */ a, /** @type {any} */ b) => [`<lib><dict><key>other</key><dict><key>postscriptFontName</key><string>Lean-Light</string></dict><key>public.fontInfo</key>${a}</dict></lib>`, `<variable-fonts><variable-font name="M"><lib><dict><key>public.fontInfo</key>${b}</dict></lib></variable-font></variable-fonts>`];
  const font = lean();
  font.designspace.extra = xml(dict(own), dict(mono));
  const got = run(font, family('R & D')).font.designspace.extra;
  assert.deepEqual(got, xml(dict({ ...own, familyName: 'R &amp; D', styleMapFamilyName: 'R &amp; D', postscriptFontName: 'R&amp;D-Bold' }), dict(mono)));
  assert.deepEqual(run(font, family('R & D', { links: 'keep' })).font.designspace.extra, font.designspace.extra);
  // One that names no family is of the default master's, and what does not change is not written again.
  const other = lean({ light: { familyName: 'Lean Mono' }, bold: { familyName: 'Lean Mono' } });
  other.designspace.extra = xml(dict({ styleMapFamilyName: 'Lean Mono' }), dict(mono)).slice(0, 1);
  assert.equal(run(other, family('Other')).font.designspace, other.designspace);
});

/** @param {any} [font] @returns {any} */
const fresh = (font = lean(HELD)) => createSession({ font, glyph: 'n' });
const HELD = { light: link('Lean Light', 'italic', { [PREF]: 'Lean', [PS]: 'Lean-LightItalic' }), names: /** @type {[string, string]} */ (['Light Italic', 'Black']), inst: { styleName: 'Semibold', attrs: attrs('Lean Semibold', 'regular', 'Lean-Semibold') } };
/** No style-map name: a preferred family and a PostScript name. */
const NO_LINK = { light: { [PREF]: 'Lean', [PS]: 'Lean-LightItalic' }, names: HELD.names };
/** @param {any} s @param {...string} lines */
const lines = async (s, ...lines) => { let r; for (const l of lines) r = await runCommand(s, l); return r; };
/** The whole font but its count of edits, the glyph ids, which are random, and an instance's source text, which is written again from the rest. @param {any} s */
const held = (s) => { const { rev: _rev, ...font } = structuredClone(s.font); for (const i of font.designspace?.instances ?? []) delete i.src; for (const g of Object.values(font.glyphs)) delete g.id; return { ...font, instances: font.designspace?.instances }; };
const step = (/** @type {Step} */ st, why = 'Named') => `[${JSON.stringify(st)}] -- ${why}`;

/** Each: the font, and what is done in it. */
const SCRIPTS = /** @type {Record<string, [any, (s: any) => Promise<any>]>} */ ({
  'a family, applied': [HELD, (s) => lines(s, `edit ${step(family('Other Sans'))}`)],
  'a style, applied': [HELD, (s) => lines(s, `edit ${step(instance('inst1', { styleName: 'Bold' }))}`, `edit ${step(master(s.font.masters[0].id, { name: 'Bold Italic' }))}`)],
  'held, and accepted after another edit': [HELD, (s) => lines(s, `propose ${step(family('Other Sans'))}`, 'edit setWidth width=655 --glyph o -- Wider', 'accept')],
  'held before a new style that changes what follows': [HELD, (s) => lines(s, `propose ${step(family('Other Sans'))}`, `edit ${step(instance('inst1', { styleName: 'Bold' }))}`, 'accept')],
  'a font that holds no style-map name': [NO_LINK, (s) => lines(s, `edit ${step(family('Other Sans'))}`)],
  'a new master': [HELD, (s) => lines(s, `edit ${step({ op: 'addMaster', args: { name: 'Medium Italic', location: { wght: 500 }, from: s.font.masters[0].id } })}`)],
  'both, with an undo and a redo': [HELD, (s) => lines(s, `edit ${step(family('Other Sans'))}`, `edit ${step(instance('inst1', { styleName: 'Bold' }))}`, 'undo', 'undo', 'redo')],
  'one that keeps them, by its own word': [HELD, (s) => lines(s, `edit ${step(instance('inst1', { styleName: 'Heavy' }))}`, `edit ${step(family('Other Sans', { links: 'keep' }))}`)],
});
/** @param {string} text @param {any} font */
const replay = async (text, font) => { const to = fresh(font), { failures } = await replayScript(text, { registry, run: (line, o) => runCommand(to, line, o) }); assert.deepEqual(failures, []); return to; };
/** What the same acts gave before names followed: every step says so. @param {string} text */
const asBefore = (text) => text.replaceAll(`${LINKS_MARK}\n`, '').replace(/^# stemma-script \d+/, '# stemma-script 3');

for (const [name, [font, act]] of Object.entries(SCRIPTS)) test(`a script replays to the names it gave, saved now or before: ${name}`, async () => {
  const s = fresh(lean(font));
  await act(s);
  const { text, committed } = await s.scriptFile();
  assert.equal(readScriptHeader(text)?.format, NEWEST_FORMAT);
  assert.ok(text.includes(`${LINKS_MARK}\n`));
  for (const t of [text, committed]) {
    const to = await replay(t, lean(font));
    assert.deepEqual(held(to), held(s));
    assert.deepEqual(held(await replay((await to.scriptFile()).text, lean(font))), held(s), 'saved again');
    const before = held(to);
    await lines(to, 'undo');
    assert.notDeepEqual(held(to), before);
    await lines(to, 'redo');
    assert.deepEqual(held(to), before, 'after an undo and a redo');
  }
  // As an older Stemma wrote it, without the line. What it gave is what the operations give when each is told to keep them.
  const old = fresh(lean(font)), edit = old.tools.edit;
  old.tools.edit = (/** @type {any} */ steps, /** @type {any} */ o) => edit(steps.map((/** @type {any} */ st) => (st.args.links || !/^(setFamilyName|setInstance|setMaster|addMaster)$/.test(st.op) ? st : { ...st, args: { ...st.args, links: 'keep' } })), o);
  await act(old);
  assert.notDeepEqual(held(old), held(s), 'the two readings differ');
  const from = await replay(asBefore(text), lean(font));
  assert.deepEqual(held(from), held(old));
  await lines(from, 'undo', 'redo');
  assert.deepEqual(held(from), held(old), 'after an undo and a redo');
  const again = (await from.scriptFile()).text;
  assert.deepEqual(held(await replay(again, lean(font))), held(old), 'and saved again');
});

test('a rename proposed while no name could follow has the line, and reaches the ones an undo brings back', async () => {
  const act = (/** @type {any} */ s) => lines(s, `edit ${step({ op: 'deleteInstance', args: { instance: 'inst1' } })}`, `propose ${step(family('Other Sans'))}`, 'undo', 'accept');
  const only = { inst: { styleName: 'Semibold', attrs: attrs('Lean Semibold', 'regular') } };
  const s = fresh(lean(only));
  await act(s);
  assert.deepEqual(s.font.designspace.instances[0].attrs, attrs('Other Sans Semibold', 'regular'));
  const { text } = await s.scriptFile();
  assert.equal(text.split(`${LINKS_MARK}\n`).length, 2, 'the held rename alone, and not its accept');
  assert.deepEqual(held(await replay(text, lean(only))), held(s));
  assert.deepEqual(held(await replay(asBefore(text), lean(only))).instances[0].attrs, attrs('Lean Semibold', 'regular'));
});

test('the line stands for its own act alone: not after a comment, for a plan, or for a proposal that is opened again', async () => {
  const rename = `edit ${step(family('Other Sans'))}`, linkOf = (/** @type {any} */ s) => s.font.designspace.instances[0].attrs.stylemapfamilyname;
  assert.equal(linkOf(await replay(`# stemma-script 11\n${LINKS_MARK}\n${rename}\n`, lean(HELD))), 'Other Sans Semibold');
  assert.equal(linkOf(await replay(`# stemma-script 11\n${LINKS_MARK}\n# failed (person) undo\n${rename}\n`, lean(HELD))), 'Lean Semibold', 'a comment between ends it');
  assert.equal(linkOf(await replay(`# stemma-script 11\n${LINKS_MARK}\nmetrics n\n${rename}\n`, lean(HELD))), 'Lean Semibold', 'a line that changes nothing ends it too');
  assert.equal(linkOf(await replay(`# stemma-script 3\nedit ${step(family('Other Sans', { links: 'follow' }))}\n`, lean(HELD))), 'Other Sans Semibold', 'a step that says so itself');
  const s = fresh();
  s.tools.edit([family('Other Sans')], { plan: true });
  await lines(s, 'edit setWidth width=655 --glyph o -- Wider');
  assert.ok(!(await s.scriptFile()).text.includes(LINKS_MARK), 'a plan runs nothing');
  const rootFS = createMemoryFS(), t = setup({ rootFS });
  t.session.tools.edit([family('Other Sans')], { propose: true });
  await t.run('save');
  // By the open command, and as the page and the stemma program open one, with no command: the line would then stand before the next act of the canvas.
  for (const byCommand of [true, false]) {
    const next = setup({ rootFS }), { id } = (await next.run('projects'))[0];
    if (byCommand) await next.run(`open ${id}`); else await next.files.open({ project: id });
    assert.equal(next.session.state.proposals.size, 1);
    await next.session.act('edit', { steps: [{ op: 'setWidth', args: { width: 655 } }], why: 'Wider' });
    const { text } = await next.session.scriptFile();
    assert.ok(text.includes('setWidth') && !text.includes(LINKS_MARK), text);
  }
});

test('a held rename is refused where a master name that would follow changed meanwhile, as any field the proposal did not show', async () => {
  const s = fresh();
  await lines(s, `propose ${step(family('Other Sans'))}`, `edit ${step(master(s.font.masters[0].id, { name: 'Bold Italic' }))}`);
  await assert.rejects(runCommand(s, 'accept'), /is stale: .*styleMapFamilyName.* changed since it was proposed/);
});

/** Save, change the saved proposals, and open again. @param {any} t @param {any} rootFS @param {(record: any) => any} change */
async function reopen(t, rootFS, change) {
  await t.run('save');
  for (const [p, b] of [...rootFS.files]) if (/\/proposals\/[^/]+\.json$/.test(p)) rootFS.files.set(p, new TextEncoder().encode(JSON.stringify(change(JSON.parse(new TextDecoder().decode(b))))));
  const next = setup({ rootFS });
  return { t: next, opened: await next.run(`open ${(await next.run('projects'))[0].id}`) };
}

test('a saved proposal follows when it says so, and one from before leaves the old names and says that', async () => {
  for (const [what, change, follows] of /** @type {[string, (r: any) => any, boolean][]} */ ([
    ['saved now', (r) => { assert.equal(r.links, 'follow'); return r; }, true],
    ['saved before', ({ links: _links, ...r }) => r, false],
    ['saved before, with no font of its own', ({ links: _links, on: _on, ...r }) => r, false],
  ])) {
    const rootFS = createMemoryFS();
    let { run: go, session } = setup({ rootFS });
    /** @type {any} */
    let t = { run: go, session };
    session.state.font = lean({ ...HELD, inst: { ...HELD.inst, src: undefined } });
    session.tools.edit([family('Other Sans')], { propose: true });
    let r = await reopen(t, rootFS, change);
    // Opened twice, so what it says of itself is in the record it is written back as.
    r = await reopen(r.t, rootFS, (x) => x);
    t = r.t;
    const note = r.opened.proposals[0].note ?? '';
    assert.equal(/other names made of the old one, such as those that link styles, keep it; propose the rename again/.test(note), !follows, `${what}: ${note}`);
    await t.run('edit setWidth width=655 --glyph o -- Wider');
    const waiting = held(t.session);
    await t.run('accept');
    const font = t.session.font;
    assert.equal(font.familyName, 'Other Sans');
    assert.equal(font.designspace.instances[0].attrs.stylemapfamilyname, follows ? 'Other Sans Semibold' : 'Lean Semibold', what);
    assert.equal(font.masters.find((/** @type {any} */ m) => m.name === 'Light Italic').ufo.fontinfo.styleMapFamilyName, follows ? 'Other Sans Light' : 'Lean Light', what);
    // Through an undo and a redo, by the whole font.
    const landed = held(t.session);
    await t.run('undo');
    assert.deepEqual(held(t.session), waiting, `${what}: undone`);
    await t.run('redo');
    assert.deepEqual(held(t.session), landed, `${what}: redone`);
  }
  const rootFS = createMemoryFS(), t = setup({ rootFS });
  t.session.tools.edit([{ op: 'setWidth', args: { width: 600 } }], { propose: true });
  await reopen(t, rootFS, (r) => { assert.ok(!('links' in r), 'another proposal has no such line'); return r; });
});

test('save --as gives the copy its names, and the zip of its fonts is named after the family', async () => {
  const store = createProjectStore(createMemoryFS());
  const r = await store.importGlyphs({ bytes: new TextEncoder().encode(italicFile), fileName: 'Lean.glyphs' });
  const zipOf = async (/** @type {any} */ font, options = {}) => {
    const saved = await store.save({ font, projectId: r.projectId, now: Date.UTC(2026, 11, 28) });
    const out = await store.exportFile({ projectId: saved.projectId, format: 'ttf', options }), folders = new Set([...(await unzipTree(out.bytes)).keys()].map((f) => f.split('/')[0]));
    assert.deepEqual([...folders], [out.fileName.replace('.zip', '')], 'the folder in it');
    return out.fileName;
  };
  const font = (await store.load({ projectId: r.projectId })).font;
  assert.equal(await zipOf(font), 'Lean-Italic-ttf.zip');
  assert.equal(await zipOf(run(font, family('Other Sans')).font), 'OtherSans-Italic-ttf.zip');
  assert.equal(await zipOf(run(font, family('Other Sans Italic')).font), 'OtherSansItalic-ttf.zip', 'a family that says it says it once');
  assert.equal(await zipOf(run(font, family('Шрифт')).font), 'Lean-Italic-ttf.zip', 'the project\'s name');
  const rootFS = createMemoryFS(), t = setup({ rootFS });
  t.session.state.font = lean({ ...HELD, inst: { ...HELD.inst, src: undefined } });
  await t.run('save');
  await t.run('save --as "Other Sans"');
  assert.deepEqual([t.session.font.designspace.instances[0].attrs.stylemapfamilyname, t.session.font.familyName], ['Other Sans Semibold', 'Other Sans']);
});

test('a family\'s name as a file can have it', () => {
  assert.deepEqual(['Other Sans', 'Été Display', 'R & D', 'A/B: "C"?', '..Dots..', 'Ærø', 'Шрифт', '★★★', '★ Star', 'Straße', 'Nr. 5', 'Type: One', 'Sans.', 'Sans №5'].map(familyFileName), ['OtherSans', 'EteDisplay', 'R&D', 'ABC', 'Dots', null, null, null, 'Star', null, 'Nr.5', 'TypeOne', 'Sans', 'SansNo5']);
});
