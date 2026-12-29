// What stands in for a number of a designspace that is none, and what is kept (src/store/designspaceNumbers.js, #917).
// The places of the lines are in test/problemPlaces.test.js, and what a save then does in test/savedAsRead.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { readSources, writeSources } from '../src/store/ufo.js';
import { createSession } from '../src/agent/session.js';
import { compileVariable } from '../src/export/variable.js';
import { readRules } from '../src/formats/designspace.js';
import { defaultMasterOf } from '../src/core/model.js';
import { runCommand } from '../src/agent/cli.js';
import { mastersModel, axisFormArgs, axisMapText } from '../src/ui/panels/masters.js';

/** The sample font read from its files, with its designspace changed, and the designspace a save would write. @param {(text: string) => string} change */
function reread(change) {
  const { files, designspace } = writeSources(createSampleFont(), 'S');
  const before = files.get(designspace), after = change(before);
  assert.notEqual(after, before);
  files.set(designspace, after);
  const { font, report } = readSources(files, designspace);
  return { font, problems: report.problems, said: report.problems.map((p) => p.problem), saved: writeSources(font, 'S').files.get(designspace) };
}
/** @param {any} font */
const limits = ({ designspace: { axes: [a] } }) => [a.minimum, a.default, a.maximum];

/** Light, Medium and Bold, with an id and axes on n, which only the default master's file holds. */
const FAMILY = (() => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  s.tools.edit([{ op: 'addMaster', args: { name: 'Medium', location: { wght: 500 }, copy: 'interpolate' } }, { op: 'addIntermediate', args: { glyph: 'n', master: 'Light', location: { wght: 400 } } }], { why: 'Test' });
  const font = structuredClone(s.font);
  Object.assign(font.glyphs.n, { id: 'gN', axes: [{ name: 'Fat', min: 0, max: 100 }] });
  return font;
})();
const NAMES = /** @type {Record<string, string>} */ ({ L: 'Light', M: 'Medium', B: 'Bold' });
/** The family's files with its sources listed in an order (LMB) and its designspace changed. @param {string} order @param {(text: string) => string} change */
function family(order, change) {
  const { files, designspace } = writeSources(FAMILY, 'S');
  const text = files.get(designspace), all = text.match(/ *<source [^]*?<\/source>\n/g);
  const listed = [...order].map((k) => all.find((/** @type {string} */ x) => x.includes(`stylename="${NAMES[k]}"`)));
  const sorted = text.replace(all.slice(0, 3).join(''), listed.join('')), after = change(sorted);
  assert.notEqual(after, sorted);
  files.set(designspace, after);
  return { files, designspace };
}
/** @param {string} name @param {string} dimension what stands for a master's */
const place = (name, dimension) => (/** @type {string} */ t) => t.replace(new RegExp(`(stylename="${name}">\\s*<location>\\s*)<dimension [^>]*/>`), `$1${dimension}`);
const at = (/** @type {string} */ v) => `<dimension name="Weight" xvalue="${v}"/>`;
const MAP = '<map input="100" output="300"/><map input="400" output="500"/><map input="900" output="700"/>';
const axis = (/** @type {string} */ attrs, inner = '') => (/** @type {string} */ t) => t.replace(/<axis [^>]*\/>/, `<axis tag="wght" name="Weight" ${attrs}>${inner}</axis>`);
const FULL = 'minimum="100" maximum="900" default="100"';

test('open, save, open, save: the default master, the glyphs\' ids and their axes stay, whatever number is none', () => {
  // The default master is Light in each, by its place or, where the numbers do not tell, by the id in its file (#946).
  /** @type {[string, string, (text: string) => string][]} */
  const rows = [
    ...['7OO', '', 'NaN', '1e999'].flatMap((v) => /** @type {[string, string, any][]} */ ([
      ['BML', 'm-light', place('Bold', at(v))], ['MBL', 'm-light', place('Medium', at(v))], ['LMB', 'm-light', place('Light', at(v))], ['BML', 'm-light', place('Light', at(v))],
    ])),
    ['BML', 'm-light', place('Bold', '<dimension name="Weight"/>')],
    // One on no axis is no place at the default, whoever is listed first (#1266).
    ...['<dimension xvalue="700"/>', '<dimension name="Wieght" xvalue="700"/>'].map((d) => /** @type {[string, string, any]} */ (['BML', 'm-light', place('Bold', d)])),
    ['BML', 'm-light', place('Bold', `${at('650')}${at('7OO')}`)],
    ['BML', 'm-light', (t) => axis(FULL, MAP)(place('Light', at('3OO'))(t))], // with a map the default stays 300, where Light is put
    ['MLB', 'm-light', (t) => t.replace('default="300"', 'default="5OO"')],
    ['LMB', 'm-light', (t) => t.replace(' default="300"', '')],
    ['MLB', 'm-light', axis('minimum="100" maximum="900" default="4OO"', MAP.replace('"700"', '"800"'))],
    ['LMB', 'm-light', axis('minimum="100" maximum="900" default="1OO"', MAP)], // past the last point is that point, where Bold is
    ...['1OO', '4OO', '9OO'].map((v) => /** @type {[string, string, any]} */ (['LMB', 'm-light', axis(FULL, MAP.replace(v.replace(/O/g, '0'), v))])),
    ['LMB', 'm-light', (t) => t.replace('maximum="700"', 'maximum="7OO"')],
    ['LMB', 'm-light', (t) => t.replace('xvalue="400"', 'xvalue="4OO"')],
    // A dimension with no value was read as 0, and of two for one axis the last counts.
    ['BML', 'm-light', (t) => axis('minimum="0" maximum="700" default="0"')(place('Light', '<dimension name="Weight"/>')(t))],
    ['BML', 'm-light', (t) => place('Bold', `${at('300')}${at('700')}`)(place('Light', `${at('500')}${at('300')}`)(t))],
    // A save rounds a place to six decimals, which puts this one at the default too.
    ['MLB', 'm-light', place('Medium', at('300.0000004'))],
  ];
  for (const [k, [order, want, change]] of rows.entries()) {
    let { files, designspace } = family(order, change);
    for (const round of [1, 2, 3, 4]) {
      const { font } = readSources(files, designspace);
      assert.deepEqual([font.defaultMaster, font.glyphs.n.id, font.glyphs.n.axes?.length], [want, 'gN', 1], `row ${k + 1}, open ${round}`);
      ({ files, designspace } = writeSources(font, 'S'));
    }
  }
});

/** Files with no glyph's id, but n's in the files of these masters. @param {{ files: any, designspace: string }} saved @param {string[]} [into] */
function idsOnly({ files, designspace }, into = []) {
  const row = '<key>com.stemma.glyphId</key><string>gN</string>';
  let had = 0;
  for (const [p, text] of files) if (p.endsWith('.glif')) files.set(p, text.replace(/\s*<key>com\.stemma\.glyphId<\/key>\s*<string>[^<]*<\/string>/, () => { had++; return ''; }));
  assert.ok(had > 1);
  for (const m of into) {
    const path = [...files.keys()].find((p) => p.includes(`-${m}.ufo/glyphs/n.glif`)) ?? '', was = files.get(path);
    files.set(path, was.includes('<lib>') ? was.replace(/<lib>\s*<dict>/, `$&${row}`) : was.replace('</glyph>', `<lib><dict>${row}</dict></lib></glyph>`));
  }
  return { files, designspace };
}
const BY_IDS = 'the numbers do not tell which master is the default, so it is Light, whose files hold the ids of the glyphs. To take another, make it the default in the Masters pane';

