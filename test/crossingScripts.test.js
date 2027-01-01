// A saved script says that it puts a crossing where the two paths cross, and an older one ends at the first line that meets
// one which Stemma up to 0.5.1 put elsewhere (#1358, src/agent/crossingPlace.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { createSession } from '../src/agent/session.js';
import { runCommand } from '../src/agent/cli.js';
import { registry } from '../src/kernel/index.js';
import { digestOf } from '../src/core/digest.js';
import { CROSSING_MARK, KEEP_FORMAT, NEWEST_FORMAT, QUADRATIC_MARK, SCRIPT_FORMAT, readScriptHeader, replayScript } from '../src/agent/scriptFile.js';
import { secondTries } from '../src/pathops/index.js';
import { createWorkerPool } from '../src/workers/pool.js';
import { encodeLayers } from '../src/workers/snapshot.js';
import { createNodeFS } from '../bin/host.mjs';
import { createMemoryFS } from '../src/store/fs.js';
import { createFileService } from '../src/store/files.js';
import { createProjectStore } from '../src/store/store.js';
import { saveProject } from '../src/store/project.js';
import { fontWithCrossing } from './support/crossings.js';
import { curved } from './support/quadratics.js';
import { tempDir } from './support/tempDirs.js';

const open = (/** @type {any} */ font, more = {}) => /** @type {any} */ (createSession({ font: structuredClone(font), glyph: 'n', ...more }));
/** @param {any} s @param {string[]} lines a line that fails goes on */
async function run(s, lines) { for (const l of lines) try { await runCommand(s, l); } catch { /* the script says it */ } return s; }
const saved = async (/** @type {any} */ s) => /** @type {{ text: string, committed: string }} */ (await s.scriptFile());
const marks = (/** @type {string} */ text) => text.split(`${CROSSING_MARK}\n`).length - 1;
/** The script as a Stemma from before the mark wrote it. @param {string} text */
const older = (text) => text.replace(`${CROSSING_MARK}\n`, '').replace(/^# stemma-script \d+/, '# stemma-script 15');
/** The script with the line put in by hand. @param {string} text */
const mended = (text) => text.replace(/^(# stemma-script .*\n)/, `$1${CROSSING_MARK}\n`);
/** Replay it on the font, with the errors themselves beside their texts. @param {any} font @param {string} text */
async function replayed(font, text) {
  const s = open(font), errors = /** @type {any[]} */ ([]);
  return { ...(await replayScript(text, { registry, run: async (l, o) => { try { return await runCommand(s, l, o); } catch (e) { errors.push(e); throw e; } } })), errors, s };
}
const drawing = async (/** @type {any} */ s) => (await digestOf(new TextEncoder().encode(JSON.stringify(Object.values(s.font.glyphs.n.layers).map((/** @type {any} */ l) => [l.paths, l.treatments]))))).slice(7, 27);
const SAID = /met a crossing that the Stemma which saved this script may have put elsewhere.*put the line "# a crossing is where the two paths cross" under the header and run the script again/;
const MERGE = 'edit removeOverlap --glyph n -- Clean up', WIDER = 'edit setWidth width=700 --glyph o -- Wider', INSIDE = 'n / all >> corner[concave][turnAngle>=50]';

test('a script with such a crossing says so once, in both copies, and gives the same font again; an older one ends at that line', async () => {
  const font = fontWithCrossing(), trap = (await run(open(font), [`apply inkTrap "${INSIDE}" depth=10 -- Cut`])).font, hatch = (await run(open(font), ['apply fillLines n --pattern hatch --angle 30 -- Fill'])).font;
  /** What 645e1a54 drew, where that is another drawing. @type {[string, any, string[], string | null][]} */
  const cases = [
    ['merged', font, [MERGE], 'f5d3e81b19e39d551977'],
    ['extruded', font, ['edit convertPathsToShadow offset=40 angle=-45 --glyph n -- Extrude'], '582910691780b7189b35'],
    ['a baked trap', trap, ['edit bakeTreatments --glyph n -- Bake'], '1c3001c3eb6a655cfa73'],
    ['a baked hatch', hatch, ['edit bakeTreatments --glyph n -- Bake'], '02fb18c060d5a8622282'],
    ['a selector, which found one corner more', font, [`apply inkTrap "${INSIDE}" depth=10 -- Cut`], 'c4e02fa6ca818cb6d0e5'],
    ['a selector that finds nothing now', font, [`apply inkTrap "${INSIDE}[turnAngle<70]" depth=10 -- Cut`], null],
    ['a set', font, ['find n / all >> corner[concave]'], null],
    ['a gesture', font, ['gesture [{"op":"removeOverlap","glyph":"n"}] -- Drag'], 'f5d3e81b19e39d551977'],
    ['a proposal', font, ['edit removeOverlap --glyph n --propose -- Try it'], null],
  ];
  for (const [name, from, lines, was] of cases) {
    const s = await run(open(from), [...lines, WIDER]), { text, committed } = await saved(s);
    assert.doesNotMatch(text, /# failed/, name);
    for (const t of [text, committed]) {
      assert.deepEqual([marks(t), readScriptHeader(t)?.format], [1, NEWEST_FORMAT], `${name}: ${t}`);
      assert.match(t, new RegExp(`^(# (stemma-script|ops|font|from) .*\n)+${CROSSING_MARK}\n`), 'right under the header');
      const again = await replayed(from, t);
      assert.deepEqual([again.failures, again.s.font], [[], s.font], name);
      assert.equal(marks((await saved(again.s)).committed), 1, 'and the replay, saved, says it too');
    }
    if (was) assert.notEqual(await drawing(s), was, name);
    const ended = await replayed(from, older(text));
    assert.equal(ended.failures.length, 1, name);
    assert.match(ended.failures[0], SAID);
    assert.deepEqual([ended.errors.length, ended.errors[0].crossing], [1, true], name);
    assert.equal(ended.s.font.glyphs.o.layers['m-light'].width, from.glyphs.o.layers['m-light'].width, `${name}: the line after it did not run`);
    assert.ok((await saved(ended.s)).text.includes(`\n${lines[0]}\n`), `${name}: the line is in the session's own script as it ran`);
    const ran = await replayed(from, mended(older(text)));
    assert.deepEqual([ran.failures, ran.s.font], [[], s.font], name);
  }
});

test('a script with no such crossing keeps its format, and an older one runs on', async () => {
  const font = fontWithCrossing('ordinary'), s = await run(open(font), [MERGE, WIDER]), { text } = await saved(s);
  assert.deepEqual([marks(text), readScriptHeader(text)?.format], [0, SCRIPT_FORMAT]);
  assert.deepEqual((await replayed(font, older(text))).failures, []);
  const plain = await saved(await run(open(fontWithCrossing()), [WIDER]));
  assert.deepEqual([marks(plain.text), (await replayed(fontWithCrossing(), older(plain.text))).failures], [0, []]);
});

test('a line held for its caller, and one that fails again for its own reason, end an older script too', async () => {
  const font = fontWithCrossing();
  const held = await replayed(font, `# stemma-script 15\n# by mcp\n${MERGE}\n${WIDER}\n`);
  assert.deepEqual([held.failures.length, held.errors[0].crossing, held.s.state.proposals.size], [1, true, 1]);
  // The second step is refused once the first has met the crossing.
  const both = `edit [{"op":"removeOverlap","glyph":"n"},{"op":"deleteNodes","glyph":"n","args":{"ids":["n999"]}}] -- Both`;
  for (const line of [both, `# failed (person): ${both}`]) {
    const r = await replayed(font, `# stemma-script 15\n${line}\n${WIDER}\n`);
    assert.deepEqual([r.failures.length, r.errors.length, r.errors[0].crossing], [1, 1, true], line);
    assert.match(r.errors[0].message, /n999[^]*\nAlso, this line met a crossing/, 'its own reason comes first');
    assert.deepEqual(r.s.font, open(font).font);
  }
  assert.deepEqual((await replayed(font, `# stemma-script 17\n${CROSSING_MARK}\n# failed (person): ${both}\n${WIDER}\n`)).failures, []);
});

test('a line of several commands runs them all before it ends an older script', async () => {
  const font = fontWithCrossing(), width = (/** @type {any} */ s, /** @type {string} */ g) => s.font.glyphs[g].layers['m-light'].width;
  // A why runs to the end of the line, so the first command has none.
  const look = 'find n / all >> corner[concave]', second = 'edit setWidth width=300 --glyph v -- Narrower';
  for (const line of [`${look} ; ${WIDER}`, `status ; command ${look} ; ${WIDER}`, `status ; command ${look} | apply inkTrap depth=10 ; ${WIDER}`]) {
    const r = await replayed(font, `# stemma-script 15\n${line}\n${second}\n`);
    assert.deepEqual([r.failures.length, r.errors[0].crossing, width(r.s, 'o'), width(r.s, 'v')], [1, true, 700, width(open(font), 'v')], line);
    assert.match(r.failures[0], SAID);
  }
  const broken = await replayed(font, `# stemma-script 15\n${look} ; edit setWidth width=700 --glyph zzz -- Wider\n${second}\n`);
  assert.match(broken.errors[0].message, /zzz[^]*\nAlso, this line met a crossing/);
});

test('each script speaks for itself, and it is said once where the lines after it run on', async () => {
  const font = fontWithCrossing(), s = await run(open(font), [MERGE, 'undo']);
  await runCommand(s, CROSSING_MARK); // typed, it is a note
  for (const header of [1, 2]) {
    await runCommand(s, '# stemma-script 15', { replay: true });
    await assert.rejects(runCommand(s, 'find n >> corner', { replay: true }), SAID, `header ${header}`);
    await runCommand(s, 'find n >> corner', { replay: true });
  }
  await runCommand(s, 'find n >> corner');
  await runCommand(s, '# stemma-script 15', { replay: true });
  await runCommand(s, CROSSING_MARK);
  await assert.rejects(runCommand(s, 'find n >> corner', { replay: true }), SAID, 'typed, it does not speak for a replay');
  // A font opened after it starts a file of its own.
  s.loadFont(fontWithCrossing('ordinary'));
  await run(s, [WIDER]);
  assert.equal(marks((await saved(s)).text), 0);
  // With the line for quadratic curves too, each says its own.
  const two = structuredClone(font);
  for (const l of Object.values(two.glyphs.o.layers)) Object.assign(l, { paths: [curved('2')], components: [], treatments: [], anchors: [], seq: 20 });
  const { text } = await saved(await run(open(two), [MERGE]));
  assert.ok(text.includes(`${QUADRATIC_MARK}\n${CROSSING_MARK}\n`) && readScriptHeader(text)?.format === NEWEST_FORMAT, text);
  assert.deepEqual((await replayed(two, text)).failures, []);
});

test('an accept of a proposal that no line of the script made gives it too', async () => {
  // The crossing is in no drawing, before or after: two paths are drawn and merged in one proposal.
  const font = fontWithCrossing(), paths = font.glyphs.n.layers['m-light'].paths;
  for (const l of Object.values(font.glyphs.n.layers)) l.paths = [];
  const steps = [...paths.map((/** @type {any} */ p) => ({ op: 'addPath', args: { points: p.points.map((/** @type {any} */ q) => (q.kind === 'handle' ? [q.x, q.y, 'o'] : [q.x, q.y])), closed: true } })), { op: 'removeOverlap', args: {} }];
  const store = createProjectStore(createMemoryFS(), { locks: null }), make = () => {
    const session = open(font);
    return { session, files: createFileService({ store, session, download: () => {} }) };
  };
  const a = make();
  await runCommand(a.session, `edit ${JSON.stringify(steps)} --glyph n --propose -- Try it`);
  await runCommand(a.session, 'save');
  const b = make();
  await b.files.open({ project: (await store.list())[0].id });
  assert.equal(b.session.state.proposals.size, 1);
  // Opened with the project its steps run again as it is accepted; accepted where it was made, what it gave lands.
  for (const { session } of [b, a]) {
    const { failures } = await replayScript('# stemma-script 15\naccept\n', { registry, run: (l, o) => runCommand(session, l, o) });
    assert.equal(failures.length, 1);
    assert.match(failures[0], SAID);
    assert.deepEqual([session.state.proposals.size, session.font.glyphs.n.layers['m-light'].paths.length], [0, 1], 'it landed');
  }
});

test('a crossing that only a worker met is in the file', async (t) => {
  const threads = /** @type {Worker[]} */ ([]);
  const pool = createWorkerPool({ size: 1, factory: () => {
    const source = `import { parentPort } from 'node:worker_threads'; globalThis.self = { postMessage: (m) => parentPort.postMessage(m) };
      await import('${new URL('../src/workers/worker.js', import.meta.url).href}'); parentPort.on('message', (data) => self.onmessage({ data }));`;
    const thread = /** @type {any} */ (new Worker(new URL(`data:text/javascript,${encodeURIComponent(source)}`)));
    thread.on('message', (/** @type {any} */ data) => thread.onmessage({ data }));
    thread.on('error', (/** @type {any} */ err) => thread.onerror(err));
    threads.push(thread);
    return thread;
  } });
  t.after(async () => { for (const w of threads) await w.terminate(); });
  const s = open(fontWithCrossing(), { pool }), before = secondTries();
  const found = await runCommand(s, 'find all >> corner[concave]');
  assert.equal(found.ranIn, 'workers');
  assert.ok(secondTries() > before, 'the page adds what the worker counted');
  assert.equal(marks((await saved(s)).text), 1);
  // Also where the task failed after it had looked.
  const from = secondTries(), { data } = encodeLayers([{ glyph: 'n', master: 'm-light', layer: s.font.glyphs.n.layers['m-light'] }]);
  await assert.rejects(pool.run({ type: 'inkTargets', selector: 'nonsense[', layers: data }));
  assert.ok(secondTries() > from);
});

test('the binary runs the rest of an older script, says it once, and saves only when told to', async () => {
  const bin = fileURLToPath(new URL('../bin/stemma.mjs', import.meta.url)), dir = await tempDir('stemma-crossing-');
  await saveProject(createNodeFS(dir), fontWithCrossing());
  const copies = [];
  for (const name of ['A', 'B', 'C']) { copies.push(join(dir, `${name}.stemma`)); await cp(join(dir, 'StemmaTest.stemma'), copies.at(-1) ?? '', { recursive: true }); }
  const glif = async (/** @type {string} */ folder) => { const ufo = (await readdir(join(folder, 'sources'))).filter((f) => /Light\.ufo$/.test(f))[0]; return Promise.all(['n', 'o'].map((g) => readFile(join(folder, 'sources', ufo, 'glyphs', `${g}.glif`), 'utf8'))); };
  const file = join(dir, 'older.stemma-script'), text = `# stemma-script 15\n${MERGE}\n${WIDER}\nfind n >> corner\n`;
  const stemma = (/** @type {string[]} */ ...args) => { const r = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' }); return { status: r.status, out: r.stdout + r.stderr }; };
  await writeFile(file, text);
  const was = await glif(copies[0]), plain = stemma(copies[0], '--script', file, '--save');
  assert.deepEqual([plain.status, plain.out.split('may have put elsewhere').length - 1, await glif(copies[0])], [1, 1, was], plain.out);
  assert.equal(stemma(copies[1], '--script', file, '--save-anyway').status, 1);
  await writeFile(file, mended(text));
  const good = stemma(copies[2], '--script', file, '--save');
  assert.equal(good.status, 0, good.out);
  assert.deepEqual(await glif(copies[1]), await glif(copies[2]));
  assert.ok((await glif(copies[2])).every((g, i) => g !== was[i]), 'both lines ran');
});
