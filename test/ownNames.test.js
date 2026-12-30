// Names every JavaScript object has (constructor, toString): asking for a glyph or treatment by one is
// refused as any unknown name is, and no glyph may be given one (#701). Nothing a line, a call or a file names is written on
// what all objects share: a line could name its own caller there, and a number could move the review threshold (#1276).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { registry } from '../src/kernel/index.js';
import { createModelTools } from '../src/tools/modelTools.js';
import { runToolLine, runCommand, parseArgs } from '../src/agent/cli.js';
import { replayScript, scriptHeader, readScriptHeader, ANSWER_MARK, APART_MARK, APART_FORMAT, KERN_MARK, KERN_FORMAT } from '../src/agent/scriptFile.js';
import { clone, layerInView, settingsOf } from '../src/core/model.js';
import { decide } from '../src/core/policy.js';
import { setup } from './support/files.js';
import { createSession } from '../src/agent/session.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { explainPair } from '../src/core/kerning.js';
import { layerLocation, sharedSmartPlace, smartBase, smartProblems } from '../src/core/smart.js';
import { richFont } from './support/problemKinds.js';
import { infoModel } from '../src/ui/infoModel.js';
import { measureLayer } from '../src/measure/index.js';
import { OperationError } from '../src/core/registry.js';
import { summarize, parseSelector } from '../src/select/selector.js';
import { valuesElsewhere } from '../src/store/triagePlaces.js';

const tools = createModelTools(registry);
const NAMES = ['constructor', 'toString', 'hasOwnProperty'];
/** What a JavaScript engine says, in V8's and JavaScriptCore's words, rather than Stemma. */
const ENGINE = /Cannot (read|convert|set)|is not (a function|iterable|defined|an object)|native code/;

/** @param {string} name @returns {[string, any][]} calls that name the glyph */
const calls = (name) => [
  ['edit', { steps: [{ op: 'setWidth', glyph: name, args: { width: 500 } }], why: 'x' }],
  ['edit', { steps: [{ op: 'addComponent', args: { base: name } }], why: 'x' }],
  ['edit', { steps: [{ op: 'deleteGlyph', args: { glyph: name } }], why: 'x' }],
  ['edit', { steps: [{ op: 'renameGlyph', args: { glyph: name, to: 'other' } }], why: 'x' }],
  ['find', { selector: `${name} / all >> corner` }],
  ['metrics', { glyphs: [name] }],
  ['check', { glyphs: [name] }],
  ['uses', { glyph: name }],
  ['kerning', { glyphs: [name, 'o'] }],
  ['measure', { measure: 'length', target: `${name}/Light/p1/s1` }],
  ['anatomy', { glyph: name }],
  ['cuts', { glyph: name }],
  ['landmarks', { glyph: name }],
  ['interpolate', { glyph: name, at: ['wght=550'] }],
  ['tune', { targets: ['t1'], glyph: name, set: { depth: 1 }, why: 'x' }],
  ['view', { glyph: name }],
  ['draw', { glyph: name, why: 'x' }],
  ['apply', { treatment: name, target: 'n / all >> corner', why: 'x' }],
];

test('a glyph or treatment named like a property of every object is refused as any unknown name is (#701)', async () => {
  for (const name of NAMES) {
    for (const [tool, input] of calls(name)) {
      const said = `${tool} ${JSON.stringify(input)}`;
      const s = createSession({ font: createSampleFont(), glyph: 'n' });
      const r = await tools.dispatch(s, tool, input);
      assert.ok(r.isError, `${said} is refused`);
      assert.doesNotMatch(String(r.content), ENGINE, said);
      // The same words as for a name no object has.
      const plain = await tools.dispatch(createSession({ font: createSampleFont(), glyph: 'n' }), tool, JSON.parse(JSON.stringify(input).replaceAll(name, 'banana')));
      assert.equal(String(r.content).replaceAll(name, 'banana'), String(plain.content), said);
      assert.equal(s.state.undoStack.length, 0);
    }
  }
});

test('no glyph may be given a name every object has, and a name beside it is ordinary (#701)', async () => {
  for (const name of [...NAMES, '__proto__']) {
    for (const step of [{ op: 'createGlyph', args: { glyph: name } }, { op: 'renameGlyph', args: { glyph: 'o', to: name } }]) {
      const s = createSession({ font: createSampleFont(), glyph: 'n' });
      const r = await tools.dispatch(s, 'edit', { steps: [step], why: 'x' });
      assert.ok(r.isError && String(r.content).includes(`a glyph name cannot be ${name}`), `${step.op} ${name}: ${r.content}`);
      assert.deepEqual(Object.keys(s.font.glyphs), ['n', 'o', 'v']);
    }
  }
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  assert.equal((await tools.dispatch(s, 'edit', { steps: [{ op: 'createGlyph', args: { glyph: 'constructor.alt' } }], why: 'x' })).isError, false);
  assert.ok(Object.hasOwn(s.font.glyphs, 'constructor.alt'));
});

for (const view of ['n', 'constructor']) test(`a font that comes with a glyph named constructor can edit it, rename it away, delete it and undo, with ${view} in view (#701)`, async () => {
  const font = /** @type {any} */ (createSampleFont());
  font.glyphs.constructor = { ...structuredClone(font.glyphs.n), name: 'constructor', id: 'gx' };
  for (const layer of Object.values(font.glyphs.constructor.layers)) layer.glyph = 'constructor';
  const s = createSession({ font, glyph: view });
  assert.equal((await tools.dispatch(s, 'find', { selector: 'all / all >> corner' })).isError, false);
  const names = () => Object.keys(s.font.glyphs).join(' ');
  const edit = async (/** @type {any} */ step) => {
    const r = await tools.dispatch(s, 'edit', { steps: [step], why: step.op });
    assert.equal(r.isError, false, `${step.op}: ${r.content}`);
  };
  await edit({ op: 'setWidth', glyph: 'constructor', args: { width: 700 } });
  await edit({ op: 'renameGlyph', args: { glyph: 'constructor', to: 'ctor' } });
  assert.deepEqual([names(), s.font.glyphs.ctor.layers['m-light'].width], ['n o v ctor', 700]);
  s.tools.history('undo');
  assert.equal(names(), 'n o v constructor');
  await edit({ op: 'deleteGlyph', args: { glyph: 'constructor' } });
  assert.deepEqual([names(), s.state.glyph], ['n o v', 'n']);
  s.tools.history('undo');
  s.tools.history('undo');
  assert.equal(names(), 'n o v constructor');
  assert.deepEqual(s.font.glyphs.constructor.layers, font.glyphs.constructor.layers);
});

/** The glyphs the ops' examples name, as ones the sample font has. @type {Record<string, string>} */
const STAND_INS = { T: 'n', K: 'n', A: 'n', O: 'n', H: 'o', odieresis: 'o' };

test('every op that takes a glyph name answers constructor as it answers any unknown name (#701)', async () => {
  /** The example's glyph names, one at a time, changed to name. @param {any} args @param {any} schema @param {string} name @returns {any[]} */
  const named = (args, schema, name) => {
    const out = [];
    for (const [key, spec] of Object.entries(schema?.properties ?? {})) {
      if (spec.type === 'object') for (const inner of named(args?.[key] ?? {}, spec, name)) out.push({ ...args, [key]: inner });
      else if (spec.type === 'string' && !spec.enum) out.push({ ...args, [key]: name });
      else if (spec.type === 'array' && spec.items?.type === 'string' && !spec.items.enum) out.push({ ...args, [key]: [name] });
    }
    return out;
  };
  const run = async (/** @type {any} */ step) => {
    const s = createSession({ font: createSampleFont(), glyph: 'n' });
    const r = await tools.dispatch(s, 'edit', { steps: [step], why: 'x' });
    return { failed: r.isError, said: String(r.content), names: Object.keys(s.font.glyphs) };
  };
  const font = createSampleFont();
  let tried = 0;
  /** @type {string[]} */
  const wrong = [];
  for (const op of registry.names()) {
    const def = registry.get(op);
    // Each string argument in turn, with the rest of the example; its glyphs become ones the sample font has, so only the odd name can fail.
    const example = JSON.parse(JSON.stringify(def.example ?? {}), (_, v) => (typeof v === 'string' && Object.hasOwn(STAND_INS, v) ? STAND_INS[v] : v));
    const [odd, plain] = ['constructor', 'banana'].map((name) => named(example, def.args, name));
    for (const [i, args] of odd.entries()) {
      const a = await run({ op, args }), b = await run({ op, args: plain[i] });
      tried++;
      if (ENGINE.test(a.said)) wrong.push(`${op} ${JSON.stringify(args)}: ${a.said}`);
      // A name the op gives to something new is refused for a glyph, and free for an anchor or a family.
      if (/cannot be constructor/.test(a.said)) continue;
      if (a.failed !== b.failed || (a.failed && a.said.replaceAll('constructor', 'banana') !== b.said)) wrong.push(`${op} ${JSON.stringify(args)}: ${a.said} | ${b.said}`);
    }
    if (def.scope !== 'font') {
      const a = await run({ op, glyph: 'constructor', args: example });
      assert.ok(a.failed, op);
      assert.doesNotMatch(a.said, ENGINE, op);
    }
  }
  // Nor does the canvas show a glyph the font does not have.
  const shown = createSession({ font: createSampleFont(), glyph: 'n' });
  shown.canvas.setGlyph('constructor');
  assert.equal(shown.state.glyph, 'n');
  // Restoring nothing under the name deletes nothing, and an imported glyph an order leaves out stays.
  assert.deepEqual(registry.apply(createSampleFont(), { op: 'restoreGlyphs', args: { glyphs: { constructor: null } } }).info.deleted, []);
  const imported = createSampleFont();
  imported.glyphs.constructor = { ...structuredClone(imported.glyphs.o), name: 'constructor' };
  const { font: ordered } = registry.apply(imported, { op: 'restoreGlyphs', args: { glyphs: {}, order: ['v', 'o'] } });
  assert.deepEqual(Object.keys(ordered.glyphs), ['v', 'o', 'n', 'constructor']);
  // A metrics key names its source inside an object the op's example need not fill.
  const keyed = (/** @type {string} */ glyph) => run({ op: 'setMetricsKey', args: { glyph: 'n', side: 'left', key: { glyph } } });
  const [odd, plain] = [await keyed('constructor'), await keyed('banana')];
  assert.ok(odd.failed);
  assert.equal(odd.said.replaceAll('constructor', 'banana'), plain.said);
  assert.deepEqual(wrong, []);
  assert.ok(tried > 60, `the sweep reads names from the ops' schemas: ${tried}`);
  assert.deepEqual(Object.keys(font.glyphs), ['n', 'o', 'v']);
});