test('where the numbers do not tell the default master, the one whose files hold the glyphs\' ids is it, and an open says so (#946)', () => {
  const open = (/** @type {{ files: any, designspace: string }} */ { files, designspace }) => { const { font, report } = readSources(files, designspace); return { font, said: report.problems.map((p) => p.problem), byIds: report.problems.filter((p) => p.problem === BY_IDS), saved: writeSources(font, 'S') }; };
  // An axis's default is none, and Bold is at the last point of the map, where it falls.
  const none = axis('minimum="100" maximum="900" default="1OO"', MAP), s = open(family('LMB', none));
  assert.deepEqual([s.font.defaultMaster, limits(s.font), s.byIds], ['m-light', [100, 100, 900], [{ file: 'S/StemmaTest.designspace', problem: BY_IDS, fix: 'A save keeps it the default.', places: [{ kind: 'changed', file: 'S/StemmaTest.designspace', at: ['sources', 'source', 'place', '1'], used: 'm-light' }] }]]);
  assert.match(s.said[0], /its default was 1OO, .*and is now 100, the place of Light, the default master\./);
  const again = open(s.saved);
  assert.deepEqual([again.font.defaultMaster, again.said, limits(again.font)], ['m-light', [], [100, 100, 900]]);
  // No master is at the default, and none has a bad place.
  const off = open(family('BML', limit('default', '350')));
  assert.deepEqual([off.font.defaultMaster, off.font.glyphs.n.id, off.said], ['m-light', 'gN', [BY_IDS]]);
  // With a bad map the step says to set the map first, as the others do.
  assert.ok(open(family('LMB', axis('minimum="100" maximum="900" default="1OO"', MAP.replace('"400"', '"4OO"')))).said.includes(`${BY_IDS}, after the map is set again there`));

  // The ids say nothing: the first master is taken, as before, where two others have them, or none does.
  for (const into of [['Medium', 'Light'], []]) {
    const { files, designspace } = idsOnly(family('BML', limit('default', '350')), into);
    const two = open({ files, designspace });
    assert.deepEqual([two.font.defaultMaster, two.byIds], ['m-bold', []], `${into}`);
  }
  // Nor is it said where the one taken has them.
  for (const into of [['Bold', 'Light'], ['Bold']]) {
    const own = open(idsOnly(family('BML', limit('default', '350')), into));
    assert.deepEqual([own.font.defaultMaster, own.said.filter((x) => /do not tell/.test(x))], ['m-bold', []], `${into}`);
  }
});

test('a default master that does not draw every glyph is found by its ids too, with two numbers that are none (#946)', () => {
  // Light draws no v, whose id is then in the file of another master.
  const sparse = (/** @type {string} */ order, /** @type {(t: string) => string} */ change) => {
    const font = structuredClone(FAMILY);
    delete font.glyphs.v.layers['m-light'];
    font.glyphs.v.id = 'gV';
    const { files, designspace } = writeSources(font, 'S'), text = files.get(designspace), all = text.match(/ *<source [^]*?<\/source>\n/g).slice(0, 3);
    const listed = [...order].map((k) => all.find((/** @type {string} */ x) => x.includes(`stylename="${NAMES[k]}"`)));
    assert.ok([...files].some(([p, x]) => /-(Medium|Bold)\.ufo\/glyphs\/v\.glif$/.test(p) && x.includes('gV')));
    files.set(designspace, change(text.replace(all.join(''), listed.join(''))));
    return { files, designspace };
  };
  for (const order of ['LMB', 'BML', 'MLB']) for (const dflt of [limit('default', '350'), limit('default', '3OO'), limit('default')]) for (const bad of ['Light', 'Medium', 'Bold', '']) {
    let { files, designspace } = sparse(order, (t) => dflt(bad ? place(bad, at('5OO'))(t) : t));
    for (const round of [1, 2, 3]) {
      const { font } = readSources(files, designspace);
      assert.deepEqual([font.defaultMaster, font.glyphs.n.id, font.glyphs.n.axes?.length], ['m-light', 'gN', 1], `${order} ${bad}, open ${round}`);
      ({ files, designspace } = writeSources(font, 'S'));
    }
  }
});

test('ids that do not single out a master leave the first one the default, and only an id with a value counts', () => {
  const off = (/** @type {string} */ order, /** @type {string} */ bad) => family(order, (t) => limit('default', '350')(place(bad, at('5OO'))(t)));
  // Two have the id of one glyph: Medium, whose bad place stands in at the default, is not taken for it.
  assert.equal(readSources(...Object.values(idsOnly(off('BML', 'Medium'), ['Light', 'Medium']))).font.defaultMaster, 'm-bold');
  // Bold draws no n here, so nothing rules it out but that its files hold no id; with one of its own there are two.
  for (const [own, want] of [['', 'm-light'], ['gV', 'Medium']]) {
    const { files, designspace } = idsOnly(family('MBL', limit('default', '350')), ['Light']);
    const path = (/** @type {string} */ end) => [...files.keys()].find((p) => p.includes(`-Bold.ufo/glyphs/${end}`)) ?? '';
    files.set(path('contents.plist'), files.get(path('contents.plist')).replace(/\s*<key>(n|o)<\/key>\s*<string>\1\.glif<\/string>/g, ''));
    if (own) files.set(path('v.glif'), files.get(path('v.glif')).replace(/<lib>[^]*<\/lib>/, '').replace('</glyph>', `<lib><dict><key>com.stemma.glyphId</key><string>${own}</string></dict></lib></glyph>`));
    if (own) for (const [p, x] of files) if (p.endsWith('-Light.ufo/glyphs/contents.plist')) files.set(p, x.replace(/\s*<key>v<\/key>\s*<string>v\.glif<\/string>/, ''));
    assert.equal(readSources(files, designspace).font.defaultMaster, want, own);
  }
  const { files, designspace } = idsOnly(family('BML', limit('default', '350')), ['Light']);
  for (const [p, text] of files) files.set(p, text.replace('<string>gN</string>', '<string></string>'));
  const { font, report } = readSources(files, designspace);
  assert.deepEqual([font.defaultMaster, report.problems.some((p) => p.problem === BY_IDS)], ['m-bold', false]);
});

test('with no ids and an axis\'s default none, the first master is the default at its own place, not the one with no place', () => {
  const { files, designspace } = idsOnly(family('BML', (t) => limit('default', '3OO')(place('Medium', at('5OO'))(t))));
  const { font } = readSources(files, designspace);
  assert.deepEqual([font.defaultMaster, limits(font)[1]], ['m-bold', 700]);
});

test('a master the file\'s lib names by the id it gets, not the one in its UFO, is not said to hold the ids', () => {
  const key = inLib('<key>defaultMaster</key><string>m-bold*</string>');
  const { files, designspace } = family('BML', (t) => key(limit('default', '350')(t.replace(/( *<source [^>]*stylename="Bold"[^]*?<\/source>\n)/, (_, x) => x + x.replace('stylename="Bold"', 'stylename="Twin"').replace('name="Bold"', 'name="Twin"')))));
  const { font, report } = readSources(files, designspace);
  assert.equal(font.defaultMaster, 'm-bold*');
  assert.deepEqual(report.problems.filter((p) => /do not tell/.test(p.problem)), []);
});

