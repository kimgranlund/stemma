// Names every JavaScript object has (constructor, toString): asking for a glyph or treatment by one is
// refused as any unknown name is, and no glyph may be given one (#701). Nothing a line, a call or a file names is written on
// what all objects share: a line could name its own caller there, and a number could move the review threshold (#1276).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { registry } from '../src/kernel/index.js';
import { createModelTools } from '../src/tools/modelTools.js';
import { runToolLine, runCommand } from '../src/agent/cli.js';
import { replayScript, scriptHeader, readScriptHeader, APART_MARK, NEWEST_FORMAT } from '../src/agent/scriptFile.js';
import { clone, settingsOf } from '../src/core/model.js';
import { decide } from '../src/core/policy.js';
import { setup } from './support/files.js';
import { createSession } from '../src/agent/session.js';
import { createSampleFont } from '../src/data/sampleFont.js';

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

test('a part of an argument that has a value of its own, or a part no object may have, is refused in plain words', async () => {
  const run = (/** @type {string} */ words) => runToolLine(createSession({ font: createSampleFont(), glyph: 'n' }), `edit setMetricsKey glyph=o side=left ${words} -- Borrow`);
  await assert.rejects(run('key=H key.factor=0.5'), /setMetricsKey: key is given a value of its own and key\.factor; give only one of the two/);
  await assert.rejects(run('key.glyph=n key.__proto__=0.5'), /setMetricsKey: __proto__ cannot name a part of key/);
  assert.equal((await run('key.glyph=n key.factor=0.5')).applied, true);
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

/** A blend over such kerning, and a copy of it. @type {{ op: string, args: any }[]} */
const OVER = [
  { op: 'addMaster', args: { name: 'Mid', location: { wght: 500 }, copy: 'interpolate' } },
  { op: 'transformKerning', args: { factor: 1, from: 'Light', masters: ['Bold'] } },
];

test('kerning under a name every object has stops a blend and a copy with a word, and both run once it is tidied away', () => {
  for (const step of OVER) for (const name of ['constructor', 'toString', '__proto__']) {
    const font = kerned(name);
    if (step.op === 'transformKerning') font.masters[1].kerning = {};
    try {
      assert.throws(() => registry.apply(font, step), new RegExp(`Light has kerning under the name ${name}, which Stemma cannot (blend|copy)\\. Rename the glyph, or, where the font has no such glyph, run tidyKerning on all masters, then`), step.op);
      assert.deepEqual(spoiled(), [], step.op);
      const tidied = registry.apply(font, { op: 'tidyKerning', args: { masters: 'all' } }).font;
      assert.deepEqual(registry.apply(tidied, step).font.masters.at(-1).kerning, { n: { o: -10 } }, step.op);
    } finally { cleanUp(); }
  }
});

test('Compress stops with a word where it would lose a pair of a glyph with such a name, and moves it to its group where it has one', () => {
  const font = (/** @type {Record<string, string[]>} */ groups) => {
    const f = /** @type {any} */ (createSampleFont());
    f.glyphs.constructor = { ...structuredClone(f.glyphs.n), name: 'constructor', id: 'gx' };
    for (const m of f.masters) { m.groups = groups; m.kerning = { constructor: { n: -20 } }; }
    return f;
  };
  const tidy = (/** @type {any} */ f, compress = true) => registry.apply(f, { op: 'tidyKerning', args: { compress, masters: 'all' } }).font.masters[0].kerning;
  try {
    assert.throws(() => tidy(font({ 'public.kern2.B': ['n', 'o'] })), /the kerning of constructor in Light cannot be put back under that name, so nothing is compressed\. Rename the glyph first/);
    assert.deepEqual(spoiled(), []);
    assert.deepEqual(tidy(font({ 'public.kern1.C': ['constructor'], 'public.kern2.B': ['n'] })), { 'public.kern1.C': { n: -20 } });
    assert.deepEqual(tidy(font({}), false), { constructor: { n: -20 } });
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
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
      assert.equal(readScriptHeader(text)?.format === NEWEST_FORMAT, isMarked, line);
      const same = await replay(text);
      assert.deepEqual([same.failures, same.s.font], [[], s.font], line);
      // Replayed, it is written down again as it was: the mark goes with its own line alone.
      assert.equal(String((await same.s.scriptFile())?.text).split(APART_MARK).length - 1, isMarked ? 1 : 0, line);
      if (isMarked) {
        assert.match(text, /^# stemma-script 13\n/);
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

test('a line whose JSON gives an entry called __proto__ has the mark, and an older script stops there (#1277)', async () => {
  const first = createSession({ font: createSampleFont(), glyph: 'n' });
  const start = () => createSession({ font: structuredClone(first.font), glyph: 'n' });
  const masters = (/** @type {string} */ name) => `[${first.font.masters.map((/** @type {any} */ m) => JSON.stringify({ ...m, kerning: { n: { o: -10 } } }).replace('"kerning":{', `"kerning":{"${name}":{"o":-20},`)).join(',')}]`;
  const more = ['edit transformKerning factor=2 masters=["Light"] -- Scale', 'edit addMaster name=Mid location.wght=500 copy=outlines from=Light -- Mid'];
  const replay = async (/** @type {string} */ text) => { const s = start(); return { ...(await replayScript(text, { registry, run: (l, o) => runCommand(s, l, o) })), s }; };
  for (const [name, isMarked] of /** @type {[string, boolean][]} */ ([['__proto__', true], ['constructor', false]])) {
    const s = start();
    await runCommand(s, `edit restoreProject masters=${masters(name)} -- Back`);
    for (const line of more) await runCommand(s, line);
    assert.equal(JSON.stringify(s.font.masters[0].kerning), `{"${name}":{"o":-40},"n":{"o":-20}}`);
    const text = String((await s.scriptFile())?.text), same = await replay(text);
    assert.equal(text.split(`${APART_MARK}\n`).length - 1, isMarked ? 1 : 0, text);
    assert.deepEqual(same.failures, []);
    assert.equal(JSON.stringify(same.s.font), JSON.stringify(s.font));
    const older = await replay(text.replace(`${APART_MARK}\n`, ''));
    assert.equal(older.failures.length, isMarked ? 1 : 0);
    if (isMarked) { assert.match(older.failures[0], /this line holds an entry called __proto__, and the Stemma that saved this script lost such an entry/); assert.equal(older.s.font.masters.length, 2); assert.equal(older.s.state.proposals.size, 0, 'it stops before a proposal is made'); }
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
      const text = String((await s.session.scriptFile())?.text), at = text.indexOf(APART_MARK);
      assert.ok(at > 0 && text.slice(at).split('\n').find((l) => l && !l.startsWith('#'))?.startsWith(line.split(' ')[0]), text);
      for (const isMarked of [true, false]) {
        const t = await again();
        const { failures } = await replayScript([scriptHeader({ registry, used: ['attachTreatment'] }), ...(isMarked ? [APART_MARK] : []), line].join('\n'), { registry, run: (l, o) => runCommand(t.session, l, o) });
        assert.equal(failures.length, isMarked ? 0 : 1, line);
        if (!isMarked) assert.match(failures[0], /holds an entry called __proto__/);
      }
    }
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});

test('an older script stops at a line that failed over such a name, and at an accept that ran its steps again over one (#1276)', async () => {
  const font = /** @type {any} */ (createSampleFont());
  font.glyphs.constructor = { ...structuredClone(font.glyphs.n), name: 'constructor', id: 'gx' };
  for (const m of font.masters) { m.groups = { 'public.kern2.B': ['n', 'o'] }; m.kerning = { constructor: { n: -20 } }; }
  const opened = createSession({ font, glyph: 'n' }).font;
  const compress = 'tidyKerning compress=true masters=["m-bold"]';
  /** What a replay of those lines says, with the font it leaves. @param {string[]} lines */
  const replay = async (lines) => {
    const s = /** @type {any} */ (createSession({ font: structuredClone(opened), glyph: 'n' }));
    // What an older Stemma could propose: the steps of a Compress over the row, which this one cannot run.
    const { proposal } = s.tools.edit([{ op: 'tidyKerning', args: { masters: 'all' } }], { why: 'Tidy', propose: true });
    s.state.proposals.get(proposal).steps[0].args.compress = true;
    s.tools.edit([{ op: 'setKerningPair', args: { first: 'v', second: 'n', value: -5 } }], { why: 'Kern', byPerson: true });
    const { failures } = await replayScript([scriptHeader({ registry, lines }), ...lines, 'edit setWidth width=700 -- After it'].join('\n'), { registry, run: (l, o) => runCommand(s, l, o) });
    return { failures, isAfter: s.font.glyphs.n.layers['m-light'].width === 700 };
  };
  try {
    for (const line of [`# failed (person): edit ${compress} -- Compress`, `# failed (person): explain ${OVER[0].op} name=Mid location.wght=500 copy=interpolate`, 'accept $p1', '# failed (person): find constructor,v / all >> corner | measure turnAngle | measure nonsense']) {
      const older = await replay([line]);
      assert.deepEqual([older.failures.length, older.isAfter], [1, false], line);
      assert.match(older.failures[0], new RegExp(`constructor[^]*put the line "${APART_MARK}" before`), line);
      assert.equal(older.failures[0].split(APART_MARK).length, 2, line);
      const now = await replay([APART_MARK, '# by agent', line]);
      assert.deepEqual([now.failures, now.isAfter], [[], true], line);
    }
    // An act saved as run that an operation refuses now stops with the mark too, so the replay does not say to add it.
    for (const line of [`edit ${OVER[0].op} name=Mid location.wght=500 copy=interpolate -- Mid`, `edit ${compress} -- Compress`]) for (const before of [[], [APART_MARK]]) {
      const run = await replay([...before, line]);
      assert.deepEqual([run.failures.length, run.isAfter, run.failures[0].includes(APART_MARK)], [1, false, false], line);
      assert.match(run.failures[0], /constructor/);
    }
    // The mark is for the line after it, not for a failed one later.
    const failed = `# failed (person): edit ${compress} -- Compress`, second = await replay([APART_MARK, failed, failed]);
    assert.deepEqual([second.failures.length, second.isAfter], [1, false]);
    const later = await replay([APART_MARK, 'find constructor,v / all >> corner | measure turnAngle', `# failed (person): edit ${compress} -- Compress`]);
    assert.deepEqual([later.failures.length, later.isAfter], [1, false]);
    // Live, each says so before its line.
    const s = createSession({ font: structuredClone(opened), glyph: 'n' });
    for (const line of [`edit ${OVER[0].op} name=Mid location.wght=500 copy=interpolate -- Mid`, `explain ${OVER[0].op} name=Mid location.wght=500 copy=interpolate`]) await assert.rejects(runCommand(s, line), /kerning under the name constructor/);
    // So does a step the page runs and writes down itself.
    assert.throws(() => s.recorded(`edit ${compress}`, () => s.tools.edit([{ op: 'tidyKerning', args: { compress: true, masters: ['m-bold'] } }], { why: 'Compress' })), /the kerning of constructor/);
    // So does one that comes through the chat's door, an MCP client's or a pane's button.
    const doors = async (/** @type {any} */ on, /** @type {any} */ step) => {
      for (const by of /** @type {const} */ (['agent', 'mcp'])) assert.equal((await tools.dispatch(on, 'edit', { steps: [step], why: 'Door' }, { by })).isError, true, step.op);
      assert.throws(() => tools.act(on, 'edit', { steps: [step], why: 'Pane' }), /kerning/);
    };
    await doors(s, OVER[0]);
    await doors(s, { op: 'tidyKerning', args: { compress: true, masters: ['m-bold'] } });
    // An act has to land before a script is saved.
    await runCommand(s, 'edit setWidth width=700 -- After it');
    const text = String((await s.scriptFile())?.text);
    assert.deepEqual(['person', 'agent', 'mcp'].map((by) => text.split(`${APART_MARK}\n${by === 'person' ? '' : `# by ${by}\n`}# failed (${by}): `).length - 1), [5, 2, 2], text);
    const again = createSession({ font: structuredClone(opened), glyph: 'n' });
    const { failures } = await replayScript(text, { registry, run: (l, o) => runCommand(again, l, o) });
    assert.deepEqual([failures, again.font], [[], s.font]);
    // A copy says so too, where the master it copies to has no such row.
    const bare = structuredClone(opened);
    bare.masters[1].kerning = {};
    const c = createSession({ font: bare, glyph: 'n' });
    await doors(c, OVER[1]);
    await runCommand(c, 'edit setWidth width=700 -- After it');
    const copied = String((await c.scriptFile())?.text);
    assert.equal(copied.split(new RegExp(`${APART_MARK}\n(?:# by \\w+\n)?# failed \\(`)).length - 1, 3, copied);
    assert.deepEqual(spoiled(), []);
  } finally { cleanUp(); }
});
