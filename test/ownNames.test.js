// Names every JavaScript object has (constructor, toString): asking for a glyph or treatment by one is
// refused as any unknown name is, and no glyph may be given one (#701). Nothing a line, a call or a file names is written on
// what all objects share, so a line cannot name its own caller.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { registry } from '../src/kernel/index.js';
import { createModelTools } from '../src/tools/modelTools.js';
import { runToolLine } from '../src/agent/cli.js';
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

/** What every object shares: Object.prototype and the functions on it, with the names each had before any test. */
const SHARED = [Object.prototype, ...Object.getOwnPropertyNames(Object.prototype).filter((n) => n !== '__proto__').map((n) => /** @type {any} */ (Object.prototype)[n])]
  .map((of) => ({ of, had: new Set(Reflect.ownKeys(of)) }));
/** The names since put there, as text. */
const spoiled = () => SHARED.flatMap(({ of, had }) => Reflect.ownKeys(of).filter((k) => !had.has(k)).map(String));
/** Takes them off again, so the tests after a failing one run as they should. */
const cleanUp = () => { for (const { of, had } of SHARED) for (const k of Reflect.ownKeys(of)) if (!had.has(k)) delete of[k]; };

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

test('kerning a file holds under a name every object has stays in the font when a master is added or kerning is copied', async () => {
  const kerned = () => {
    const font = /** @type {any} */ (createSampleFont());
    for (const m of font.masters) { m.groups = {}; m.kerning = JSON.parse('{"__proto__":{"replay":4},"constructor":{"hold":5},"n":{"o":-10}}'); }
    return font;
  };
  const steps = [
    { op: 'addMaster', args: { name: 'Mid', location: { wght: 500 }, copy: 'interpolate' } },
    { op: 'transformKerning', args: { factor: 1, from: 'Light', masters: ['Bold'] } },
  ];
  for (const step of steps) {
    const font = kerned();
    if (step.op === 'transformKerning') font.masters[1].kerning = {};
    try {
      const { font: after } = registry.apply(font, step);
      assert.deepEqual(spoiled(), [], step.op);
      const made = after.masters.at(-1);
      assert.deepEqual(Object.entries(made.kerning).map(([l, row]) => [l, Object.keys(/** @type {any} */ (row))]).sort(), [['__proto__', ['replay']], ['constructor', ['hold']], ['n', ['o']]], step.op);
    } finally { cleanUp(); }
  }
  // Compress takes each pair out and puts it back, or moves it to a group: here for a glyph a font brought under such a name.
  for (const [others, kept] of /** @type {[Record<string, any>, Record<string, any>][]} */ ([
    [{}, { constructor: { 'public.kern2.B': -20 } }],
    [{ 'public.kern1.C': { n: -7 } }, { constructor: { n: -20 } }], // its group's record then covers no pair, and goes
  ])) {
    const font = /** @type {any} */ (createSampleFont());
    font.glyphs.constructor = { ...structuredClone(font.glyphs.n), name: 'constructor', id: 'gx' };
    for (const m of font.masters) { m.groups = { 'public.kern2.B': ['n', 'o'], ...(Object.keys(others).length ? { 'public.kern1.C': ['constructor'] } : {}) }; m.kerning = { constructor: { n: -20 }, ...others }; }
    try {
      const { font: after } = registry.apply(font, { op: 'tidyKerning', args: { compress: true, masters: 'all' } });
      assert.deepEqual(spoiled(), []);
      assert.deepEqual(after.masters[0].kerning, kept);
    } finally { cleanUp(); }
  }
});