test('a file whose numbers tell the default master is taken at its word, whatever the ids say', () => {
  for (const change of [limit('default', '700'), (/** @type {string} */ t) => limit('default', '700')(place('Light', at('3OO'))(t))]) {
    const { files, designspace } = family('LMB', change), { font, report } = readSources(files, designspace);
    assert.deepEqual([font.defaultMaster, report.problems.some((p) => p.problem === BY_IDS)], ['m-bold', false]);
  }
});

test('with no ids to tell, the one master whose bad place stands in at the default is it, so a second save moves nothing', () => {
  for (const [order, change] of /** @type {[string, (t: string) => string][]} */ ([['BML', place('Light', at('3OO'))], ['BML', place('Light', '<dimension name="Weight"/>')], ['BML', place('Light', '<dimension name="Wieght" xvalue="300"/>')], ['BML', (t) => axis(FULL, MAP)(place('Light', at('3OO'))(t))]])) {
    let { files, designspace } = idsOnly(family(order, change));
    const { font: first } = readSources(files, designspace), want = limits(first);
    for (const round of [1, 2, 3]) {
      const { font, report } = readSources(files, designspace);
      assert.deepEqual([font.defaultMaster, limits(font), report.problems.length], ['m-light', want, round === 1 ? 1 : 0], `open ${round}`);
      ({ files, designspace } = writeSources(font, 'S'));
    }
  }
  // Two such say nothing, and the first is taken.
  const { files, designspace } = idsOnly(family('BML', (t) => place('Light', at('3OO'))(place('Medium', at('5OO'))(t))));
  assert.equal(readSources(files, designspace).font.defaultMaster, 'm-bold');
});

test('a save names the default master only where its place does not tell', () => {
  const saved = (/** @type {{ files: any, designspace: string }} */ { files, designspace }) => writeSources(readSources(files, designspace).font, 'S').files.get(designspace);
  assert.match(saved(family('BML', place('Bold', at('7OO')))), /<key>defaultMaster<\/key>\s*<string>m-light<\/string>/);
  assert.doesNotMatch(saved(family('LMB', place('Bold', at('7OO')))), /defaultMaster/, 'the first there is it');
  // Mended, it is named no more.
  const { files, designspace } = family('BML', place('Bold', at('7OO')));
  const font = readSources(files, designspace).font;
  const once = readSources(writeSources(font, 'S').files, 'S/' + designspace.split('/').pop()).font;
  once.masters.find((/** @type {any} */ m) => m.id === 'm-bold').location.wght = 700;
  assert.doesNotMatch(writeSources(once, 'S').files.get(designspace), /defaultMaster/);
});

/** An attribute of the axis set, or taken out. @param {string} k @param {string} [v] */
const limit = (k, v) => (/** @type {string} */ t) => t.replace(new RegExp(`(<axis\\b[^>]*?) ${k}="[^"]*"`), v === undefined ? '$1' : `$1 ${k}="${v}"`);
/** @param {string} dimension */
const instance = (dimension) => (/** @type {string} */ t) => t.replace('</designspace>', `<instances><instance name="Wide" stylename="Wide"><location><dimension name="Weight" ${dimension}/></location></instance></instances></designspace>`);
/** An entry of Stemma's in the lib. @param {string} xml */
const inLib = (xml) => (/** @type {string} */ t) => t.replace('</designspace>', `<lib><dict><key>com.stemma.designspace</key><dict>${xml}</dict></dict></lib></designspace>`);
const RULE = '<rules><rule name="R"><condition name="Weight" maximum="6OO"/><sub name="n" with="o"/></rule></rules>';

/** What can be wrong, by what has it: two of one name are not put together. @type {[string, (text: string) => string][]} */
const FAULTS = [
  ['Light', place('Light', at('3OO'))], ['Medium', place('Medium', at('5OO'))], ['Bold', place('Bold', at('7OO'))],
  ['Bold', place('Bold', at('1e305'))], ['Bold', place('Bold', at(''))], ['Bold', place('Bold', '<dimension name="Weight"/>')], ['Bold', place('Bold', at('7OO') + at('650'))],
  ['Bold', place('Bold', '<dimension xvalue="700"/>')], ['Light', place('Light', '<dimension name="Wieght" xvalue="300"/>')], ['Medium', place('Medium', '<dimension/>')],
  ['layer', (t) => t.replace('xvalue="400"', 'xvalue="4OO"')],
  ['minimum', limit('minimum', '3OO')], ['minimum', limit('minimum')], ['maximum', limit('maximum', '7OO')], ['maximum', limit('maximum')],
  ['default', limit('default', '3OO')], ['default', limit('default')], ['default', (t) => inLib('<key>defaultMaster</key><string>m-light</string>')(limit('default', '700')(t))],
  ['lib', inLib('<key>defaultMaster</key><string>m-gone</string>')],
  ['axis', limit('name')], ['axis', limit('tag')],
  ['map', (t) => t.replace('input="400"', 'input="4OO"')], ['map', (t) => t.replace('output="700"', 'output="7OO"')],
  ...['wide', '', '1e305'].flatMap((v) => ['uservalue', 'xvalue'].map((k) => /** @type {[string, any]} */ (['instance', instance(`${k}="${v}"`)]))),
  ['instance', (t) => inLib('<key>links</key><dict><key>inst1</key><string>m-bold</string></dict>')(instance('xvalue="NaN"')(t))],
  ['rule', (t) => t.replace('</designspace>', `${RULE}</designspace>`)],
];

const MAPPED = '100 300, 400 500, 900 700';

/** Do what a line says, as the pane sends it or as the command line reads it, and give the font and files after a save. @param {any} s @param {any} line @param {boolean} mapped */
async function follow(s, line, mapped) {
  const { problem, places: [{ at: way, was, master }] } = line, model = mastersModel(s.font), [axis] = model.axes;
  const edit = (/** @type {any} */ step) => { assert.ok(step && !step.error, `${problem}: ${JSON.stringify(step)}`); assert.ok(s.tools.edit([step], { why: 'Mend' }).applied, problem); };
  const form = (/** @type {any} */ typed) => edit(axisFormArgs({ name: axis.name, minimum: `${axis.minimum}`, maximum: `${axis.maximum}`, map: axisMapText(axis.map), ...typed }, axis));
  const bad = axis.map.flat().some(Number.isNaN);
  if (/, after the map is set again there$/.test(problem)) { if (bad) form({ map: MAPPED }); return follow(s, { ...line, problem: problem.replace(/, after the map is set again there$/, '') }, mapped); }
  const command = problem.match(/for example: (edit .*)$/)?.[1];
  if (command) {
    await runCommand(s, command);
    // The other line of two still calls the axis by the tag it had.
    if (command?.startsWith('edit setAxis')) { assert.deepEqual([s.font.designspace.axes[0].tag, s.font.designspace.axes[0].name], ['ABCD', axis.name]); edit({ op: 'setAxis', args: { axis: 'ABCD', tag: 'wght' } }); }
  } else if (/rename it in the Masters pane$/.test(problem)) form({ name: 'Heft' });
  else if (/Set the map again in the Masters pane$/.test(problem)) { if (bad) form({ map: MAPPED }); } // the line before may have had it set
  else if (/unlink it in the Masters pane$/.test(problem)) edit({ op: 'setInstance', args: { instance: 'inst1', linkedMaster: null } });
  else if (/default in the Masters pane$/.test(problem)) edit({ op: 'setDefaultMaster', args: { master: 'm-bold' } });
  else if (/Set it in the file and open the font again$/.test(problem)) {
    const { files, designspace } = writeSources(s.font, 'S'), text = files.get(designspace);
    assert.ok(text.includes(`="${was}"`), problem);
    files.set(designspace, text.replace(`="${was}"`, `="${was.replace(/O/g, '0')}"`));
    return files;
  } else {
    assert.match(problem, /Set it again in the Masters pane$/);
    if (way[0] === 'axes') form(way.at(-1) === 'minimum' ? { minimum: mapped ? '90' : '290' } : { maximum: mapped ? '950' : '750' });
    else if (problem.startsWith('the layer')) edit({ op: 'setIntermediate', args: { id: 'i1', location: { wght: 410 } } });
    else {
      const to = { 'm-light': 310, 'm-bold': 690 }[/** @type {string} */ (master)] ?? 510;
      edit({ op: 'setMaster', args: { master, location: { wght: to } } });
      const { files, designspace } = writeSources(s.font, 'S');
      assert.equal(readSources(files, designspace).font.masters.find((/** @type {any} */ m) => m.id === master).location.wght, to, `${problem}: the place stays`);
      return files;
    }
  }
  return writeSources(s.font, 'S').files;
}