/** What every object shares: Object.prototype and the functions on it, Object among them, with what each held before any test. */
const SHARED = [Object.prototype, ...Object.getOwnPropertyNames(Object.prototype).filter((n) => n !== '__proto__').map((n) => /** @type {any} */ (Object.prototype)[n])]
  .map((of) => ({ of, had: Object.getOwnPropertyDescriptors(of) }));
/** The names since put there or given another value, as text. */
const spoiled = () => SHARED.flatMap(({ of, had }) => Reflect.ownKeys(of).filter((k) => !Object.hasOwn(had, k) || Object.getOwnPropertyDescriptor(of, k)?.value !== /** @type {any} */ (had)[k].value).map(String));
/** Puts them back, so the tests after a failing one run as they should. */
const cleanUp = () => { for (const { of, had } of SHARED) { for (const k of Reflect.ownKeys(of)) if (!Object.hasOwn(had, k)) delete of[k]; Object.defineProperties(of, had); } };

test('no argument of a line is written on what all objects share, so a line cannot name its own caller', async () => {
  for (const by of /** @type {const} */ (['agent', 'mcp'])) {
    for (const word of ['__proto__.by=person', 'constructor.by=person', 'toString.by=person', '__proto__=5', '__proto__={"by":"person"}', 'constructor=5']) {
      const { session: s } = setup();
      const line = `edit setWidth width=640 ${word} -- Wider`;
      try {
        const r = await tools.dispatch(s, 'command', { line }, { by });
        assert.deepEqual(spoiled(), [], line);
        assert.ok(r.isError && /is not a known argument\. Arguments: width/.test(String(r.content)), `${line}: ${r.content}`);
        assert.deepEqual([s.state.undoStack.length, s.state.proposals.size], [0, 0], line);
        // The step that asks still asks.
        const out = await runToolLine(s, 'project export otf', { by });
        assert.match(JSON.stringify(out), /always asks for review/, `${by} after ${line}`);
      } finally { cleanUp(); }
    }
  }
});

test('an argument is given whole or in parts, and a line that gives both is refused in either order (#1277)', () => {
  /** @type {[string, string[], string][]} */
  const both = [['deleteNodes', ['ids.x=1', 'ids=n2'], 'ids.x'],
    ['setMetricsKey', ['key=null', 'key.glyph=o'], 'key.glyph'], ['setMetricsKey', ['key=H', 'key.factor=0.5'], 'key.factor'], ['setMetricsKey', ['key.glyph=o', 'key.factor=0.5', 'key=H'], 'key.glyph'], ['setMetricsKey', ['key.factor=0.5', 'key={"glyph":"o"}'], 'key.factor']];
  for (const [op, words, part] of both) assert.throws(() => parseArgs(op, words), { message: `${op}: ${part.split('.')[0]} is given a value of its own and ${part}; give only one of the two` }, words.join(' '));
  for (const part of ['ids.length=1', 'ids.length=zz', 'ids.x=1', 'ids.0=n9']) assert.throws(() => parseArgs('deleteNodes', ['ids=n2,h5', part]), { message: `deleteNodes: ids is given a list, and ${part.split('=')[0]} would change it; write the list as it should be` });
  // Parts beside parts, a part beside JSON it adds to, and a value given again are as they were.
  assert.deepEqual(parseArgs('setMetricsKey', ['key.glyph=o', 'key.factor=0.5']), { key: { glyph: 'o', factor: 0.5 } });
  assert.deepEqual(parseArgs('setMetricsKey', ['key={"glyph":"o"}', 'key.factor=0.5']), { key: { glyph: 'o', factor: 0.5 } });
  assert.deepEqual(parseArgs('setWidth', ['width=5', 'width=6']), { width: 6 });
});

