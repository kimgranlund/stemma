// A saved script says that it reads quadratic curves as they are, and an older one stops at a font with such a curve (#1335, src/agent/quadraticReading.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createSession } from '../src/agent/session.js';
import { stopsReplay } from '../src/agent/apartNames.js';
import { runCommand } from '../src/agent/cli.js';
import { registry } from '../src/kernel/index.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { replayScript, readScriptHeader, QUADRATIC_MARK, QUADRATIC_FORMAT, SKIP_FORMAT, SCRIPT_FORMAT } from '../src/agent/scriptFile.js';
import { fontHasQuadratic, readsQuadratics } from '../src/agent/quadraticReading.js';
import { createNodeFS } from '../bin/host.mjs';
import { saveProject } from '../src/store/project.js';
import { H, KINDS, N, Q, curved } from './support/quadratics.js';
import { tempDir } from './support/tempDirs.js';

/** The sample font with one path of this kind in n, in both masters; null leaves its cubics. @param {string | null} kind */
function fontWith(kind) {
  const font = createSampleFont();
  if (kind) for (const L of Object.values(font.glyphs.n.layers)) Object.assign(L, { paths: [curved(kind)], components: [], treatments: [], anchors: [], seq: 20 });
  // Opened once, so that every session starts with the same ids.
  return /** @type {any} */ (createSession({ font, glyph: 'n' }).font);
}
const open = (/** @type {any} */ font) => /** @type {any} */ (createSession({ font: structuredClone(font), glyph: 'n' }));
/** @param {any} s @param {string[]} lines a line that fails goes on */
async function run(s, lines, opts = {}) { for (const l of lines) try { await runCommand(s, l, opts); } catch { /* the script says it */ } return s; }
const saved = async (/** @type {any} */ s) => /** @type {{ text: string, committed: string }} */ (await s.scriptFile());
/** @param {any} font @param {string} text */
async function replayed(font, text) {
  const s = open(font);
  return { ...(await replayScript(text, { registry, run: (l, o) => runCommand(s, l, o) })), s };
}
const marks = (/** @type {string} */ text) => text.split(`${QUADRATIC_MARK}\n`).length - 1;
/** The script as a Stemma from before the mark wrote it. @param {string} text */
const older = (text) => text.replace(`${QUADRATIC_MARK}\n`, '').replace(/^# stemma-script \d+/, `# stemma-script ${SKIP_FORMAT}`);
const LONE = 'edit addPath points=[[0,0],[100,0],[150,90,"o"],[100,200],[0,200]] closed=true --glyph o -- Draw it';
const LINES = ['edit setSidebearings left=50 right=50 --glyph n -- Space it', 'edit removeOverlap --glyph n -- Clean up', 'edit setWidth width=700 --glyph o -- Wider'];

test('a script on a font with a quadratic curve says once how it reads, in both copies, and gives the same font again and again', async () => {
  for (const kind of KINDS) {
    const font = fontWith(kind), s = await run(open(font), LINES), { text, committed } = await saved(s);
    for (const t of [text, committed]) {
      assert.deepEqual([marks(t), readScriptHeader(t)?.format], [1, QUADRATIC_FORMAT], t);
      assert.match(t, new RegExp(`^(# (stemma-script|ops|font|from) .*\n)+${QUADRATIC_MARK}\n`), 'right under the header');
      const again = await replayed(font, t);
      assert.deepEqual([again.failures, again.s.font], [[], s.font], kind);
      assert.equal(marks((await saved(again.s)).committed), 1, 'and the replay, saved, says it too');
    }
  }
});

test('the line stays where the first act fails, where the curve is gone by the end, and is gone for another font', async () => {
  const font = fontWith('2');
  const failed = await saved(await run(open(font), ['edit insertNode segment=s3 at.t=0.5 --glyph n -- Refused', LINES[0]]));
  assert.match(failed.text, /# failed \(person\): edit insertNode/);
  for (const t of [failed.text, failed.committed]) assert.deepEqual([marks(t), (await replayed(font, t)).failures], [1, []], t);
  const gone = await run(open(font), [LINES[0], 'edit deletePath path=p1 --glyph n -- Take it out']);
  for (const L of Object.values(gone.font.glyphs.n.layers)) assert.equal(/** @type {any} */ (L).paths.length, 0);
  assert.equal(fontHasQuadratic(gone.font), false);
  assert.equal(marks((await saved(gone)).committed), 1);
  // Another font opened in the same session starts another file, which says it for its own font alone.
  gone.loadFont(fontWith(null));
  await run(gone, [LINES[2]]);
  assert.deepEqual([marks((await saved(gone)).text), readScriptHeader((await saved(gone)).text)?.format], [0, SCRIPT_FORMAT]);
  // What a step brought in the font before says nothing of the next one.
  await run(gone, [LONE]);
  assert.equal(marks((await saved(gone)).text), 1);
  gone.loadFont(fontWith(null));
  await run(gone, [LINES[2]]);
  assert.equal(marks((await saved(gone)).text), 0);
  gone.loadFont(fontWith('3'));
  await run(gone, [LINES[2]]);
  assert.equal(marks((await saved(gone)).text), 1);
  // A curve that came in by no act of the script counts as well.
  const s = await run(open(fontWith(null)), [LINES[2]]);
  s.state.font = { ...s.state.font, glyphs: { ...s.state.font.glyphs, n: font.glyphs.n } };
  assert.equal(marks((await saved(s)).text), 1);
});

test('an older script stops at its first act on such a font and changes nothing, and goes on where the line is put', async () => {
  for (const kind of KINDS) for (const line of [...LINES, 'find corner >> all | apply inkTrap depth=20', 'spacing refresh', 'edit setWidth width=640 --glyph n --propose -- Try it']) {
    const font = fontWith(kind), s = await run(open(font), [line, LINES[2]]), text = older((await saved(s)).text);
    if (!/^(edit|# failed.*edit)/m.test(text)) continue;
    const stopped = await replayed(font, text);
    assert.equal(stopped.failures.length, 1, `${kind}: ${line}`);
    assert.match(stopped.failures[0], /quadratic curve.*The line changed nothing.*put the line "# quadratic curves are read as they are" before this one/);
    assert.deepEqual([stopped.s.font, stopped.s.state.proposals.size], [open(font).font, 0], `${kind}: ${line}`);
    const at = text.indexOf('\n', text.search(/^# from/m)) + 1, mended = `${text.slice(0, at)}${QUADRATIC_MARK}\n${text.slice(at)}`;
    const ran = await replayed(font, mended);
    assert.deepEqual([ran.failures, ran.s.font], [[], s.font], `${kind}: ${line}`);
  }
});

test('a script for cubics alone has no such line, keeps its format and never stops', async () => {
  const font = fontWith(null), s = await run(open(font), LINES), { text } = await saved(s);
  assert.deepEqual([marks(text), readScriptHeader(text)?.format], [0, SCRIPT_FORMAT]);
  const again = await replayed(font, text);
  assert.deepEqual([again.failures, again.s.font], [[], s.font]);
});

test('a curve that a step brings to a font of cubics is seen before the step runs, also when it is gone again', async () => {
  const font = fontWith(null), curve = fontWith('2').glyphs.n;
  const steps = [{ op: 'restoreGlyphs', args: { glyphs: { n: curve } } }, { op: 'setSidebearings', args: { left: 50, right: 50 }, glyph: 'n' }];
  const whole = `edit ${JSON.stringify(steps)} -- Bring it`;
  const only = 'edit addPath points=[[0,0,"o"],[100,0,"o"],[100,90,"o"]] closed=true --glyph o -- Draw it';
  for (const line of [whole, LONE]) {
    const s = await run(open(font), [line]);
    assert.equal(fontHasQuadratic(s.font), true);
    await run(s, ['undo', LINES[2]]);
    const { text, committed } = await saved(s);
    assert.doesNotMatch(text, /# failed/, text);
    assert.equal(fontHasQuadratic(s.font), false, 'undone');
    assert.deepEqual([marks(text), marks(committed)], [1, 1], text);
    assert.deepEqual((await replayed(font, text)).failures, [], text);
    const stopped = await replayed(font, older(text));
    assert.match(stopped.failures[0], /quadratic curve/, text);
    assert.deepEqual(stopped.s.font, open(font).font);
  }
  // A path of handles only is noted; one with two handles between nodes is a cubic.
  assert.equal(marks((await saved(await run(open(font), [only, 'undo', LINES[2]]))).text), 1);
  const cubic = 'edit addPath points=[[0,0],[100,0],[150,90,"o"],[150,150,"o"],[100,200],[0,200]] closed=true --glyph o -- Draw it';
  assert.equal(marks((await saved(await run(open(font), [cubic]))).text), 0);
  // A stroke makes cubics of a lone handle, as it always did: an older script with one runs on.
  const stroke = await run(open(font), ['edit addStroke points=[[100,0],[200,300,"o"],[100,600]] width=60 --glyph o -- Draw it']), drawnBy = (await saved(stroke)).text;
  assert.deepEqual([marks(drawnBy), fontHasQuadratic(stroke.font), (await replayed(font, drawnBy)).failures], [0, false, []]);
  // At the ends of an open path a handle belongs to no curve.
  const loose = 'edit addPath points=[[50,0,"o"],[100,0],[100,200]] closed=false --glyph o -- Draw it';
  const opened = await run(open(font), [loose]);
  assert.deepEqual([fontHasQuadratic(opened.font), marks((await saved(opened)).text)], [false, 0]);
  assert.equal(marks((await saved(await run(open(font), [LONE.replace('closed=true', 'closed=false')]))).text), 1);
  // Of handles only it counts open or closed, as the font counts it: the script goes on after it.
  const bare = await run(open(font), [only.replace('closed=true', 'closed=false'), LINES[2]]), bareText = (await saved(bare)).text;
  assert.deepEqual([fontHasQuadratic(bare.font), marks(bareText), (await replayed(font, bareText)).failures], [true, 1, []]);
  // In a closed one, a handle that opens the list and one that ends it belong to one curve.
  const round = 'edit addPath points=[[150,90,"o"],[100,200],[0,200],[0,0],[100,0],[150,30,"o"]] closed=true --glyph o -- Draw it';
  assert.equal(marks((await saved(await run(open(font), [round]))).text), 0);
});

test('what this session does says nothing for an older script that it runs after, and each script speaks for itself', async () => {
  const font = fontWith('3'), text = (await saved(await run(open(font), LINES))).text;
  const s = await run(open(font), [LINES[2]]), go = (/** @type {string} */ t) => replayScript(t, { registry, run: (l, o) => runCommand(s, l, o) });
  assert.match((await go(older(text))).failures[0], /quadratic curve/);
  assert.deepEqual((await go(text)).failures, []);
  assert.match((await go(older(text))).failures[0], /quadratic curve/, 'the script before it does not count');
  // Typed, the line is a note as any other, and lines with no header are no replay.
  await runCommand(s, QUADRATIC_MARK);
  assert.match((await go(older(text))).failures[0], /quadratic curve/);
  assert.deepEqual((await go(`${LINES[2]}\n`)).failures, []);
  await runCommand(s, '# stemma-script 15', { replay: true });
  await runCommand(s, QUADRATIC_MARK);
  await assert.rejects(runCommand(s, LINES[2], { replay: true }), /quadratic curve/, 'typed, it does not speak for a replay');
});

test('put before a held act, the line leaves that act\'s own marks as they are', async () => {
  const font = fontWith('2'), text = older((await saved(await run(open(font), [LINES[2]]))).text), act = 'edit setWidth width=700';
  for (const between of [`# by mcp\n${QUADRATIC_MARK}\n`, `${QUADRATIC_MARK}\n# by mcp\n`]) {
    const r = await replayed(font, text.replace(act, `${between}${act}`));
    assert.deepEqual([r.failures, r.s.state.proposals.size, r.s.font.glyphs.o.layers['m-light'].width], [[], 1, font.glyphs.o.layers['m-light'].width], between);
  }
  // Before a line that failed when it was saved, too: it is refused as its caller's again.
  const refused = `${text}# by ci\n${QUADRATIC_MARK}\n# failed (ci): ${act} --glyph o -- By a CI run\n`.replace(`\n${act}`, `\n${QUADRATIC_MARK}\n${act}`);
  assert.deepEqual((await replayed(font, refused)).failures, []);
});

test('an accept, an answer and a plan ask too, and a replayed plan that stops says so', async () => {
  const font = fontWith('2');
  const text = older((await saved(await run(open(font), ['edit setWidth width=640 --glyph o --propose -- Try it', 'accept $p1']))).text);
  const s = open(font);
  // The proposal is there already, as one saved with the project is.
  await runCommand(s, 'edit setWidth width=640 --glyph o --propose -- Try it');
  const accept = await replayScript(`${text.split('\n').filter((l) => l.startsWith('#')).join('\n')}\naccept\n`, { registry, run: (l, o) => runCommand(s, l, o) });
  assert.match(accept.failures[0], /^accept.* failed on replay: .*quadratic curve/);
  assert.equal(s.state.proposals.size, 1, 'it stays open');
  // A gesture on the glyph in view, and an answer, which stops before it rejects the other variant.
  const drag = 'gesture [{"op":"setWidth","args":{"width":611}}] -- Drag';
  const dragged = await replayed(font, `# stemma-script 15\n${drag}\n`);
  assert.match(dragged.failures[0], /^gesture.*quadratic curve/);
  assert.deepEqual(dragged.s.font, open(font).font);
  assert.deepEqual((await replayed(font, `# stemma-script 16\n${QUADRATIC_MARK}\n${drag}\n`)).failures, []);
  for (const line of [[], [QUADRATIC_MARK]]) {
    const a = await run(open(font), ['propose setWidth width=640 --glyph o -- One', 'propose setWidth width=650 --glyph o -- Two']);
    a.tools.ask({ question: 'Which?', choices: ['One', 'Two'], variants: ['$p1', '$p2'] });
    const { failures } = await replayScript(['# stemma-script 16', ...line, 'answer $q1 1'].join('\n'), { registry, run: (l, o) => runCommand(a, l, o) });
    assert.deepEqual([failures.length, a.state.proposals.size], line.length ? [0, 0] : [1, 2]);
  }
  const p = open(font);
  await runCommand(p, '# stemma-script 15', { replay: true });
  await assert.rejects(runCommand(p, 'edit setWidth width=640 --glyph o --plan -- Look', { replay: true }), (/** @type {any} */ e) => e.oldReading === true && /quadratic curve/.test(e.message));
});

test('a curve in an intermediate or a smart layer alone counts, in the font and in a step that brings it', async () => {
  const cubic = open(fontWith('cubic'));
  await run(cubic, ['edit addIntermediate glyph=n master=Light location={"wght":400} -- Between', 'edit addGlyphAxis glyph=n name=Height min=0 max=100 -- Axis', 'edit addSmartLayer glyph=n location={"Height":0} -- Smart']);
  const font = cubic.font, n = font.glyphs.n, [iid] = Object.keys(n.intermediates), [smart] = n.smartLayers['m-light'];
  assert.equal(fontHasQuadratic(font), false);
  const paths = [curved('3')];
  const inside = { [`Light~${iid}`]: { ...n, intermediates: { [iid]: { ...n.intermediates[iid], paths } } }, [`Light~${smart.smartId}`]: { ...n, smartLayers: { ...n.smartLayers, 'm-light': [{ ...smart, paths }] } } };
  for (const [target, glyph] of Object.entries(inside)) {
    const line = `edit setSidebearings left=50 right=50 --glyph n --master ${target} -- Space it`;
    for (const [start, lines] of /** @type {[any, string[]][]} */ ([[{ ...font, glyphs: { ...font.glyphs, n: glyph } }, [line]], [font, [`edit ${JSON.stringify([{ op: 'restoreGlyphs', args: { glyphs: { n: glyph } } }])} -- Bring it`, line, 'undo', 'undo']]])) {
      const s = await run(open(start), lines), { text } = await saved(s);
      assert.doesNotMatch(text, /# failed/, text);
      assert.deepEqual([marks(text), readScriptHeader(text)?.format], [1, QUADRATIC_FORMAT], target);
      assert.deepEqual((await replayed(start, text)).failures, [], target);
      assert.match((await replayed(start, older(text))).failures[0], /quadratic curve/, target);
    }
  }
});

test('what is no layer is left to the step that gives it, and a stop is passed on where another error is an answer', () => {
  const n = createSampleFont().glyphs.n;
  // A marked node with no handle before it ends a line.
  const bare = { ...n, layers: { 'm-light': { ...n.layers['m-light'], paths: [{ id: 'p1', closed: true, points: [N('n1', 0, 0), N('n2', 10, 0, Q), H('h1', 20, 5), H('h2', 20, 9), N('n3', 0, 9)] }] } } };
  assert.equal(fontHasQuadratic(/** @type {any} */ ({ glyphs: { n: bare } })), false);
  for (const odd of [null, 3, {}, { layers: 3 }, { layers: { a: null } }, { layers: { a: { paths: 3 } } }, { layers: { a: { paths: [null] } } }, { layers: { a: { paths: [{ points: [null] }] } } }, { intermediates: 'x', smartLayers: { a: null, b: [null], c: 3 } }]) assert.equal(fontHasQuadratic(/** @type {any} */ ({ glyphs: { n: odd } })), false, JSON.stringify(odd));
  assert.throws(() => stopsReplay(Object.assign(new Error('older'), { oldReading: true })), /older/);
  assert.doesNotThrow(() => stopsReplay(new Error('refused')));
});

test('a live act does not look through the font, and each glyph is looked at once', () => {
  const act = { replay: false, script: { knowsQuadratics: () => false, noteQuadratic: () => assert.fail('no curve came in') } };
  const unread = /** @type {any} */ ({ get glyphs() { return assert.fail('a live act read the font'); } });
  readsQuadratics(act, [{ args: { ids: ['n1'], dx: 1, dy: 0 } }], unread);
  let reads = 0;
  const glyph = (/** @type {string} */ kind) => { const layers = { a: { paths: [curved(kind)] } }; return { get layers() { reads++; return layers; } }; };
  const glyphs = /** @type {any} */ ({ a: glyph('cubic'), b: glyph('cubic') });
  assert.equal(fontHasQuadratic({ glyphs }), false);
  const first = reads;
  assert.ok(first >= 2);
  assert.equal(fontHasQuadratic({ glyphs: { ...glyphs } }), false);
  assert.equal(reads, first, 'nothing is read again');
  // A glyph that an edit made anew is.
  assert.equal(fontHasQuadratic({ glyphs: { ...glyphs, b: glyph('1') } }), true);
});

test('the binary writes the line into both files it saves, goes by it on a replay, writes it again, and stops at an older script', async () => {
  const bin = fileURLToPath(new URL('../bin/stemma.mjs', import.meta.url)), repo = await tempDir('stemma-quadratic-');
  await saveProject(createNodeFS(repo), fontWith('3'));
  const from = join(repo, 'StemmaTest.stemma'), copies = [];
  for (const name of ['A', 'B', 'C']) { copies.push(join(repo, `${name}.stemma`)); await cp(from, copies.at(-1), { recursive: true }); }
  const stemma = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, [bin, ...args, '--save'], { encoding: 'utf8' });
  const scripts = async (/** @type {string} */ folder) => Promise.all(['history', 'vocab'].map(async (d) => {
    const files = await readdir(join(folder, d, 'scripts'));
    assert.equal(files.length, 1, d);
    return readFile(join(folder, d, 'scripts', files[0]), 'utf8');
  }));
  // The first act fails, which once took a mark along from the copy that git keeps.
  const live = stemma(copies[0], '-e', 'edit insertNode segment=s3 at.t=0.5 --glyph n -- Refused', '-e', LINES[0], '-e', LINES[2]);
  assert.match(live.stdout + live.stderr, /s3 is a quadratic curve/);
  // --save keeps nothing where a line failed, so the lines that land are saved by themselves.
  assert.equal(stemma(copies[0], '-e', LINES[0], '-e', LINES[2]).status, 0);
  const made = await scripts(copies[0]);
  assert.deepEqual(made.map(marks), [1, 1]);
  const file = join(repo, 'made.stemma-script');
  await writeFile(file, made[0]);
  const again = stemma(copies[1], '--script', file);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.deepEqual((await scripts(copies[1])).map(marks), [1, 1]);
  await writeFile(file, older(made[0]));
  const stopped = stemma(copies[2], '--script', file);
  assert.equal(stopped.status, 1);
  assert.match(stopped.stdout + stopped.stderr, /quadratic curve.*put the line/);
});

test('of every list of up to five points, open and closed, the look says what the font says once the path is drawn', async () => {
  const font = fontWith('cubic'), wrong = [];
  let tried = 0;
  for (let n = 2; n <= 5; n++) for (let bits = 0; bits < 2 ** n; bits++) for (const closed of [true, false]) {
    const points = Array.from({ length: n }, (_, i) => [100 * i, 50 * i * i, ...(bits & (1 << i) ? ['o'] : [])]);
    const s = open(font);
    try { s.tools.edit([{ op: 'addPath', args: { points, closed } }], { glyph: 'o', by: 'person' }); } catch { continue; }
    const has = fontHasQuadratic(s.font);
    await runCommand(s, 'undo'); // so that the font says nothing for the step
    if (marks((await saved(s)).text) !== Number(has)) wrong.push(`${JSON.stringify(points)} ${closed ? 'closed' : 'open'}: ${has}`);
    tried += 1;
  }
  assert.deepEqual([wrong, tried], [[], 120]);
});