test('the step each line prints works, and with two faults at once the lines work in either order', async () => {
  const about = (/** @type {any} */ p) => p.problem.split(/ (?:was|has no|is|names) /)[0];
  for (const mapped of [false, true]) {
    const base = mapped ? axis(FULL, MAP) : (/** @type {string} */ t) => t;
    const faults = FAULTS.filter(([has]) => mapped || has !== 'map');
    const sets = [...faults.map((f) => [f]), ...faults.flatMap((f, i) => faults.slice(i + 1).filter((g) => g[0] !== f[0]).map((g) => [f, g]))];
    for (const set of sets) for (const order of set.length > 1 ? [0, 1] : [0]) {
      const what = `${mapped ? 'mapped, ' : ''}${set.map(([n, f]) => `${n} ${f}`).join(' and ')}, ${order}`;
      const { files, designspace } = family('LMB', (t) => set.reduce((x, [, f]) => f(x), base(t)));
      let { font, report } = readSources(files, designspace);
      const lines = report.problems.filter((p) => p.file === designspace);
      assert.ok(lines.length, what);
      if (order) lines.reverse();
      for (const line of lines) {
        const s = createSession({ font, glyph: 'n' });
        try {
          const saved = await follow(s, line, mapped);
          const again = readSources(saved, designspace);
          assert.ok(!again.report.problems.some((p) => about(p) === about(line)), `${line.problem} is said again: ${again.report.problems.map((p) => p.problem)}`);
          font = again.font;
        } catch (e) { throw new Error(`${what}\n${line.problem}\n${/** @type {Error} */ (e).message}`); }
      }
    }
  }
});