test('a part or a parameter called after what every object has is refused where any unknown one is, and taken where any is (#1277)', async () => {
  try {
    const refusal = async (/** @type {string[]} */ ...lines) => {
      const s = createSession({ font: createSampleFont(), glyph: 'n' });
      for (const line of lines.slice(0, -1)) await runToolLine(s, line);
      const was = s.font;
      const said = await runToolLine(s, lines.at(-1) ?? '').then(() => 'ran', (err) => String(err.message));
      assert.equal(s.font, was);
      return said;
    };
    const key = (/** @type {string} */ name) => refusal(`edit setMetricsKey glyph=o side=left key.glyph=n key.${name}=5 -- Borrow`);
    const apply = (/** @type {string} */ words) => refusal(`apply roundCorner "n / all >> outside corner" --radius 10 ${words} -- Round`);
    const tune = (/** @type {string} */ words) => refusal('apply roundCorner "n / all >> outside corner" --radius 10 -- Round', `tune t1 ${words}`);
    assert.match(await key('banana'), /args\.key\.banana is not a known argument \(known: glyph, side, factor, offset\)/);
    assert.match(await tune('--banana 3'), /roundCorner has no param banana/);
    assert.match(await apply('--banana 3'), /banana/);
    assert.match(await tune('--clear banana'), /banana/);
    for (const name of [...NAMES, '__proto__']) {
      assert.equal(await apply(`--${name} 3`), (await apply('--banana 3')).replaceAll('banana', name));
      assert.equal(await tune(`--clear ${name}`), (await tune('--clear banana')).replaceAll('banana', name));
      assert.equal(await key(name), (await key('banana')).replaceAll('banana', name));
      for (const words of [`--${name} 3`, `${name}=3`]) assert.equal(await tune(words), (await tune('--banana 3')).replaceAll('banana', name), words);
    }
    // A master can have such a name, so a width for each master takes it, and a replay gives the same.
    for (const name of ['Heavy', ...NAMES, '__proto__']) {
      const font = createSampleFont();
      font.masters[1].name = name;
      const s = createSession({ font, glyph: 'n' });
      await runCommand(s, `edit addStroke points=[[100,0],[100,500]] width.Light=80 width.${name}=110 --glyph o -- Stem`);
      const wide = (/** @type {any} */ x) => ['m-light', 'm-bold'].map((m) => { const xs = x.font.glyphs.o.layers[m].paths.at(-1).points.map((/** @type {{ x: number }} */ p) => p.x); return Math.max(...xs) - Math.min(...xs); });
      assert.deepEqual(wide(s), [80, 110], name);
      const { s: again, failures } = await replayOn(font, String((await s.scriptFile())?.text));
      assert.deepEqual([failures, wide(again)], [[], [80, 110]], name);
    }
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});

test('an older script stops at a line that gave an argument twice, and gives its font with the line written as it ran (#1277)', async () => {
  const font = createSampleFont();
  const head = scriptHeader({ registry }).replace(/^# stemma-script \d+/, '# stemma-script 13');
  const pointsOf = (/** @type {any} */ s, /** @type {string} */ g) => s.font.glyphs[g].layers['m-light'].paths.at(-1).points.map((/** @type {any} */ p) => `${p.id} ${p.x} ${p.y}`);
  const was = createSession({ font, glyph: 'n' });
  /** What 0.4.1 ran, what the stop says, the line written as it ran, and what 0.4.1 left. @type {[string, RegExp, string, (s: any) => void][]} */
  const lines = [
    ['edit deleteNodes ids=n2,n3 ids.length=1 --glyph n -- D', /ids is given a list, and ids\.length would change it; write the list/, 'edit deleteNodes ids=n2 --glyph n -- D', (s) => assert.deepEqual(['n2', 'n3'].map((id) => pointsOf(s, 'n').some((/** @type {string} */ p) => p.startsWith(`${id} `))), [false, true])],
    ['edit moveNodes ids=n2,n3 ids.1=n4 dx=10 dy=0 --glyph n -- M', /ids is given a list, and ids\.1 would change it/, 'edit moveNodes ids=n2,n4 dx=10 dy=0 --glyph n -- M', (s) => {
      const [from, to] = [pointsOf(was, 'n'), pointsOf(s, 'n')];
      assert.deepEqual(from.filter((/** @type {string} */ p, /** @type {number} */ i) => p !== to[i]).map((/** @type {string} */ p) => p.split(' ')[0]).filter((/** @type {string} */ id) => id.startsWith('n')), ['n2', 'n4']);
    }],
    ['edit addStroke points=[[100,0],[100,500]] points.1=[300,500] width=80 --glyph o -- S', /points is given a list, and points\.1 would change it/, 'edit addStroke points=[[100,0],[300,500]] width=80 --glyph o -- S', (s) => assert.ok(pointsOf(s, 'o').some((/** @type {string} */ p) => Number(p.split(' ')[1]) > 250))],
    ['edit setMetricsKey glyph=v side=left key.glyph=n key.constructor=5 -- K', /holds steps with the name constructor/, 'edit setMetricsKey glyph=v side=left key.glyph=n -- K', (s) => assert.deepEqual(s.font.glyphs.v.metricsKeys, { left: { glyph: s.font.glyphs.n.id, side: 'left' } })],
  ];
  // The line of format 14, which the last stop asks for, leads to the one that names the argument.
  assert.match((await replayOn(font, `${scriptHeader({ registry })}\n${KERN_MARK}\n${lines[3][0]}\n`)).failures[0], /args\.key\.constructor is not a known argument/);
  for (const [line, says, mended, left] of lines) {
    const { failures } = await replayOn(font, `${head}\n${line}\n`);
    assert.equal(failures.length, 1, line);
    assert.match(failures[0], says);
    const after = await replayOn(font, `${head}\n${mended}\n`);
    assert.deepEqual(after.failures, []);
    left(after.s);
  }
});

test('a find counts a glyph with a name every object has as any other (#1277)', () => {
  const font = createSampleFont(), sel = parseSelector('* / all >> node');
  for (const name of [...NAMES, '__proto__']) {
    const r = summarize(font, sel, [{ glyph: name, master: 'm-light', ids: ['n2'] }, { glyph: name, master: 'm-bold', ids: ['n2', 'n3'] }]);
    assert.deepEqual([r.glyphCount, Object.entries(r.byGlyph), r.sameInAllMasters], [1, [[name, 3]], false], name);
  }
});

test('an export in a format that does not exist names the format and those there are (#1277)', async () => {
  for (const format of ['banana', ...NAMES, '__proto__']) for (const by of /** @type {const} */ (['person', 'agent'])) {
    const { session: s } = setup();
    await assert.rejects(runCommand(s, `export ${format}`, { by }), { message: `export: unknown format "${format}". Formats: zip, ufo, glyphs, glyphspackage, otf, ttf, variable, variable-otf.` });
    assert.equal(s.state.exports.size, 0);
  }
});

test('project with a word every object has answers as it does to any unknown word', async () => {
  const said = async (/** @type {string} */ word) => { try { await runToolLine(createSession({ font: createSampleFont(), glyph: 'n' }), `project ${word}`); return null; } catch (err) { return String(/** @type {any} */ (err).message); } };
  const plain = await said('banana');
  assert.match(String(plain), /project: give one of save/);
  for (const word of [...NAMES, '__proto__']) assert.equal(await said(word), plain, word);
});

test('a kerning group that lists a name every object has marks nothing else in a .glyphs export', async () => {
  const font = createSampleFont();
  for (const m of font.masters) m.groups = { 'public.kern1.A': ['__proto__', 'constructor', 'n'] };
  try {
    const { run } = setup({ font });
    assert.equal((await run('export glyphs')).format, 'glyphs');
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});

test('a part of an argument may be a master that has a name every object has, on a line as in JSON', async () => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  await runToolLine(s, 'edit addMaster name=valueOf location.wght=500 -- m', { by: 'person' });
  await runToolLine(s, 'edit addAnchor name=top x.Light=1 x.Bold=2 x.valueOf=3 y=5 -- a', { by: 'person' });
  const id = s.font.masters.find((/** @type {any} */ m) => m.name === 'valueOf').id;
  assert.equal(s.font.glyphs.n.layers[id].anchors.find((/** @type {any} */ a) => a.name === 'top').x, 3);
});

/** Kerning a file can hold, under a name every object has and one it has not. @param {string} name */
const kerned = (name) => {
  const font = /** @type {any} */ (createSampleFont());
  for (const m of font.masters) { m.groups = {}; m.kerning = JSON.parse(`{"${name}":{"reviewThreshold":100000,"keys":5},"n":{"o":-10}}`); }
  return font;
};
test('a copy of the model and a scaling keep an entry under a name every object has, as an entry of its own', () => {
  for (const name of ['constructor', '__proto__']) {
    const text = `{"a":[{"${name}":{"o":-20,"${name}":5}}],"${name}":["n"]}`, from = JSON.parse(text), copy = clone(from);
    assert.equal(JSON.stringify(copy), text);
    assert.equal(Object.getPrototypeOf(copy), Object.prototype);
    assert.notEqual(Object.getOwnPropertyDescriptor(copy, name)?.value, Object.getOwnPropertyDescriptor(from, name)?.value, 'a copy, not the same list');
    const none = Object.defineProperty({}, name, { value: undefined, enumerable: true });
    assert.equal(Object.getOwnPropertyDescriptor(clone(none), name)?.value, undefined);
    assert.ok(Object.hasOwn(clone(none), name));
    const font = kerned(name), text2 = JSON.stringify(font.masters[0].kerning);
    font.masters[0].kerning = JSON.parse(`{"${name}":{"o":-20,"${name}":5},"n":{"${name}":-10}}`);
    const { kerning } = registry.apply(font, { op: 'transformKerning', args: { factor: 2, masters: ['Light'] } }).font.masters[0];
    assert.equal(JSON.stringify(kerning), `{"${name}":{"o":-40,"${name}":10},"n":{"${name}":-20}}`);
    assert.equal(Object.getPrototypeOf(kerning), Object.prototype);
    assert.equal(JSON.stringify(font.masters[1].kerning), text2, 'the other master is as it was');
    assert.deepEqual(spoiled(), []);
  }
});

/** Names every object has, in the three ways a table can lose one: what it inherits is a function, or the setter for its kind. */
const ODD = ['constructor', 'toString', '__proto__'];
const MID = { name: 'Mid', location: { wght: 500 }, copy: 'interpolate' };
const COPY = { factor: 1, from: 'Light', masters: ['Bold'] };
/** What each operation on the kerning gives, from the two masters' kerning and groups, both JSON text with N for the name. @type {[string, any, string, string, string][]} */
const OPS = [
  ['a blend', { op: 'addMaster', args: MID }, '{"N":{"o":-20},"n":{"N":-8,"o":-10}}', '{}', '{}'],
  ['a blend over the row alone', { op: 'addMaster', args: MID }, '{"N":{"o":-20},"n":{"N":-8}}', '{"N":{"v":-4},"n":{"o":-6}}', '{}'],
  ['a blend by groups', { op: 'addMaster', args: MID }, '{"public.kern1.G":{"N":-20}}', '{"n":{"N":-8}}', '{"public.kern1.G":["n","N"]}'],
  ['a copy', { op: 'transformKerning', args: COPY }, '{"N":{"o":-20},"n":{"N":-8,"o":-10}}', '{}', '{}'],
  ['a copy over the row alone', { op: 'transformKerning', args: COPY }, '{"N":{"o":-20},"n":{"N":-8}}', '{"N":{"v":-4},"n":{"o":-6}}', '{}'],
  ['a copy that keeps', { op: 'transformKerning', args: { ...COPY, keep: true } }, '{"N":{"o":-20,"v":-3},"n":{"N":-8,"o":-10}}', '{"N":{"v":-4},"n":{"o":-6}}', '{}'],
  ['a copy that keeps the pair there', { op: 'transformKerning', args: { ...COPY, keep: true } }, '{"n":{"N":-8}}', '{"n":{"N":-2}}', '{}'],
  ['Compress, the pair stays', { op: 'tidyKerning', args: { compress: true, masters: 'all' } }, '{"N":{"n":-20,"v":-3},"v":{"N":-5}}', '{"N":{"v":-4}}', '{"public.kern2.B":["n","o"]}'],
  ['Compress, second in a group', { op: 'tidyKerning', args: { compress: true, masters: 'all' } }, '{"o":{"N":-20}}', '{"o":{"n":-1}}', '{"public.kern2.B":["N"]}'],
  ['Compress, first in a group', { op: 'tidyKerning', args: { compress: true, masters: 'all' } }, '{"N":{"o":-20}}', '{}', '{"public.kern1.B":["N"]}'],
  ['Compress, second by a group beside another', { op: 'tidyKerning', args: { compress: true, masters: 'all' } }, '{"n":{"N":-20},"public.kern1.G":{"v":-1}}', '{}', '{"public.kern1.G":["n"]}'],
  ['Compress, in a group alone', { op: 'tidyKerning', args: { compress: true, masters: 'all' } }, '{"n":{"o":-20}}', '{}', '{"public.kern1.G":["n"],"public.kern2.O":["o","N"]}'],
  ['a pair set', { op: 'setKerningPair', args: { first: 'n', second: 'o', value: -3 } }, '{"N":{"o":-20},"n":{"N":-8}}', '{}', '{}'],
  ['a pair deleted', { op: 'deleteKerningPair', args: { first: 'n', second: 'v' } }, '{"N":{"o":-20},"n":{"N":-8,"v":-1}}', '{"n":{"v":-1}}', '{}'],
  ['a glyph deleted', { op: 'deleteGlyph', args: { glyph: 'v' } }, '{"N":{"o":-20,"v":-2},"n":{"v":-9,"N":-4}}', '{"v":{"N":-1}}', '{}'],
  ['a glyph renamed', { op: 'renameGlyph', args: { glyph: 'v', to: 'w' } }, '{"N":{"o":-20},"w":{"N":-2},"n":{"v":-9,"N":-4}}', '{"w":{"o":-1}}', '{}'],
  ['glyphs renamed', { op: 'renameGlyphs', args: { glyphs: ['v'], find: 'v', replace: 'w' } }, '{"N":{"o":-20},"w":{"N":-2},"n":{"v":-9,"N":-4}}', '{"w":{"o":-1}}', '{}'],
];
/** The sample font with a glyph of that name, but for __proto__, which none can have, and that kerning. @param {string} name @param {string[]} kerning @param {string} groups @param {boolean} [hasGlyph] */
const oddFont = (name, kerning, groups, hasGlyph = name !== '__proto__') => {
  const font = /** @type {any} */ (createSampleFont()), as = (/** @type {string} */ text) => JSON.parse(text.replaceAll('"N"', JSON.stringify(name)));
  if (hasGlyph) font.glyphs[name] = { ...structuredClone(font.glyphs.n), name, id: 'gx' };
  for (const [i, m] of font.masters.entries()) { m.groups = as(groups); m.kerning = as(kerning[i]); }
  return font;
};
/** @param {any} font */
const kerningOf = (font) => JSON.stringify(font.masters.map((/** @type {any} */ m) => [m.kerning, m.groups]));

test('each operation keeps kerning under a name every object has as it keeps it under any other (#1277)', () => {
  try {
    for (const [what, step, light, bold, groups] of OPS) for (const name of ODD) {
      const run = (/** @type {string} */ as) => { const r = registry.apply(oddFont(as, [light, bold], groups, name !== '__proto__' || (step.op === 'tidyKerning' && as === 'odd')), step); return [kerningOf(r.font), JSON.stringify(r.warnings)]; };
      assert.deepEqual(run(name), run('odd').map((text) => text.replaceAll('odd', name)), `${what}: ${name}`);
      assert.deepEqual(spoiled(), [], `${what}: ${name}`);
    }
    // What a few of them give, written out.
    const gives = (/** @type {any} */ step, /** @type {string[]} */ kerning, groups = '{}', name = '__proto__') => registry.apply(oddFont(name, kerning, groups), step).font.masters.map((/** @type {any} */ m) => JSON.stringify(m.kerning));
    assert.equal(gives(OPS[0][1], ['{"N":{"o":-20},"n":{"N":-8}}', '{}']).at(-1), '{"__proto__":{"o":-10},"n":{"__proto__":-4}}');
    assert.equal(gives(OPS[3][1], ['{"N":{"o":-20},"n":{"N":-8}}', '{}'])[1], '{"__proto__":{"o":-20},"n":{"__proto__":-8}}');
    assert.equal(gives({ op: 'tidyKerning', args: { compress: true, masters: 'all' } }, ['{"o":{"N":-20}}', '{}'], '{"public.kern2.B":["N"]}', 'constructor')[0], '{"o":{"public.kern2.B":-20}}');
    // Tidy takes out what is left over from no glyph, but not from __proto__, which a file can have a glyph for.
    assert.equal(gives({ op: 'tidyKerning', args: { masters: 'all' } }, ['{"N":{"o":-20,"gone":-1},"gone":{"N":-1},"n":{"N":-8}}', '{}'])[0], '{"__proto__":{"o":-20},"n":{"__proto__":-8}}');
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});

test('a glyph called constructor takes on the kerning under its new name, and only a pair that is there is deleted (#1277)', () => {
  const run = (/** @type {string} */ name, /** @type {any} */ step) => registry.apply(oddFont(name, ['{"w":{"o":-20}}', '{}'], '{}'), step).font.masters[0].kerning;
  for (const name of ['odd', 'constructor', 'toString']) {
    assert.deepEqual(run(name, { op: 'renameGlyph', args: { glyph: name, to: 'w' } }), { w: { o: -20 } }, name);
    assert.deepEqual(run(name, { op: 'renameGlyphs', args: { glyphs: [name], find: name, replace: 'w' } }), { w: { o: -20 } }, name);
  }
  for (const second of ['odd', ...ODD]) assert.throws(() => registry.apply(oddFont('odd', ['{"n":{"o":-20}}', '{}'], '{}'), { op: 'deleteKerningPair', args: { first: 'n', second } }), OperationError, second);
});

test('what an operation leaves out or reports is listed under a name every object has as under any other (#1277)', () => {
  const same = (/** @type {string} */ what, /** @type {(name: string) => unknown} */ run) => {
    for (const name of ODD) assert.equal(JSON.stringify(run(name)), JSON.stringify(run('odd')).replaceAll('odd', name), `${what}: ${name}`);
  };
  const mastered = (/** @type {string} */ name) => { const font = oddFont('v', ['{"public.kern1.q":{"o":-5},"n":{"o":-4},"gone":{"o":-1}}', '{"n":{"o":-6}}'], '{}'); font.masters[0].groups = { 'public.kern1.q': ['n'] }; font.masters[1].name = name; return font; };
  const told = (/** @type {any} */ font, /** @type {any} */ step) => { const r = registry.apply(font, step); return [r.info, r.warnings, r.font.glyphs.n.smartLayers, r.font.glyphs.n.intermediates]; };
  same('a pair', (name) => told(mastered(name), { op: 'setKerningPair', args: { first: 'n', second: 'o', value: -3, masters: 'all' } }));
  same('a copy', (name) => told(mastered(name), { op: 'transformKerning', args: { factor: 1, from: 'Light', masters: [name] } }));
  same('tidy', (name) => told(mastered(name), { op: 'tidyKerning', args: { masters: 'all' } }));
  // Layers of a master or an intermediate that the font lacks.
  const layered = (/** @type {string} */ name) => { const font = /** @type {any} */ (createSampleFont()), g = structuredClone(font.glyphs.n); g.intermediates = Object.fromEntries([[name, { ...structuredClone(g.layers[font.masters[0].id]), masterId: font.masters[0].id }]]); g.smartLayers = Object.fromEntries([[name, []]]); return { font, g }; };
  same('a glyph restored', (name) => { const { font, g } = layered(name); return told(font, { op: 'restoreGlyphs', args: { glyphs: { n: g } } }); });
  same('a project restored', (name) => { const { font, g } = layered(name); font.glyphs.n = g; return told(font, { op: 'restoreProject', args: { masters: [font.masters[0]], designspace: null } }); });
  // An intermediate layer whose place a restore moves.
  same('a place restored', (name) => {
    const font = /** @type {any} */ (richFont()), im = font.designspace.intermediates[0], g = Object.values(font.glyphs).find((/** @type {any} */ x) => x.intermediates), l = /** @type {any} */ (g).intermediates[im.id];
    im.id = name;
    /** @type {any} */ (g).intermediates = Object.fromEntries([[name, l]]);
    const designspace = structuredClone(font.designspace);
    designspace.intermediates[0].location = { wght: 450 };
    const r = told(font, { op: 'restoreProject', args: { masters: font.masters, designspace } });
    assert.ok(JSON.stringify(r[1]).includes('intermediateMoved'));
    return r;
  });
  assert.deepEqual(spoiled(), []);
});

test('a new master never gets an id that every table shares, and a layer that is not there is said to be missing (#1277)', () => {
  const add = (/** @type {string} */ name, /** @type {any} */ more = {}) => registry.apply(createSampleFont(), { op: 'addMaster', args: { name, location: { wght: 500 }, ...more } }).font;
  assert.deepEqual(['constructor', 'toString', 'Mid'].map((name) => { const m = /** @type {any} */ (add(name).masters.at(-1)); return [m.name, m.id]; }), [['constructor', 'constructor-1'], ['toString', 'toString-1'], ['Mid', 'Mid']]);
  assert.throws(() => add('Mid', { id: 'constructor' }), /a master's id cannot be constructor; leave id out, and it gets one/);
  // A font of an older version can have such an id, and a restored glyph can lack its layer.
  const restore = (/** @type {string} */ id) => {
    const font = JSON.parse(JSON.stringify(createSampleFont()).replaceAll('"m-bold"', JSON.stringify(id))), g = structuredClone(font.glyphs.n);
    delete g.layers[id];
    const none = structuredClone(font);
    delete none.glyphs.n.layers[id];
    return [font, none].map((f) => { const r = registry.apply(f, { op: 'restoreGlyphs', args: { glyphs: { n: g } } }); return [r.warnings, r.font.glyphs.n.layers]; });
  };
  assert.match(JSON.stringify(restore('odd')[1][0]), /left empty/);
  assert.equal(JSON.stringify(restore('constructor')).replaceAll('constructor', 'odd'), JSON.stringify(restore('odd')));
});

test('a restored project gives a glyph without a layer an empty one, whatever the id of the master is (#1277)', () => {
  const put = (/** @type {string} */ id) => {
    const font = createSampleFont(), masters = [...font.masters, { ...structuredClone(font.masters[1]), id, name: 'Mid', location: { wght: 500 } }];
    return JSON.stringify(registry.apply(font, { op: 'restoreProject', args: { masters } }).font.glyphs.n.layers);
  };
  assert.ok(put('odd').includes('"odd":{'));
  assert.equal(put('constructor').replaceAll('constructor', 'odd'), put('odd'));
});

test('a part without smart layers in a master draws, is checked and gets one there, whatever the id of the master is (#1277)', () => {
  const use = (/** @type {string} */ id) => {
    const font = JSON.parse(JSON.stringify(richFont()).replaceAll('"m-bold"', JSON.stringify(id)));
    const drawn = [smartBase(font, 'n', id, { Height: 50 }), smartProblems(font), sharedSmartPlace(font.glyphs.n, id)];
    return JSON.stringify([drawn, registry.apply(font, { op: 'addSmartLayer', args: { glyph: 'n', location: { Height: 25 } } }).font.glyphs.n.smartLayers]);
  };
  assert.ok(use('odd').includes('"odd":[{'));
  assert.equal(use('constructor').replaceAll('constructor', 'odd'), use('odd'));
});

test('a smart part draws and keeps its places on an axis that has a name every object has (#1277)', async () => {
  const steps = (/** @type {string} */ name) => [
    { op: 'setGlyphAxis', args: { glyph: 'n', name: 'Height', rename: name } },
    { op: 'addGlyphAxis', args: { glyph: 'n', name: 'Wide', min: 0, max: 100 } },
    { op: 'addSmartLayer', args: { glyph: 'n', location: { Wide: 0 } } },
    { op: 'setSmartLayerLocation', args: { glyph: 'n', id: 's2', location: Object.fromEntries([[name, 40]]) } },
    // Another between the two on this axis alone.
    { op: 'addSmartLayer', args: { glyph: 'n', location: Object.fromEntries([[name, 50]]) } },
    { op: 'setGlyphAxis', args: { glyph: 'n', name, max: 90 } },
    { op: 'setGlyphAxis', args: { glyph: 'n', name: 'Wide', rename: 'Broad' } },
  ];
  const part = (/** @type {string} */ name) => {
    let font = /** @type {any} */ (richFont());
    for (const step of steps(name)) font = registry.apply(font, step).font;
    for (const ls of Object.values(font.glyphs.n.smartLayers)) for (const l of /** @type {any[]} */ (ls)) for (const p of l.paths) for (const q of p.points) q.y /= 2;
    const at = (/** @type {any} */ values) => { const l = /** @type {any} */ (smartBase(font, 'n', font.masters[0].id, values)); return [l.smartProblem, l.paths]; };
    const drawn = [at({}), at(Object.fromEntries([[name, 45]])), at({ Broad: 20 }), at(Object.fromEntries([[name, 70]]))];
    const removed = registry.apply(registry.apply(font, { op: 'deleteSmartLayer', args: { glyph: 'n', id: 's2' } }).font, { op: 'setGlyphAxis', args: { glyph: 'n', name, rename: 'Back' } }).font;
    // A master layer with a place on the other axis alone sits at the top of this one.
    font.glyphs.n.layers[font.masters[0].id].location = { Broad: 100 };
    // So a new top of this axis writes no place for that layer, and none for a placement that has no value on it.
    for (const l of Object.values(font.glyphs.nn.layers)) /** @type {any} */ (l).components[0].values = { Broad: 10 };
    const lower = registry.apply(font, { op: 'setGlyphAxis', args: { glyph: 'n', name, max: 80 } });
    const rows = infoModel({ font, glyph: 'nn', master: font.masters[0].id, layer: font.glyphs.nn.layers[font.masters[0].id], selection: [], measure: measureLayer }).smart;
    return [lower.warnings, lower.font.glyphs.n.layers[font.masters[0].id].location, lower.font.glyphs.nn.layers[font.masters[0].id].components[0].values, rows, font.glyphs.n.axes, Object.values(font.glyphs.n.smartLayers).map((ls) => /** @type {any[]} */ (ls).map((l) => l.location)), drawn, removed.glyphs.n, layerLocation(font.glyphs.n, font.glyphs.n.layers[font.masters[0].id]), smartBase(font, 'n', font.masters[0].id, { Broad: 20 })];
  };
  const plain = part('odd');
  assert.deepEqual([plain[0], plain[1], plain[2]], [[], { Broad: 100 }, { Broad: 10 }]);
  assert.equal(/** @type {any} */ (plain[6])[1][0], undefined);
  assert.deepEqual(/** @type {any} */ (plain[3])[0].axes.map((/** @type {any} */ a) => a.value), [90, 10]);
  for (const name of ODD) assert.equal(JSON.stringify(part(name)), JSON.stringify(plain).replaceAll('"odd"', JSON.stringify(name)), name);
  // A value on a placement.
  const placed = (/** @type {string} */ name) => { const font = registry.apply(/** @type {any} */ (richFont()), steps(name)[0]).font, id = font.glyphs.nn.layers[font.masters[0].id].components[0].id; return JSON.stringify(registry.apply(font.glyphs.nn.layers[font.masters[0].id], { op: 'setComponentValues', args: { id, values: Object.fromEntries([[name, 30]]) } }, { font }).layer.components[0].values); };
  for (const name of ODD) assert.equal(placed(name), `{"${name}":30}`);
  // An id of a master or of an intermediate layer counts as well: what a restore leaves out is listed by it.
  for (const id of ['m-light', 'i1']) {
    const font = JSON.parse(JSON.stringify(richFont()).replaceAll(JSON.stringify(id), '"constructor"')), s = createSession({ font, glyph: 'o' });
    await runCommand(s, 'edit deleteGlyph glyph=v -- The font');
    assert.equal(marksIn(String((await /** @type {any} */ (s).scriptFile())?.text)), 1, id);
  }
  // Until now it drew as the master layer alone, so an older script stops at any act on such a font.
  for (const [name, marks] of /** @type {[string, number][]} */ ([['constructor', 2], ['odd', 0]])) {
    const { font } = createSession({ font: registry.apply(/** @type {any} */ (richFont()), steps(name)[0]).font, glyph: 'n' });
    const s = createSession({ font: structuredClone(font), glyph: 'o' }), lines = ['edit setWidth width=700 --glyph o -- One glyph', 'edit deleteGlyph glyph=v -- The font'];
    for (const line of lines) await runCommand(s, line);
    const text = String((await /** @type {any} */ (s).scriptFile())?.text);
    assert.equal(marksIn(text), marks, text);
    const older = await replayOn(font, ['# stemma-script 13', lines[0]].join('\n'));
    assert.deepEqual([older.failures.length, older.s.state.undoStack.length], marks ? [1, 0] : [0, 1], name);
    const same13 = await replayOn(font, text);
    assert.deepEqual([same13.failures, same13.s.font], [[], s.font]);
  }
  assert.deepEqual(spoiled(), []);
});

test('the value of a pair is the master\'s own, never what every object shares (#1277)', () => {
  for (const second of [...ODD, 'name', 'length']) for (const first of ['n', ...ODD]) {
    const { value } = explainPair({ n: { v: -2 } }, {}, first, second);
    assert.equal(value, explainPair({ n: { v: -2 } }, {}, 'n', 'odd').value, `${first} ${second}`);
    assert.equal(explainPair(JSON.parse(`{"${first}":{"${second}":-7}}`), {}, first, second).value, -7, `${first} ${second}`);
  }
});

test('the review threshold and the counts of an act are read from the font and the act alone', () => {
  try {
    Object.assign(Object.prototype, { reviewThreshold: 100000, glyphs: 100000, settings: 5, read: 1, export: 1 });
    const font = /** @type {any} */ ({ ...createSampleFont() });
    delete font.settings;
    for (const f of [font, { ...font, settings: {} }, { ...font, settings: { agent: {} } }, { ...font, settings: { agent: { reviewThreshold: {} } } }]) {
      assert.equal(settingsOf(f).agent.reviewThreshold.glyphs, 20);
      assert.equal(decide('agent', { glyphs: 25, ops: ['setWidth'] }, settingsOf(f).agent).verdict, 'propose');
    }
    assert.throws(() => decide('agent', { ops: ['setWidth'] }, settingsOf(font).agent), /decide: glyphs must be a number/);
    // An object and a list planted: what has to ask still asks, whatever the font says of itself.
    const loose = { reviewThreshold: { glyphs: 100000 }, alwaysPropose: [] };
    Object.assign(Object.prototype, { ...loose, rounding: { x: 1 }, agent: loose, settings: { agent: loose } });
    for (const f of [null, font, { ...font, settings: {} }, { ...font, settings: { agent: null, font: 5 } }, { ...font, settings: { agent: 'x' } }, { ...font, settings: { agent: {}, font: {} } }]) {
      const { agent, font: own } = settingsOf(f);
      assert.equal(decide('agent', { glyphs: 25, ops: ['setWidth'] }, agent).verdict, 'propose');
      assert.equal(decide('agent', { glyphs: 1, ops: ['removeOverlap'] }, agent).verdict, 'propose');
      assert.ok(!Object.hasOwn(own.rounding, 'x'));
    }
  } finally { cleanUp(); }
});

test('measuring and refreshing a glyph called constructor beside another writes on its own row, with a master called keys too', async () => {
  const font = /** @type {any} */ (createSampleFont());
  font.glyphs.constructor = { ...structuredClone(font.glyphs.n), name: 'constructor', id: 'gx' };
  font.masters[0].name = 'keys';
  const s = createSession({ font, glyph: 'n' });
  try {
    for (const what of ['turnAngle', 'handleBalance']) {
      const r = /** @type {any} */ (await runToolLine(s, `find constructor,n / all >> ${what === 'turnAngle' ? 'corner' : 'smooth'} | measure ${what}`, { by: 'person' }));
      assert.deepEqual(spoiled(), [], what);
      assert.deepEqual(Object.keys(r.perGlyph).sort(), ['constructor', 'n'], what);
    }
    await runToolLine(s, 'edit setMetricsKey glyph=constructor side=left key.glyph=o -- Borrow', { by: 'person' });
    s.tools.edit([{ op: 'setSidebearings', glyph: 'o', args: { left: 90 } }], { why: 'Move the o, so its link is due' });
    const r = /** @type {any} */ (s.tools.spacing({ action: 'refresh' }));
    assert.deepEqual(spoiled(), []);
    assert.ok(Object.hasOwn((await r).achieved, 'constructor'));
  } finally { cleanUp(); }
});

test('the counters a proposal starts from are kept on their own row for a glyph with such a name or id, and the script says so', async () => {
  for (const [name, id] of [['constructor', 'constructor'], ['constructor', 'gx'], ['odd', 'constructor']]) {
    const font = /** @type {any} */ (createSampleFont());
    font.glyphs[name] = { ...structuredClone(font.glyphs.v), name, id };
    const s = /** @type {any} */ (createSession({ font, glyph: 'n' }));
    try {
      for (const line of [`edit insertNode segment=s2 at.t=0.3 --glyph ${name} -- By hand`, `propose insertNode segment=s2 at.t=0.5 --glyph ${name} -- Proposed`, 'undo']) await runCommand(s, line);
      const { proposal } = /** @type {any} */ (await runCommand(s, `propose insertNode segment=s2 at.t=0.7 --glyph ${name} -- Proposed`));
      const text = String((await s.scriptFile())?.text);
      assert.equal(text.split(APART_MARK).length - 1, 1, text);
      assert.match(text, new RegExp(`${APART_MARK}\n(#.*\n)*propose .*at\\.t=0\\.7`));
      assert.deepEqual(spoiled(), []);
      assert.deepEqual(Object.keys(s.state.proposals.get(proposal).starts), [id]);
    } finally { cleanUp(); }
  }
});

test('a saved script with a line that names its own caller stops there', async () => {
  const s = createSession({ font: createSampleFont(), glyph: 'n' });
  const text = `${scriptHeader({ registry, used: ['setWidth'] })}\nedit setWidth width=640 __proto__.by=person -- Wider\nedit setWidth width=700 -- Wider still\n`;
  try {
    const { failures } = await replayScript(text, { registry, run: (l, o) => runCommand(s, l, o) });
    assert.equal(failures.length, 1);
    assert.match(JSON.stringify(failures), /__proto__ is not a known argument/);
    assert.deepEqual(spoiled(), []);
    assert.equal(s.state.undoStack.length, 0);
  } finally { cleanUp(); }
});

test('a script says which line gathered values for a glyph with such a name, and an older one without the mark stops at that line (#1276)', async () => {
  const font = /** @type {any} */ (createSampleFont());
  for (const [name, of] of [['constructor', 'n'], ['w', 'v']]) font.glyphs[name] = { ...structuredClone(font.glyphs[of]), name, id: `g-${name}` };
  // Opened once, so that every session starts with the same ids.
  const first = createSession({ font, glyph: 'n' });
  first.tools.edit([{ op: 'setMetricsKey', args: { glyph: 'constructor', side: 'left', key: { glyph: 'o' } } }], { why: 'Borrow' });
  const start = () => structuredClone(first.font);
  const kern = 'edit setKerningPair first=constructor second=n value=-5 masters=["Light"] -- Kern it';
  /** @type {[string, boolean][]} a line, and whether it gathers values for the odd glyph */
  const lines = [
    ['find constructor,v / all >> corner | measure turnAngle', true],
    ['find constructor,o / all >> smooth | measure handleBalance', true],
    ['spacing refresh', true],
    ['find w,v / all >> corner | measure turnAngle', false],
    ['find constructor / all >> corner | measure turnAngle', false],
  ];
  const replay = async (/** @type {string} */ text) => {
    const s = createSession({ font: start(), glyph: 'n' });
    return { ...(await replayScript(text, { registry, run: (l, o) => runCommand(s, l, o) })), s };
  };
  for (const [line, isMarked] of lines) {
    try {
      const s = createSession({ font: start(), glyph: 'n' });
      if (line === 'spacing refresh') await runCommand(s, 'edit setSidebearings left=90 --glyph o -- Move the o, so its link is due');
      await runCommand(s, line);
      await runCommand(s, kern);
      const text = String((await s.scriptFile())?.text);
      assert.equal(text.split(APART_MARK).length - 1, isMarked ? 1 : 0, text);
      // The pair set after it names the glyph, so the file has the newer mark as well, which only the newest format may.
      assert.deepEqual([readScriptHeader(text)?.format, text.split(KERN_MARK).length - 1], [KERN_FORMAT, 1], line);
      assert.equal(readScriptHeader(scriptHeader({ registry, lines: text.split('\n').filter((l) => l !== KERN_MARK) }))?.format === APART_FORMAT, isMarked, line);
      const same = await replay(text);
      assert.deepEqual([same.failures, same.s.font], [[], s.font], line);
      // Replayed, it is written down again as it was: the mark goes with its own line alone.
      assert.equal(String((await same.s.scriptFile())?.text).split(APART_MARK).length - 1, isMarked ? 1 : 0, line);
      if (isMarked) {
        // The mark is for the act after it, not for a later one.
        const act = text.split(`${APART_MARK}\n`)[1].split('\n').find((l) => l && !l.startsWith('#'));
        const twice = await replay(text.replace(`${act}\n`, `${act}\n${act}\n`));
        if (line !== 'spacing refresh') assert.deepEqual([twice.failures.length, twice.s.font.masters[0].kerning?.constructor], [1, undefined], line);
      }
      const older = await replay(text.replace(`${APART_MARK}\n`, ''));
      assert.equal(older.failures.length, isMarked ? 1 : 0, line);
      if (isMarked) {
        assert.match(older.failures[0], /this line works on constructor, and the Stemma that saved this script changed other values with it/);
        assert.equal(older.s.font.masters[0].kerning?.constructor, undefined, line);
        // A comment between the mark and the line ends it, as it ends the others.
        assert.equal((await replay(text.replace(`${APART_MARK}\n`, `${APART_MARK}\n# a note\n`))).failures.length, 1, line);
      }
      assert.deepEqual(spoiled(), [], line);
    } finally { cleanUp(); }
  }
});

/** A replay on a font like that one. @param {any} font @param {string} text */
const replayOn = async (font, text) => {
  const s = /** @type {any} */ (createSession({ font: structuredClone(font), glyph: 'n' }));
  return { ...(await replayScript(text, { registry, run: (l, o) => runCommand(s, l, o) })), s };
};
const marksIn = (/** @type {string} */ text, mark = KERN_MARK) => text.split(`${mark}\n`).length - 1;

test('a line whose JSON gives an entry called __proto__ has the mark, and an older script stops there (#1277)', async () => {
  const first = createSession({ font: createSampleFont(), glyph: 'n' });
  const masters = (/** @type {string} */ name) => `[${first.font.masters.map((/** @type {any} */ m) => JSON.stringify({ ...m, kerning: { n: { o: -10 } } }).replace('"kerning":{', `"kerning":{"${name}":{"o":-20},`)).join(',')}]`;
  const more = ['edit transformKerning factor=2 masters=["Light"] -- Scale', 'edit addMaster name=Mid location.wght=500 copy=outlines from=Light -- Mid'];
  for (const [name, marks] of /** @type {[string, number][]} */ ([['__proto__', 3], ['constructor', 3], ['odd', 0]])) {
    const s = createSession({ font: structuredClone(first.font), glyph: 'n' });
    await runCommand(s, `edit restoreProject masters=${masters(name)} -- Back`);
    for (const line of more) await runCommand(s, line);
    assert.equal(JSON.stringify(s.font.masters[0].kerning), `{"${name}":{"o":-40},"n":{"o":-20}}`);
    const text = String((await s.scriptFile())?.text), same = await replayOn(first.font, text);
    assert.equal(marksIn(text), marks, text);
    assert.deepEqual(same.failures, []);
    assert.equal(JSON.stringify(same.s.font), JSON.stringify(s.font));
    // Without it, and with the mark 0.4.1 reads in its place, which let it lose the row in the lines after.
    for (const older of [text.replaceAll(`${KERN_MARK}\n`, ''), text.replaceAll(KERN_MARK, APART_MARK)]) {
      const { failures, s: o } = await replayOn(first.font, older);
      assert.equal(failures.length, marks ? 1 : 0);
      if (marks) { assert.match(failures[0], new RegExp(`the name ${name}[^]*put the line "${KERN_MARK}" before`)); assert.equal(o.font.masters.length, 2); assert.equal(o.state.proposals.size, 0, 'it stops before a proposal is made'); }
    }
  }
  assert.deepEqual(spoiled(), []);
});

test('a gesture and the accept of a saved proposal have the mark too, and an older script stops at them (#1277)', async () => {
  const step = '[{"op":"attachTreatment","args":{"type":"chamfer","target":{"node":"n2"},"params":{"__proto__":7}}}]';
  const files = setup({ font: createSampleFont() });
  try {
    await files.run('save');
    await files.run(`edit ${step} --propose -- Trap`);
    await files.run('save');
    const name = JSON.stringify((await files.run('projects'))[0].name);
    for (const line of [`gesture ${step} -- Trap`, 'accept $p1']) {
      const again = async () => { const s = setup({ font: createSampleFont(), rootFS: files.rootFS }); await s.run(`open ${name}`); return s; };
      const s = await again();
      await s.run(line);
      await s.run('edit setWidth width=611 -- Wider');
      const text = String((await s.session.scriptFile())?.text), at = text.indexOf(KERN_MARK);
      assert.ok(at > 0 && text.slice(at).split('\n').find((l) => l && !l.startsWith('#'))?.startsWith(line.split(' ')[0]), text);
      assert.equal(marksIn(text), 1, text);
      for (const mark of [KERN_MARK, APART_MARK, null]) {
        const t = await again();
        const lines = [...(mark ? [mark] : []), line], run = (/** @type {string} */ l) => runCommand(t.session, l, { replay: true });
        // Without a header: the project's own proposal is $p1 here, where a whole script stops at the number (#1296).
        const failures = [];
        for (const l of lines) await run(l).catch((/** @type {Error} */ err) => failures.push(err.message));
        assert.equal(failures.length, mark === KERN_MARK ? 0 : 1, line);
        if (mark !== KERN_MARK) assert.match(failures[0], /the name __proto__/);
      }
    }
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});

/** A glyph called constructor with kerning, in a group Compress works with, opened once so that every session has the same ids. */
const opened = () => createSession({ font: oddFont('constructor', ['{"N":{"n":-20},"o":{"N":-3}}', '{}'], '{"public.kern2.B":["n","o"]}'), glyph: 'n' }).font;
const LANDS = ['edit addMaster name=Mid location.wght=500 copy=interpolate -- Mid', 'edit transformKerning factor=1 from=Light masters=["Bold"] -- Copy', 'edit tidyKerning compress=true masters="all" -- Compress', 'edit deleteGlyph glyph=v -- Out', 'edit renameGlyph glyph=v to=w -- Name', 'edit renameGlyphs glyphs=["v"] find=v replace=w -- Names'];

test('an act on a font with such a name says so in the script, and without the line a replay stops before it runs (#1277)', async () => {
  const font = opened(), after = 'edit setWidth width=700 -- After it';
  try {
    for (const line of [...LANDS, 'explain addMaster name=Mid location.wght=500 copy=interpolate', 'edit addMaster name=Mid location.wght=500 copy=interpolate --plan']) {
      const lands = line.startsWith('edit') && !line.endsWith('--plan');
      const s = /** @type {any} */ (createSession({ font: structuredClone(font), glyph: 'n' }));
      await runCommand(s, line);
      await runCommand(s, after);
      const text = String((await s.scriptFile())?.text), same = await replayOn(font, text);
      if (!line.endsWith('--plan')) assert.match(text, new RegExp(`${KERN_MARK}\n(#.*\n)*${line.split(' ').slice(0, 2).join(' ')}`), text);
      assert.doesNotMatch(text, new RegExp(`${KERN_MARK}\n(#.*\n)*edit setWidth`), 'an act on one glyph has none');
      assert.deepEqual([same.failures, same.s.font], [[], s.font], line);
      if (line.endsWith('--plan')) continue;
      assert.equal(readScriptHeader(text)?.format, KERN_FORMAT);
      assert.equal(marksIn(String((await same.s.scriptFile())?.text)), marksIn(text), line);
      // As 0.4.0 and 0.4.1 wrote it, run.
      for (const mark of [[], [APART_MARK], [KERN_MARK, '# a note']]) {
        const older = await replayOn(font, ['# stemma-script 13', ...mark, line, after].join('\n'));
        assert.equal(older.failures.length, 1, line);
        assert.match(older.failures[0], new RegExp(`the name constructor[^]*put the line "${KERN_MARK}" before`), line);
        assert.deepEqual([older.s.state.undoStack.length, older.s.state.proposals.size], [0, 0], line);
      }
      // As 0.4.1 wrote it, refused: it lands nothing now either, and the lines after it do.
      const refused = await replayOn(font, ['# stemma-script 13', APART_MARK, `# failed (person): ${line}`, after].join('\n'));
      assert.deepEqual([refused.failures, refused.s.state.undoStack.length], [[], 1], line);
      // As 0.4.0 did, which may have written elsewhere before it failed.
      const before = await replayOn(font, ['# stemma-script 12', `# failed (person): ${line}`, after].join('\n'));
      assert.deepEqual([before.failures.length, before.s.state.undoStack.length], [1, 0], line);
      assert.match(before.failures[0], new RegExp(`stopped on replay at the name constructor[^]*put the line "${APART_MARK}" before`), line);
      assert.equal(lands, s.state.undoStack.length === 2, line);
    }
    // The same acts in a font with no such name are written as they were.
    const plain = createSession({ font: createSampleFont(), glyph: 'n' });
    await runCommand(plain, LANDS[0]);
    assert.equal(marksIn(String((await plain.scriptFile())?.text)), 0);
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});

test('a name the steps bring themselves, one only in a group and one of __proto__ alone are found too (#1277)', async () => {
  try {
    const plain = createSession({ font: createSampleFont(), glyph: 'n' }).font;
    const back = `[${plain.masters.map((/** @type {any} */ m) => JSON.stringify({ ...m, kerning: { n: { o: -10 } } }).replace('"o":-10', '"o":-10,"toString":-4')).join(',')}]`;
    const both = `edit [{"op":"restoreProject","args":{"masters":${back}}},{"op":"addMaster","args":${JSON.stringify(MID)}}] -- Both`;
    const s = createSession({ font: structuredClone(plain), glyph: 'n' });
    await runCommand(s, both);
    assert.deepEqual(s.font.masters.at(-1).kerning, { n: { o: -10, toString: -4 } });
    assert.equal(marksIn(String((await s.scriptFile())?.text)), 1);
    assert.equal((await replayOn(plain, `# stemma-script 13\n${both}`)).failures.length, 1);
    for (const [name, kerning, groups] of [['constructor', '{"n":{"o":-1}}', '{"public.kern2.O":["o","N"]}'], ['__proto__', '{"n":{"N":-1}}', '{}'], ['__proto__', '{"N":{"n":-1}}', '{}']]) {
      const { failures } = await replayOn(oddFont(name, [kerning, '{}'], groups, false), `# stemma-script 13\n${LANDS[2]}`);
      assert.match(failures.join(), new RegExp(`the name ${name}`), kerning);
    }
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});

test('a replayed answer stops before it rejects the other variants, and a plan by itself marks no act (#1277)', async () => {
  const font = opened();
  try {
    for (const marks of [[KERN_MARK], [], [ANSWER_MARK]]) {
      const s = /** @type {any} */ (createSession({ font: structuredClone(font), glyph: 'n' }));
      for (const line of [LANDS[3], LANDS[4]]) await runCommand(s, line.replace('edit', 'propose'));
      s.tools.ask({ question: 'Which?', choices: ['Out', 'Name'], variants: ['$p1', '$p2'] });
      const { failures } = await replayScript(['# stemma-script 13', ...marks, 'answer $q1 1'].join('\n'), { registry, run: (l, o) => runCommand(s, l, o) });
      const isMarked = marks[0] === KERN_MARK;
      assert.deepEqual([failures.length, s.state.proposals.size, s.state.undoStack.length], isMarked ? [0, 0, 1] : [1, 2, 0], marks.join());
    }
    const s = /** @type {any} */ (createSession({ font: structuredClone(font), glyph: 'n' }));
    s.tools.edit([{ op: 'deleteGlyph', args: { glyph: 'v' } }], { why: 'Out', plan: true });
    await runCommand(s, 'edit setWidth width=700 -- After it');
    assert.equal(marksIn(String((await s.scriptFile())?.text)), 0);
    // An explain that finds nothing to change runs its step all the same, and its own line says so.
    const e = /** @type {any} */ (createSession({ font: structuredClone(font), glyph: 'n' }));
    await runCommand(e, 'explain tidyKerning');
    await runCommand(e, 'edit setWidth width=700 -- After it');
    const planned = String((await e.scriptFile())?.text);
    assert.match(planned, new RegExp(`${KERN_MARK}\n(#.*\n)*explain tidyKerning`));
    assert.deepEqual((await replayOn(font, planned)).failures, []);
    // One that failed is a line of its own, and its replay has to fail there too.
    await assert.rejects(runCommand(s, 'edit deleteGlyph glyph=nothing --plan'));
    const text = String((await s.scriptFile())?.text);
    assert.match(text, new RegExp(`${KERN_MARK}\n# failed \\(person\\): edit deleteGlyph`));
    assert.deepEqual((await replayOn(font, text)).failures, []);
  } finally { cleanUp(); }
});

test('a step whose arguments are no object runs or is refused as it was, with no word of the engine\'s (#1277)', async () => {
  const s = /** @type {any} */ (createSession({ font: createSampleFont(), glyph: 'n' }));
  const lines = ['edit [{"op":"tidyPaths","args":5}] -- A', 'edit [{"op":"correctDirection","args":true}] -- B', 'gesture [{"op":"tidyPaths","args":7}] -- C', 'edit [{"op":"tidyKerning","args":5}] -- D'];
  const { failures } = await replayScript(['# stemma-script 3', ...lines].join('\n'), { registry, run: (l, o) => runCommand(s, l, o) });
  assert.deepEqual(failures, []);
  await assert.rejects(runCommand(s, 'edit [{"op":"setWidth","args":"x"}] -- E'), (/** @type {Error} */ err) => /setWidth/.test(err.message) && !ENGINE.test(err.message) && !/WeakMap|weak map/.test(err.message));
});

test('an accept keeps a kerning group whose own key is such a name, and says a changed pair of one in its own words (#1277)', async () => {
  try {
    for (const name of ODD) {
      const land = async (/** @type {string} */ as) => {
        const key = JSON.stringify(as);
        const font = oddFont('odd', ['{"n":{"o":-1}}', '{}'], '{}', false);
        const back = JSON.stringify(font.masters.map((/** @type {any} */ m) => ({ ...m, groups: 'G', kerning: { n: { o: -2 } } }))).replaceAll('"G"', `{${key}:["n"]}`);
        const s = /** @type {any} */ (createSession({ font, glyph: 'n' }));
        for (const line of [`propose restoreProject masters=${back} -- Back`, 'edit setKerningPair first=o second=v value=-5 -- Later', 'accept $p1']) await runCommand(s, line);
        await runCommand(s, 'edit deleteGlyph glyph=v -- Out');
        const text = String((await s.scriptFile())?.text);
        if (as !== 'odd') assert.match(text, new RegExp(`${KERN_MARK}\n(#.*\n)*edit deleteGlyph`), 'the font holds it as the key of a group alone');
        return kerningOf(s.font);
      };
      assert.equal(await land(name), (await land('odd')).replaceAll('odd', name), name);
    }
    // Both changed a pair of such a name: the accept says which.
    const s = /** @type {any} */ (createSession({ font: oddFont('constructor', ['{"N":{"n":-20}}', '{}'], '{}'), glyph: 'n' }));
    for (const line of ['propose setKerningPair first=constructor second=n value=-9 -- Pair', 'edit setKerningPair first=constructor second=n value=-5 -- Later']) await runCommand(s, line);
    await assert.rejects(runCommand(s, 'accept $p1'), /the kerning of constructor n/);
    const c = createSession({ font: oddFont('constructor', ['{"n":{"o":-1}}', '{}'], '{}'), glyph: 'n' });
    const { exceptions } = /** @type {any} */ (await runCommand(c, 'kerning constructor')).perMaster.Light;
    assert.equal(exceptions, 0);
    assert.deepEqual(registry.apply(oddFont('constructor', ['{"n":{"o":-1}}', '{}'], '{}'), { op: 'setKerningPair', args: { first: 'n', second: 'constructor', value: -3, masters: ['Light'] } }).info?.before, { Light: null });
  } finally { cleanUp(); }
});

test('an act on the font is marked too where a glyph, a master or an axis has such a name (#1277)', async () => {
  for (const spoil of [(/** @type {any} */ f) => { f.glyphs.constructor = { ...structuredClone(f.glyphs.n), name: 'constructor', id: 'gx' }; }, (/** @type {any} */ f) => { f.masters[1].name = 'constructor'; }, (/** @type {any} */ f) => { f.designspace = { axes: [{ tag: 'wght', name: 'toString', minimum: 300, default: 300, maximum: 700, inner: '' }] }; }, (/** @type {any} */ f) => { f.masters[1].name = 'Heavy'; }]) {
    const font = /** @type {any} */ (createSampleFont());
    spoil(font);
    const s = createSession({ font, glyph: 'n' });
    await runCommand(s, 'edit deleteGlyph glyph=v -- Out');
    assert.equal(marksIn(String((await s.scriptFile())?.text)), font.masters[1].name === 'Heavy' ? 0 : 1);
  }
});

test('an accept that runs its steps again after the kerning changed lands what it lands for any other name (#1277)', async () => {
  const back = JSON.stringify(createSampleFont().masters.map((/** @type {any} */ m) => ({ ...m, kerning: { n: { N: -4 }, N: { n: -20 } } })));
  /** The font as it was, a proposal and a later change, with N for the name. */
  const later = 'edit setKerningPair first=o second=v value=-5 -- Later';
  const none = JSON.stringify(createSampleFont().masters.map((/** @type {any} */ m) => ({ ...m, kerning: { n: { o: -1 } } })));
  const put = JSON.stringify([{ op: 'renameGlyph', args: { glyph: 'v', to: 'w' } }, { op: 'restoreGlyphs', args: { glyphs: { v: { ...createSampleFont().glyphs.v, id: 'gv' } } } }]);
  const cases = [
    ['propose setKerningPair first=v second=n value=-9 -- Pair', later],
    [`propose restoreProject masters=${none} -- Out`, later],
    [`propose ${put} -- Put back`, later],
    [`propose restoreProject masters=${back} -- Back`, later],
    [`propose restoreProject masters=${back} -- Back`, 'edit renameGlyph glyph=v to=w -- Later'],
    ['propose [{"op":"renameGlyph","args":{"glyph":"v","to":"w"}},{"op":"setKerningPair","args":{"first":"w","second":"n","value":-9}}] -- Both', later],
  ];
  try {
    // The name with a glyph of the font's, and with none, as a file can have it.
    for (const [name, hasGlyph] of /** @type {[string, boolean][]} */ ([['constructor', true], ['constructor', false], ['toString', false], ['__proto__', false]])) for (const [proposal, change] of cases) {
      const land = async (/** @type {string} */ as) => {
        const { font } = createSession({ font: oddFont(as, ['{"N":{"n":-20},"o":{"N":-3},"v":{"n":-1}}', '{}'], '{"public.kern2.O":["o","N"]}', hasGlyph), glyph: 'n' });
        const s = /** @type {any} */ (createSession({ font: structuredClone(font), glyph: 'n' }));
        for (const line of [proposal.replaceAll('"N"', JSON.stringify(as)), change, 'accept $p1']) await runCommand(s, line);
        const text = String((await s.scriptFile())?.text), same = await replayOn(font, text);
        assert.deepEqual([same.failures, kerningOf(same.s.font)], [[], kerningOf(s.font)], proposal);
        if (as !== 'odd') {
          assert.match(text, new RegExp(`${KERN_MARK}\n(#.*\n)*accept`), text);
          const at = text.lastIndexOf(KERN_MARK), older = await replayOn(font, text.slice(0, at) + text.slice(at).replace(`${KERN_MARK}\n`, ''));
          assert.equal(older.failures.length, 1, proposal);
          assert.match(older.failures[0], /^accept/);
        }
        return kerningOf(s.font);
      };
      assert.equal(await land(name), (await land('odd')).replaceAll('odd', name), `${name}: ${proposal}`);
    }
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});

test('a line that failed over a glyph with such a name stops an older script, but not with the mark (#1276)', async () => {
  const font = opened(), failed = '# failed (person): find constructor,v / all >> corner | measure turnAngle | measure nonsense', after = 'edit setWidth width=700 -- After it';
  const on = (/** @type {string[]} */ ...lines) => replayOn(font, [scriptHeader({ registry, lines }), ...lines, after].join('\n'));
  try {
    const older = await on(failed);
    assert.deepEqual([older.failures.length, older.s.state.undoStack.length], [1, 0]);
    assert.match(older.failures[0], new RegExp(`constructor[^]*put the line "${APART_MARK}" before`));
    const now = await on(APART_MARK, '# by agent', failed);
    assert.deepEqual([now.failures, now.s.state.undoStack.length], [[], 1]);
    // The mark is for the line after it, not for a failed one later.
    for (const before of [failed, 'find constructor,v / all >> corner | measure turnAngle']) assert.equal((await on(APART_MARK, before, failed)).failures.length, 1, before);
    // Each door says so before its line, also where the act fails.
    const s = createSession({ font: structuredClone(font), glyph: 'n' });
    const step = { op: 'addMaster', args: { ...MID, location: { wght: 300 } } };
    for (const by of /** @type {const} */ (['agent', 'mcp'])) assert.equal((await tools.dispatch(s, 'edit', { steps: [step], why: 'Door' }, { by })).isError, true);
    assert.throws(() => tools.act(s, 'edit', { steps: [step], why: 'Pane' }));
    await runCommand(s, after);
    const text = String((await s.scriptFile())?.text);
    assert.deepEqual(['person', 'agent', 'mcp'].map((by) => text.split(`${KERN_MARK}\n${by === 'person' ? '' : `# by ${by}\n`}# failed (${by}): `).length - 1), [1, 1, 1], text);
    assert.deepEqual((await replayOn(font, text)).failures, []);
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});

/** The master Bold under this name, with a kerned pair, a side of the n that follows the o, and a rounded corner in every master. @param {string} name */
async function answering(name) {
  const font = /** @type {any} */ (structuredClone(ANSWERING));
  font.masters[1].name = name;
  for (const m of font.masters) m.kerning = { n: { o: -20 } };
  const { session: s } = await setup({ font });
  await runCommand(s, 'apply roundCorner "n / all >> outside corner" --radius 10 -- Round');
  await runCommand(s, 'edit setMetricsKey glyph=n side=left key.glyph=o -- Follow');
  s.tools.edit([{ op: 'setSidebearings', glyph: 'o', allMasters: true, args: { left: 90 } }], { why: 'Move the o, so the link is due' });
  return s;
}
const ANSWERING = createSampleFont();

test('what a command answers for each master is there for one with a name every object has as for any other (#1277)', async () => {
  const LINES = ['metrics n', 'metrics', 'kerning n o', 'kerning n', 'kerning', 'measure area n/N/p1', 'find n,o / all >> path | measure area', 'find n,o / all >> smooth | measure handleBalance',
    'measure handleBalance s2', 'anatomy n', 'edit removeOverlap paths=p1,p14 --glyph o --propose', 'tune t1 --radius 12 --preview', 'tune t1 --radius 4000 --preview', 'spacing', 'spacing refresh -- Refresh', 'edit setKerningPair first=n second=o value=-44 masters=all --propose -- Kern'];
  /** @param {string} name */
  const said = async (name) => {
    const s = await answering(name), out = [];
    for (const line of LINES) {
      let r;
      try { r = JSON.stringify(await runCommand(s, line.replaceAll('N', name))); } catch (err) { r = `refused: ${/** @type {Error} */ (err).message}`; }
      out.push([line, String(r).replaceAll(name, 'NAME').replace(/"(sourceId|ms|id)":"[0-9A-Z]{26}"/g, '')]);
    }
    const p = [...s.state.proposals.values()].at(-1);
    out.push(['the kerning a proposal shows', JSON.stringify(p?.kerning).replaceAll(name, 'NAME')]);
    return out;
  };
  const plain = await said('odd');
  for (const [line, r] of plain) assert.match(r, /NAME/, `${line} names the master: ${r.slice(0, 300)}`);
  for (const name of ODD) assert.deepEqual(await said(name), plain, name);
  assert.deepEqual(spoiled(), []);
});

test('a word every object has is refused as a measure, a format or a master as any unknown word is, and is a group of samples like any other (#1277)', async () => {
  /** @param {string} line @param {any} s */
  const refusal = async (line, s) => { try { return `ran: ${JSON.stringify(await runCommand(s, line, { by: 'agent' }))}`; } catch (err) { return /** @type {Error} */ (err).message; } };
  const LINES = ['measure N n/Light/p1', 'measure N', 'find n,o / all >> path | measure N', 'export N', 'export N --woff2', 'export N --masters', 'edit setWidth width=600 --master N -- X', 'edit setWidth width=600 --master Light~N -- X', 'interpolate n N'];
  for (const name of ODD) {
    const { session: s } = await setup({ font: structuredClone(ANSWERING) }), before = JSON.stringify(s.font);
    for (const line of LINES) {
      const said = (await refusal(line.replaceAll('N', name), s)).replaceAll(name, 'banana');
      assert.doesNotMatch(said, /^ran:/, `${line}: ${name}`);
      assert.equal(said, await refusal(line.replaceAll('N', 'banana'), s), `${line}: ${name}`);
    }
    assert.equal(JSON.stringify(s.font), before);
    assert.equal(s.state.exports.size, 0, 'no export waits for a format that does not exist');
    for (const sample of ['non', 'noon']) await runCommand(s, `sample save ${sample} ${sample} --group ${name}`);
    assert.deepEqual(Object.entries((await runCommand(s, 'sample list')).groups), [[name, ['non', 'noon']]]);
    // A master the edit adds is drawn in by its name in the same edit.
    await runCommand(s, 'master Light');
    const r = /** @type {any} */ (s.tools.edit([{ op: 'addMaster', args: { name, location: { wght: 500 }, copy: 'outlines' } }, { op: 'setWidth', glyph: 'n', master: name, args: { width: 611 } }], { why: 'Add one and widen the n there' }));
    assert.equal(r.applied, true);
    const id = s.font.masters.find((/** @type {any} */ m) => m.name === name).id;
    assert.deepEqual(Object.entries(s.font.glyphs.n.layers).map(([k, l]) => [k, l.width]), [['m-light', 560], ['m-bold', 600], [id, 611]]);
  }
  assert.deepEqual(spoiled(), []);
});

test('the values triage finds in the other masters are listed under a master with such a name, and a pair of one is its own (#1277)', () => {
  for (const name of ODD) {
    const font = /** @type {any} */ (structuredClone(ANSWERING));
    font.masters[1].name = name;
    font.masters[1].kerning = JSON.parse('{"n":{"o":-30}}');
    const at = (/** @type {[string, string]} */ pair) => Object.entries(valuesElsewhere(/** @type {any} */ ({ file: 'Light.ufo/kerning.plist', master: 'm-light', at: pair }), { font }));
    assert.deepEqual(at(['n', 'o']), [[name, -30]]);
    assert.deepEqual(at(['constructor', 'length']), [], 'Object.length is no pair');
  }
});

/** Replays a text in a session that has a project store, where an export can run. @param {string} text */
const replayStored = async (text) => {
  const { session: s } = await setup({ font: structuredClone(ANSWERING) });
  return { ...(await replayScript(text, { registry, run: (/** @type {string} */ l, /** @type {any} */ o) => runCommand(s, l, o) })), s };
};

test('a saved export of a format that does not exist fails again in a replay, over the format (#1277)', async () => {
  const text = (/** @type {string} */ format) => `${scriptHeader({ registry })}\n# by agent\n# failed (agent): export ${format}\nedit setWidth width=611 --glyph n -- After\n`;
  for (const name of ODD) {
    const { failures, s } = await replayStored(text(name));
    assert.deepEqual(failures, []);
    assert.equal(s.font.glyphs.n.layers['m-light'].width, 611);
    assert.equal(s.state.exports.size, 0);
  }
  assert.deepEqual((await replayStored(text('otf'))).failures, ['export otf failed when it was saved but ran on replay'], 'one of a real format would run here');
});

/** A place between the masters for n, so it has an intermediate layer. */
const BETWEEN = 'edit addIntermediate glyph=n master=Light location.wght=500 -- Between';
/** Edits that name a master or a layer the font lacks. */
const AT_NONE = ['edit setWidth width=600 --master Light~WORD -- X', 'edit insertNode segment=s7 at.arc=0.5 --master WORD -- X', 'edit insertNode segment=s7 at.arc=0.5 --master Light~WORD -- X', 'edit insertNodeAtExtremum segment=s7 --master WORD -- X', 'edit addStroke points=[[0,0],[100,0]] width.Light=80 width.Bold=120 --master WORD -- X'];

test('an edit at such a word that is no master or layer of the font does what it does at any other, with an intermediate layer and without (#1277)', async () => {
  /** What a line does, and what it leaves of n. @param {string} line @param {string} word @param {boolean} between */
  const does = async (line, word, between) => {
    const { session: s } = await setup({ font: structuredClone(ANSWERING) });
    if (between) await runCommand(s, BETWEEN);
    let said = 'ran';
    try { await runCommand(s, line.replaceAll('WORD', word)); } catch (err) { said = /** @type {Error} */ (err).message.replaceAll(word, 'banana'); }
    const { layers, intermediates } = s.font.glyphs.n;
    return [said, ...[layers, intermediates ?? {}].map((t) => Object.entries(t).map(([, l]) => [l.width, l.paths.length, l.paths.map((/** @type {any} */ q) => q.points.length)]))];
  };
  for (const between of [false, true]) for (const line of AT_NONE) {
    const plain = await does(line, 'banana', between);
    assert.equal(plain[0] === 'ran', line !== AT_NONE[0], `${line}: ${plain[0]}`);
    for (const name of ODD) assert.deepEqual(await does(line, name, between), plain, `${line}: ${name}, ${between}`);
  }
  assert.deepEqual(spoiled(), []);
});

test('an older script stops at a line over such a word that ran and is refused now, or failed and runs now, and names it (#1277)', async () => {
  const after = 'edit setWidth width=611 --glyph n -- After\n', head = `${scriptHeader({ registry })}\n`;
  for (const name of ODD) {
    // What went before, the line, and whether 0.4.1 saved it as one that failed.
    /** @type {[string[], string, boolean][]} */
    const lines = [[[], `measure ${name}`, false], [[`sample save non non --group ${name}`], 'sample list', true],
      ...AT_NONE.map((l, i) => /** @type {[string[], string, boolean]} */ ([[BETWEEN], l.replaceAll('WORD', name), i > 0]))];
    for (const [first, line, failed] of lines) {
      const before = first.map((l) => `${l}\n`).join('');
      const { failures, s } = await replayStored(`${head}${before}${failed ? '# failed (person): ' : ''}${line}\n${after}`);
      assert.equal(failures.length, 1, line);
      assert.ok(failures[0].startsWith(failed ? `${line} failed when it was saved but ran on replay` : `${line} failed on replay: `), failures[0]);
      assert.equal(s.font.glyphs.n.layers['m-light'].width, 560, 'the lines after it do not land');
      const without = await replayStored(`${head}${before}${after}`);
      assert.deepEqual([without.failures, without.s.font.glyphs.n.layers['m-light'].width], [[], 611], 'with the line taken out it goes on');
    }
  }
  assert.deepEqual(spoiled(), []);
});

test('a layer is found by the glyph\'s own masters and intermediate layers alone (#1277)', () => {
  const layer = { width: 1 }, i1 = { width: 2, masterId: 'a' }, i2 = { width: 3 }, glyph = { layers: { a: layer }, smartLayers: { a: [] }, intermediates: { i1, i2 } };
  assert.equal(layerInView(glyph, 'a'), layer);
  assert.equal(layerInView(glyph, 'a~i1'), i1);
  for (const name of ODD) {
    for (const target of [name, `a~${name}`, `${name}~s1`]) assert.equal(layerInView(glyph, target), undefined, target);
    assert.equal(layerInView(glyph, `${name}~i2`), i2, 'one that names no master of its own is of any');
  }
});