test('a pair of a map that is no number stays in the file, and no variable font is built without it', async () => {
  const read = (/** @type {{ files: any, designspace: string }} */ { files, designspace }) => readSources(files, designspace);
  assert.ok((await compileVariable(read(family('LMB', axis(FULL, MAP))).font)).font, 'a sound map');
  for (const map of [...['100', '400', '900', '"300"', '"500"', '"700"'].map((v) => MAP.replace(v, v.replace(/00/, 'OO'))), MAP.replace(/output="/g, 'output="x')]) {
    let { files, designspace } = family('LMB', axis(FULL, map));
    for (const round of [1, 2]) {
      const { font, report } = readSources(files, designspace);
      assert.ok(report.problems.length && report.problems.every((p) => !p.altered), `said at open ${round}`);
      await assert.rejects(compileVariable(font), /^Error: export variable: the Weight axis .wght. has a map with a value that is not a number\. Set the map again in the Masters pane\.$/, map);
      ({ files, designspace } = writeSources(font, 'S'));
      assert.ok(files.get(designspace).includes(`minimum="100" maximum="900" default="100">${map}</axis>`), map);
    }
    // A place the file does not give is the default by the pairs that are left.
    assert.ok(read(family('LMB', (t) => axis(FULL, map)(place('Bold', '')(t)))).font.masters.every((/** @type {any} */ m) => Number.isFinite(m.location.wght)), map);
  }
});

test('the default master a save named wins over the places, and an open says when they disagree or it names nobody', () => {
  const key = (/** @type {string} */ id) => inLib(`<key>defaultMaster</key><string>${id}</string>`);
  const open = (/** @type {(t: string) => string} */ change, order = 'LMB') => { const { files, designspace } = family(order, change), { font, report } = readSources(files, designspace); return { font, report, saved: writeSources(font, 'S').files.get(designspace) }; };
  // Another program moved the default to Bold. Stemma keeps Light, whose place a save writes over it, and says so.
  for (const [change, want] of /** @type {[(t: string) => string, number[]][]} */ ([[limit('default', '700'), [300, 300, 700]], [axis('minimum="100" maximum="900" default="900"', MAP), [100, 100, 900]]])) {
    const { font, report, saved } = open((t) => key('m-light')(change(t)));
    assert.deepEqual([font.defaultMaster, ...limits(font)], ['m-light', ...want]);
    assert.deepEqual(report.problems.map((p) => [p.problem, p.altered, p.places?.map(({ at, was, used }) => [at.at(-1), was, used])]), [
      ["Light is kept as the default master, since the file's lib names it, though Bold is at the default of the axes. To take Bold, make it the default in the Masters pane", true, [['default', `${want[2]}`, want[1]], ['defaultMaster', 'm-light', 'm-light']]],
    ]);
    assert.match(saved, new RegExp(` default="${want[1]}"`));
  }
  assert.match(open((t) => key('m-light')(limit('default', '350')(t))).report.problems[0].problem, /though it is not at the default of the axes\. To take another, make/);
  // The range goes as far as the place that is kept, and a bad map's other pairs tell where that is.
  assert.deepEqual(limits(open((t) => key('m-light')(axis('minimum="400" maximum="700" default="700"')(t))).font), [300, 300, 700]);
  assert.deepEqual(limits(open((t) => key('m-light')(axis('minimum="100" maximum="900" default="900"', MAP.replace('"100"', '"1OO"'))(t))).font), [100, 400, 900]);
  // A default that is no number is the place of the master that is named, wherever it is listed.
  const bad = open((t) => key('m-light')(limit('default', '3OO')(t)), 'BML');
  assert.deepEqual([limits(bad.font), bad.report.problems.length], [[300, 300, 700], 1]);
  assert.match(bad.report.problems[0].problem, /and is now 300, the place of Light, the default master\./);
  // It names nobody: the places tell, and a save leaves it out.
  const none = open(key('m-gone'), 'BML');
  assert.deepEqual([none.font.defaultMaster, none.report.problems.map((p) => [p.problem, p.altered])], ['m-light', [['the default master is named m-gone, and no master has that id, so Light is the default master. To take another, make it the default in the Masters pane', true]]]);
  assert.doesNotMatch(none.saved, /defaultMaster/);
  // Where they agree nothing is said: another master at the default too, or a place behind a map that rounding moves a little.
  assert.deepEqual(open((t) => key('m-light')(place('Bold', at('300'))(t)), 'BML').report.problems, []);
  assert.deepEqual(open((t) => key('m-light')(axis('minimum="100" maximum="900" default="249.9999995"', MAP)(place('Light', at('400'))(t)))).report.problems, []);
});

test('an axis goes as far as its map, or its masters and other limits, and its default is the default master\'s place', () => {
  assert.deepEqual(limits(reread(axis('minimum="NaN" maximum="nan" default="250"')).font), [250, 250, 700]);
  const mapped = axis('minimum="x" maximum="" default="1OO"', '<map input="100" output="300"/><map input="900" output="700"/>');
  assert.deepEqual(limits(reread(mapped).font), [100, 900, 900]);
  // A layer's place does not stretch it.
  const { files, designspace } = family('LMB', (t) => t.replace('xvalue="400"', 'xvalue="900"').replace('maximum="700"', 'maximum="7OO"'));
  assert.deepEqual(limits(readSources(files, designspace).font), [300, 300, 700]);
  // A limit the file does not have changes nothing in it, so it is not counted as changed.
  assert.deepEqual(reread(axis('maximum="7OO" default="300"')).problems.map((p) => [p.problem.split('. ')[0], p.altered]), [
    ['the Weight axis: its minimum has no value in the file, so it is now 300, and the next save writes that', undefined],
    ['the Weight axis: its maximum was 7OO, which is not a number a font can hold, and is now 700', true],
  ]);
  // A list of values keeps the good ones, and is not said to have no minimum.
  const listed = reread(axis('values="300 5OO 700" default="300"'));
  assert.deepEqual([listed.font.designspace.axes[0].values, listed.said], [[300, 700], ['the Weight axis: its list of values was 300 5OO 700, which is not a number a font can hold, so 5OO was left out. Set it in the file and open the font again']]);
  const none = reread(axis('values="x" default="300"'));
  assert.deepEqual([none.font.designspace.axes[0].values, none.said.length], [[300], 1]);
  // A number too large for the writer, which multiplies by a million, would be written as Infinity.
  assert.doesNotMatch(reread(axis('minimum="300" maximum="1e305" default="300"')).saved, /Infinity/);
});

test('a dimension on no axis is said and left out, and makes no axis of its own (#1266)', () => {
  const left = 'and an axis with no other number there is at its default. Set it again in the Masters pane';
  const nameless = place('Bold', '<dimension xvalue="700"/>'), noTag = (/** @type {string} */ t) => t.replace(/(<axis [^>]*?)tag="wght" /, '$1');
  for (const [dimension, line] of [
    ['<dimension xvalue="700"/>', `Bold: a dimension of its place has no name, so its 700 was left out, ${left}`],
    ['<dimension name="Wieght" xvalue="700"/>', `Bold: its place names Wieght, which is no axis of the font, so its 700 was left out, ${left}`],
    ['<dimension/>', `Bold: a dimension of its place has no name, so it was left out, ${left}`],
  ]) {
    const { font, said, saved } = reread(place('Bold', dimension));
    assert.deepEqual(said, [line]);
    assert.deepEqual(font.masters.map((/** @type {any} */ m) => m.location), [{ wght: 300 }, { wght: 300 }]);
    assert.deepEqual([saved.match(/<axis /g).length, saved.match(/<dimension [^>]*>/g)], [1, [at('300'), at('300')]]);
  }
  assert.equal(reread(place('Bold', '<dimension name="" xvalue=" "/>')).said[0], `Bold: its place names empty text, which is no axis of the font, so its empty text was left out, ${left}`);
  // All that such a dimension says is lost, and each part has its place.
  assert.deepEqual(reread(place('Bold', '<dimension name="Wieght" uservalue="6" xvalue="700" yvalue="8"/>')).problems[0].places?.map((p) => [p.at?.at(-1), p.was]), [['xvalue', '700'], ['uservalue', '6'], ['yvalue', '8'], ['name', 'Wieght']]);
  // A dimension with no name is on the one axis with no name.
  const noNamesOf = (/** @type {string} */ t) => t.replace(/(<axis [^>]*?)name="Weight" /, '$1').replaceAll('<dimension name="Weight"', '<dimension');
  const noNames = reread(noNamesOf);
  assert.deepEqual([noNames.said, noNames.font.masters.map((/** @type {any} */ m) => m.location)], [['the wght axis has no name, so it is now called Weight. To call it something else, rename it in the Masters pane'], [{ wght: 300 }, { wght: 700 }]]);
  assert.match(reread((t) => noNamesOf(place('Bold', '<dimension xvalue="7OO"/>')(t))).said[1], /^Bold: its place on Weight was 7OO/);
  // An axis named twice, once by its tag: the last one counts, and the line says so.
  const twice = reread(place('Bold', `${at('7OO')}<dimension name="wght" xvalue="700"/>`));
  assert.deepEqual([twice.font.masters[1].location, twice.said], [{ wght: 700 }, ['Bold: its place on Weight was 7OO, which is not a number a font can hold, so the last one the file has for that axis is used. Set it again in the Masters pane']]);
  // Not so where the later one is on another axis, which has as its name what is this one's tag, or comes first of two with one name.
  for (const [weight, width, dimensions] of [['wdth', 'Width', ['Width', 'wdth']], ['Weight', 'Weight', ['wdth', 'Weight']]]) {
    const xml = (/** @type {string} */ t) => t.replaceAll('name="Weight"', `name="${weight}"`).replace('</axes>', `<axis tag="wdth" name="${width}" minimum="75" maximum="125" default="100"/></axes>`);
    const dims = `<dimension name="${dimensions[0]}" xvalue="9O"/><dimension name="${dimensions[1]}" xvalue="700"/>`;
    const other = reread((t) => xml(place('Bold', dims)(t)));
    assert.deepEqual([other.font.masters[1].location, other.said], [{ wdth: 100, wght: 700 }, [`Bold: its place on ${dimensions[0]} was 9O, which is not a number a font can hold, and is now 100. Set it again in the Masters pane`]]);
    const inst = reread((t) => xml(t).replace('</designspace>', `<instances><instance stylename="A"><location>${dims}</location></instance></instances></designspace>`));
    assert.match(inst.said[0], /^the instance A: its place on \S+ was 9O, which is not a number a font can hold, so the instance has no place\./);
  }
  // The one axis of a file takes a dimension with no name also where it has no tag either.
  const alone = reread((t) => noTag(noNamesOf(t)));
  assert.deepEqual([alone.said, alone.font.masters.map((/** @type {any} */ m) => Object.values(m.location))], [['axis 1 has no name and no tag, so it is now called Axis 1, with the tag AXIS. To call it something else, rename it in the Masters pane'], [[300], [700]]]);
  // In a file that lists no axes, one with no name makes none.
  const noAxes = reread((t) => t.replace(/<axes>[^]*<\/axes>/, '').replace(at('700'), `${at('700')}<dimension xvalue="5"/>`));
  assert.deepEqual([noAxes.said.length, Object.keys(noAxes.font.masters[1].location).length], [1, 1]);
  // Where another axis has no tag, which one was meant is not to tell: each is said, the default master stays, and nothing more is lost.
  const two = (/** @type {string} */ width) => (/** @type {string} */ t) => noTag(t).replace('</axes>', '<axis tag="wdth" minimum="75" maximum="125" default="100"/></axes>').replaceAll(/<dimension name="Weight" (xvalue="\d+")\/>/g, `<dimension $1/>${width}`);
  for (const width of ['', '<dimension name="wdth" xvalue="100"/>']) for (const order of ['LMB', 'BML']) {
    const { files, designspace } = family(order, two(width)), r = readSources(files, designspace);
    assert.deepEqual([...new Set(r.report.problems.map((p) => p.problem.split(', ')[0]).filter((l) => l !== 'the numbers do not tell which master is the default' && !l.includes(' axis has no ')))].sort(), ['Bold', 'Light', 'Medium', 'the layer {400} of StemmaTest-Light.ufo'].map((n) => `${n}: a dimension of its place has no name`));
    assert.equal(r.font.defaultMaster, 'm-light');
    assert.equal(r.report.problems.some((p) => p.problem.startsWith('the numbers do not tell which master is the default')), order === 'BML', 'the ids tell the default master where another is listed first');
    assert.ok(r.font.masters.every((/** @type {any} */ m) => m.location.wdth === 100), 'no weight is read as a width');
  }
  // With no ids to tell, the one master with such a place stands in at the default, as one with a bad number does.
  const one = idsOnly(family('BML', (t) => noTag(place('Light', '<dimension xvalue="300"/>')(t)).replace('</axes>', '<axis tag="wdth" minimum="75" maximum="125" default="100"/></axes>')));
  assert.equal(defaultMasterOf(readSources(one.files, one.designspace).font).name, 'Light');
  // Beside a place that is right, only the stray one is left out.
  const both = reread(place('Bold', `<dimension name="Width" xvalue="90"/>${at('700')}`));
  assert.deepEqual([both.said.length, both.font.masters[1].location], [1, { wght: 700 }]);
  // An axis with no tag does not take the dimension with no name for its own.
  assert.match(reread((t) => noTag(nameless(t))).said[1], /^Bold: a dimension of its place has no name, so its 700 was left out/);
  // A file that lists no axis has its axes by the names on the dimensions, as before.
  const bare = reread((t) => t.replace(/<axes>[^]*<\/axes>/, ''));
  assert.deepEqual([bare.said, bare.font.masters.map((/** @type {any} */ m) => m.location)], [[], [{ Weight: 300 }, { Weight: 700 }]]);
});

test('an axis with no tag or no name gets one, every number stays on it, and a second open says nothing (#1269)', async () => {
  const noTag = limit('tag'), noName = limit('name'), noNames = (/** @type {string} */ t) => t.replace(/<(dimension|condition) name="Weight"/g, '<$1');
  const called = (/** @type {string} */ to) => (/** @type {string} */ t) => t.replace(/<(dimension|condition) name="Weight"/g, `<$1 name="${to}"`);
  const width = (/** @type {string} */ t) => t.replace('</axes>', '<axis tag="wdth" name="Width" minimum="75" maximum="125" default="100"/></axes>');
  const named = (/** @type {string} */ name, /** @type {string} */ tag) => (/** @type {string} */ t) => called(name.replace('&', '&amp;'))(t).replace('name="Weight"', `name="${name.replace('&', '&amp;')}"`).replace('tag="wght"', tag);
  const xml = '<rules><rule name="R"><condition name="Weight" minimum="500"/><sub name="n" with="o"/></rule></rules><instances><instance stylename="A"><location><dimension name="Weight" xvalue="500"/></location></instance></instances></designspace>';
  const rename = 'To call it something else, rename it in the Masters pane', noTagOf = (/** @type {string} */ name, /** @type {string} */ tag) => `the ${name} axis has no tag, so it now has ${tag}. To give it another, set it on the command line, for example: edit setAxis axis=${tag} tag=ABCD name=${/ /.test(name) ? `"${name}"` : name} -- Give the axis another tag`;
  const weight = `the wght axis has no name, so it is now called Weight. ${rename}`, first = `axis 1 has no name and no tag, so it is now called Axis 1, with the tag AXIS. ${rename}`;
  for (const [what, change, tag, name, line] of /** @type {[string, (t: string) => string, string, string, string][]} */ ([
    ['no tag', noTag, 'wght', 'Weight', noTagOf('Weight', 'wght')],
    ['no name, nor have the numbers', (t) => noNames(noName(t)), 'wght', 'Weight', weight],
    ['no name, and numbers that name it as it is called', noName, 'wght', 'Weight', weight],
    ['no name, and numbers that give its tag', (t) => called('wght')(noName(t)), 'wght', 'Weight', weight],
    ['no name, and a tag of its own', (t) => noNames(noName(t)).replace('tag="wght"', 'tag="F&quot;T"'), 'F"T', 'F"T', `the F"T axis has no name, so it is now called F"T. ${rename}`],
    ['neither', (t) => noNames(noName(noTag(t))), 'AXIS', 'Axis 1', first],
    ['neither, beside another axis', (t) => width(noNames(noName(noTag(t)))), 'AXIS', 'Axis 1', first],
    ['a name of its own', named('Slab width', ''), 'SLAB', 'Slab width', noTagOf('Slab width', 'SLAB')],
    ['a name with a digit first', named('3D & x', ''), 'DXXX', '3D & x', noTagOf('3D & x', 'DXXX')],
    ['a name whose registered tag another axis has', (t) => noTag(t).replace('</axes>', '<axis tag="wght" name="Other" minimum="1" maximum="9" default="1"/></axes>'), 'WEIG', 'Weight', noTagOf('Weight', 'WEIG')],
    ['a tag whose usual name another axis has', (t) => noNames(noName(t)).replace('</axes>', '<axis tag="WEIG" name="Weight" minimum="1" maximum="9" default="1"/></axes>'), 'wght', 'wght', `the wght axis has no name, so it is now called wght. ${rename}`],
  ])) {
    let count = 0;
    const { font, said, saved } = reread((t) => { const to = change(t.replace('</designspace>', xml)); count = to.match(/<axis /g)?.length ?? 0; return to; });
    assert.deepEqual(said, [line], what);
    const files = writeSources(font, 'S'), again = readSources(files.files, files.designspace);
    assert.deepEqual(again.report.problems, [], what);
    for (const f of [font, again.font]) {
      const [a] = f.designspace.axes;
      assert.deepEqual([a.tag, a.name, a.minimum, a.default, a.maximum], [tag, name, 300, 300, 700], what);
      assert.deepEqual([f.masters.map((/** @type {any} */ m) => m.location[tag]), defaultMasterOf(f).name], [[300, 700], 'Light'], what);
      assert.deepEqual([f.designspace.instances[0].location, readRules(f).rules[0].conditionSets], [{ [tag]: { design: 500 } }, [[{ tag, min: 500, max: null }]]], what);
    }
    assert.deepEqual([saved.match(/<axis /g).length, font.designspace.axes.length], [count, count], what);
    // Called something else in the pane, it still has its numbers.
    const s = createSession({ font: structuredClone(font), glyph: 'n' });
    s.tools.edit([{ op: 'setAxis', args: { axis: tag, name: 'Heft' } }], { why: 'Rename' });
    const w = writeSources(s.font, 'S'), heft = readSources(w.files, w.designspace).font;
    assert.deepEqual([heft.designspace.axes[0].name, heft.masters.map((/** @type {any} */ m) => m.location[tag]), heft.designspace.instances[0].location, readRules(heft).rules.length], ['Heft', [300, 700], { [tag]: { design: 500 } }, 1], what);
  }
  // An empty name or tag is what the file has: it stays, and nothing is said.
  for (const change of [(/** @type {string} */ t) => called('')(t).replace('name="Weight"', 'name=""'), (/** @type {string} */ t) => t.replace('tag="wght"', 'tag=""')]) {
    const empty = reread(change);
    assert.deepEqual([empty.said, empty.font.masters.map((/** @type {any} */ m) => Object.values(m.location)), empty.saved.match(/<axis /g).length], [[], [[300], [700]], 1]);
  }
  // Beside an axis whose name or tag is there and empty, a number with no name is still on the one that has none.
  for (const other of ['tag="" name="Width"', 'tag="wdth" name=""']) {
    const beside = reread((t) => noNames(noName(t)).replace('</axes>', `<axis ${other} minimum="75" maximum="125" default="100"/></axes>`));
    assert.deepEqual([beside.said, beside.font.masters.map((/** @type {any} */ m) => m.location.wght)], [[weight], [300, 700]], other);
  }
  // An empty name on a number is not a missing one.
  const emptyNumbers = reread((t) => called('')(noName(t)).replace('</designspace>', '<instances><instance stylename="A"><location><dimension name="" xvalue="500"/></location></instance></instances></designspace>'));
  assert.match(emptyNumbers.saved, /<dimension name="" xvalue="500"\/>/);
  assert.deepEqual([emptyNumbers.said.length, emptyNumbers.font.masters[1].location], [3, { wght: 300 }], emptyNumbers.said.join('\n'));
  // With a blank tag its name is the same, as that of the numbers beside it, or one with a number where another axis has that.
  const blank = reread((t) => noNames(noName(t)).replace('tag="wght"', 'tag=""').replace('<axes>', '<axes><axis tag="wdth" name="Width" minimum="75" maximum="125" default="100"/>'));
  assert.deepEqual([blank.said, blank.font.designspace.axes.map((/** @type {any} */ a) => a.name), blank.font.masters.map((/** @type {any} */ m) => m.location[''])], [['axis 2 has a blank tag and no name, so it is now called ""'], ['Width', ''], [300, 700]]);
  for (const [tag, beside, name] of [[' ', 'Width', ' '], ['', '', ' 2']]) {
    const spaced = reread((t) => noNames(noName(t)).replace('tag="wght"', `tag="${tag}"`).replace('<axes>', `<axes><axis tag="wdth" name="${beside}" minimum="75" maximum="125" default="100"/>`));
    assert.deepEqual([spaced.said, spaced.font.masters.map((/** @type {any} */ m) => m.location[tag])], [[`axis 2 has a blank tag and no name, so it is now called "${name}"`], [300, 700]]);
  }
  // Two axes with no name: which one a number with none is for is not to tell, also where another number stands beside it.
  for (const by of ['', '<dimension name="wdth" xvalue="110"/>', '<dimension name="Weight" xvalue="700"/><dimension name="wdth" xvalue="110"/>']) {
    const neither = reread((t) => noNames(noName(t)).replace('</axes>', '<axis tag="wdth" minimum="75" maximum="125" default="100"/></axes>').replace(/<dimension (xvalue="[37]00")\/>/g, `${by}<dimension $1/>`));
    assert.ok(neither.said.length === 4 && neither.said.slice(2).every((l) => l.includes('a dimension of its place has no name')), neither.said.join('\n'));
    if (by.includes('Weight')) assert.equal(neither.font.masters[1].location.wght, 700);
  }
  // Nor beside two more: no element is given a name twice.
  const more = reread((t) => noNames(t).replace('</axes>', '<axis tag="wdth" minimum="75" maximum="125" default="100"/><axis tag="SLAB" minimum="1" maximum="9" default="1"/></axes>')
    .replace('</designspace>', '<rules><rule name="R"><conditionset><condition minimum="500"/><condition name="wdth" minimum="90"/><condition name="SLAB" minimum="2"/></conditionset><sub name="n" with="o"/></rule></rules></designspace>'));
  assert.doesNotMatch(more.saved, /<[^>]* name="[^"]*"[^>]* name="/);
  // The command names the axis as the file does, a quote in it too.
  for (const name of ['O"Brien\'s', 'A\\B', 'Slab width']) {
    const { font: f, said: [line] } = reread((t) => noTag(t).replaceAll('name="Weight"', `name="${name.replaceAll('"', '&quot;')}"`));
    const s = createSession({ font: f, glyph: 'n' });
    await runCommand(s, String(line.match(/for example: (edit .*)$/)?.[1]));
    assert.deepEqual([s.font.designspace.axes[0].tag, s.font.designspace.axes[0].name], ['ABCD', name]);
  }
  const abcd = reread((t) => noTag(t).replaceAll('name="Weight"', 'name="ABCD"'));
  assert.match(abcd.said[0], /edit setAxis axis=ABCD tag=ABC2 /);
  // A font held from before, whose axis has no name, is saved with its tag for one, also a tag every object has.
  const held = structuredClone(reread(noTag).font);
  held.designspace.axes[0] = { ...held.designspace.axes[0], tag: 'constructor', name: undefined };
  const heldFiles = writeSources(held, 'S');
  assert.match(String(heldFiles.files.get(heldFiles.designspace)), /<axis tag="constructor" name="constructor"/);
  // A variable font's range with no name is of that axis too.
  const vf = '<variable-fonts><variable-font name="VF"><axis-subsets><axis-subset userminimum="300" usermaximum="500"/></axis-subsets></variable-font></variable-fonts></designspace>';
  assert.match(reread((t) => noNames(noName(t)).replace('</designspace>', vf)).saved, /<axis-subset name="Weight" userminimum="300" usermaximum="500"\/>/);
  // A tag that is a word every object has is its own name, as any other is.
  assert.equal(reread((t) => noNames(noName(t)).replace('tag="wght"', 'tag="constructor"')).font.designspace.axes[0].name, 'constructor');
  // A tag another axis has is not the one the line gives, and the name stays.
  const taken = reread((t) => noTag(t).replace('</axes>', '<axis tag="ABCD" name="Other" minimum="1" maximum="9" default="1"/></axes>'));
  assert.match(taken.said[0], /edit setAxis axis=wght tag=ABC2 name=Weight --/);
  // Two axes with a gap each: both are named, apart, and a number with no name is on neither.
  const two = reread((t) => noNames(noName(noTag(t))).replace('</axes>', '<axis minimum="75" maximum="125" default="100"/></axes>'));
  assert.deepEqual([two.font.designspace.axes.map((/** @type {any} */ a) => [a.tag, a.name]), two.said.length], [[['AXIS', 'Axis 1'], ['AXI2', 'Axis 2']], 4]);
  assert.ok(two.said.slice(2).every((l) => l.includes('a dimension of its place has no name')));
  // The file 0.4.0 wrote from one axis with no tag, with three: the first has its masters' places again, and the other two stay as they were made.
  const three = '<axis name="Weight" minimum="300" maximum="700" default="300"/><axis tag="Weight" name="Weight" minimum="300" maximum="700" default="300"/><axis tag="undefined" name="undefined" minimum="300" maximum="300" default="300"/>';
  const older = reread((t) => t.replace(/<axis [^>]*>/, three).replace(/<dimension name="Weight" xvalue="\d+"\/>/g, (d) => `${d}${d}<dimension name="undefined" xvalue="300"/>`));
  assert.deepEqual([older.said, older.font.designspace.axes.map((/** @type {any} */ a) => a.tag)], [[noTagOf('Weight', 'wght')], ['wght', 'Weight', 'undefined']]);
  assert.deepEqual(older.font.masters.map((/** @type {any} */ m) => m.location.wght), [300, 700]);
});

test('an instance or a rule that names no axis is on none, also where an axis has no tag (#1266)', () => {
  const noTag = (/** @type {string} */ t) => t.replace(/(<axis [^>]*?)tag="wght" /, '$1');
  const xml = '<rules><rule name="R"><condition minimum="500"/><sub name="n" with="o"/></rule></rules><instances><instance stylename="A"><location><dimension xvalue="500"/></location></instance></instances>';
  for (const tag of [(/** @type {string} */ t) => t, noTag]) {
    const { font, saved } = reread((t) => tag(t.replace('</designspace>', `${xml}</designspace>`)));
    assert.equal(font.designspace.instances[0].unsupported, 'uses a dimension with no name');
    assert.ok(saved.includes('<location><dimension xvalue="500"/></location>'), 'a save keeps it as written');
    const { rules, problems } = readRules(font);
    assert.deepEqual([rules, problems], [[], ['Rule R has a condition that names no axis, so it is left out.']]);
  }
  // Beside an axis with no name, one with no tag leaves both on none: which one was meant is not to tell.
  const two = reread((t) => noTag(t.replace('</designspace>', `${xml}</designspace>`)).replace('</axes>', '<axis tag="wdth" minimum="75" maximum="125" default="100"/></axes>'));
  assert.equal(two.font.designspace.instances[0].unsupported, 'uses a dimension with no name');
  assert.deepEqual(readRules(two.font).problems, ['Rule R has a condition that names no axis, so it is left out.']);
  // A name goes before a tag: this condition is on the axis named wdth, not on the one tagged so.
  const crossed = reread((t) => t.replace('<axes>', '<axes><axis tag="wdth" name="Other" minimum="75" maximum="125" default="100"/>').replaceAll('name="Weight"', 'name="wdth"')
    .replace('</designspace>', `${xml.replace('<condition ', '<condition name="wdth" ')}</designspace>`));
  assert.equal(readRules(crossed.font).rules[0].conditionSets[0][0].tag, 'wght');
  // An axis with no name takes both, as before.
  const { font } = reread((t) => t.replace('</designspace>', `${xml}</designspace>`).replace(/(<axis [^>]*?)name="Weight" /, '$1').replaceAll('<dimension name="Weight"', '<dimension'));
  assert.deepEqual([font.designspace.instances[0].location, readRules(font).rules[0].conditionSets], [{ wght: { design: 500 } }, [[{ tag: 'wght', min: 500, max: null }]]]);
});

test('an instance\'s place and a rule\'s limit are said and stay as the file has them', async () => {
  const instance = '<instance name="Wide" stylename="Wide"><location><dimension name="Weight" uservalue="wide"/></location></instance>';
  const rules = '<rules><rule name="R"><condition name="Weight" maximum="7OO"/><sub name="n" with="o"/></rule></rules>';
  const { problems, said, saved } = reread((t) => t.replace('</designspace>', `${rules}<instances>${instance}</instances></designspace>`));
  assert.ok(saved.includes(instance) && saved.includes(rules));
  assert.deepEqual(said, [
    'the rule R: the maximum of its condition on Weight was 7OO, which is not a number a font can hold, so no variable font can be exported. Set it in the file and open the font again',
    'the instance Wide: its place on Weight was wide, which is not a number a font can hold, so the instance has no place. Set it on the command line, for example: edit setInstance instance=inst1 location.wght=300 -- Place the instance',
  ]);
  assert.ok(problems.every((p) => !p.altered), 'neither is a change to the file');
  for (const limit of ['maximum="7OO"', 'minimum="5OO"', 'maximum=""', 'minimum=""']) {
    await assert.rejects(compileVariable(reread((t) => t.replace('</designspace>', `${rules.replace('maximum="7OO"', limit)}</designspace>`)).font), /^Error: export variable: the rule R has a limit that is not a number/, limit);
  }
  // Of two for one axis the last counts, so with a good one there the instance has a place.
  assert.deepEqual(reread((t) => t.replace('</designspace>', `<instances>${instance.replace('</location>', '<dimension name="Weight" xvalue="500"/></location>')}</instances></designspace>`)).said.map((x) => x.split(', ')[2].split('.')[0]), ['so the last one the file has for that axis is used']);
  // A dimension with no value gives no place, as before.
  assert.deepEqual(reread((t) => t.replace('</designspace>', `<instances>${instance.replace(' uservalue="wide"', '')}</instances></designspace>`)).said, []);
  // An infinite limit is open on that side, as one that is left out.
  assert.deepEqual(reread((t) => t.replace('</designspace>', `${rules.replace('7OO', 'Infinity')}</designspace>`)).said, []);
  // Empty text and a number no file can hold are no place either, as the line says.
  for (const v of ['', '1e305']) assert.ok(Number.isNaN(reread((t) => t.replace('</designspace>', `<instances>${instance.replace('wide', v)}</instances></designspace>`)).font.designspace.instances[0].location.wght.user), v);
});

test('an instance that follows a master has its place, and one that Stemma does not read is not said to have none', () => {
  const at = (/** @type {string} */ dimension) => `<instance name="A" stylename="A"><location><dimension name="Weight" ${dimension}/></location></instance>`;
  const lib = '<lib><dict><key>com.stemma.designspace</key><dict><key>links</key><dict><key>inst1</key><string>m-bold</string></dict></dict></dict></lib>';
  const read = (/** @type {string} */ xml) => reread((t) => t.replace('</designspace>', `${xml}</designspace>`));
  assert.equal(read(`<instances>${at('xvalue="NaN"')}</instances>`).said.length, 1);
  const linked = read(`<instances>${at('xvalue="NaN"')}</instances>${lib}`);
  assert.deepEqual(linked.said, ['the instance A: its place on Weight was NaN, which is not a number a font can hold, so it has the place of Bold, the master it follows. To place it apart, unlink it in the Masters pane']);
  assert.ok(linked.problems[0].altered && /stylename="A">\s*<location>\s*<dimension name="Weight" xvalue="700"/.test(linked.saved), 'a save writes over it');
  assert.equal(read(`<instances>${at('xvalue="7" yvalue="NaN"')}</instances>`).said.length, 0);
});

test('a master with no place leaves the range of its axis as it is, saved and opened again', () => {
  for (const lost of [NaN, Infinity, -Infinity]) {
    const font = structuredClone(FAMILY);
    Object.assign(font.designspace.axes[0], { minimum: 200, maximum: 900 });
    const [light, bold] = ['m-light', 'm-bold'].map((id) => font.masters.find((/** @type {any} */ m) => m.id === id));
    bold.location.wght = lost;
    const back = () => { const { files, designspace } = writeSources(font, 'S'); return { ...readSources(files, designspace), text: files.get(designspace) }; };
    const { font: read, report } = back();
    assert.deepEqual(limits(read), [200, 300, 900], `Bold at ${lost}`);
    assert.deepEqual(report.problems.map((p) => p.places?.[0].was), [String(lost)], 'only its place is said');
    // Also when it is the default master's: the default stays.
    Object.assign(light.location, { wght: lost });
    bold.location.wght = 700;
    assert.match(back().text, /minimum="200" maximum="900" default="300"/);
  }
});

test('an instance with no place keeps its text through an edit and a copy as JSON', () => {
  for (const [key, v] of [['uservalue', 'wide'], ['xvalue', '1e999'], ['uservalue', '']]) {
    const dimension = `<dimension name="Weight" ${key}="${v}"/>`;
    const { font } = reread((t) => t.replace('</designspace>', `<instances><instance name="A" stylename="A"><location>${dimension}</location></instance></instances></designspace>`));
    const [{ src, ...edited }] = font.designspace.instances; // an edit drops the element as read (dropSource)
    assert.ok(src.includes(dimension));
    const copy = { ...font, designspace: { ...font.designspace, instances: [JSON.parse(JSON.stringify({ ...edited, styleName: 'B' }))] } };
    const saved = writeSources(copy, 'S').files.get('S/' + font.designspace.file);
    assert.match(saved, /stylename="B"/);
    assert.ok(saved.includes(dimension), saved.match(/<instance [^]*<\/instance>/)?.[0]);
  }
});
