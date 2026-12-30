// The $p numbers of a saved script in a replay (#1296, src/agent/replayNumbers.js): a script says which ones steps outside a
// replay took, and an older script stops where a number, or the proposal a line means, is in doubt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setup } from './support/files.js';
import { tempDir } from './support/tempDirs.js';
import { createNodeFS } from '../bin/host.mjs';
import { saveProject } from '../src/store/project.js';
import { runCommand } from '../src/agent/cli.js';
import { createSession } from '../src/agent/session.js';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createChat } from '../src/agent/chat.js';
import { turnEvents } from './support/sse.js';
import { createModelTools } from '../src/tools/modelTools.js';
import { registry } from '../src/kernel/index.js';
import { replayScript, readScriptHeader, NEWEST_FORMAT } from '../src/agent/scriptFile.js';

/** @typedef {any} Any */
/** What 0.4.1 saved for each list of acts, and the width of n it ended with. @type {Record<string, { acts: Any[][], width: number, text: string, committed: string }>} */
const OLD = JSON.parse(readFileSync(new URL('./fixtures/replay-numbers-0.4.1.json', import.meta.url), 'utf8')).cases;
const BIN = new URL('../bin/stemma.mjs', import.meta.url).pathname;
const width = (/** @type {Any} */ s) => s.font.glyphs.n.layers['m-light'].width;
/** @param {string} name */
const fontFor = (name) => { const font = createSampleFont(); if (name === 'cut comment') font.masters[0].name = 'Semi/Light'; return font; };
/** Run acts, [caller, line] or [tool:caller, tool, input]; one that fails goes on, as in a session. @param {Any} s @param {Any[][]} acts */
async function play(s, acts) {
  for (const [by, line, input] of acts) {
    if (by.startsWith('tool:')) await createModelTools(registry).dispatch(s, line, input, { by: by.slice(5) });
    else await runCommand(s, line, { by }).catch(() => {});
  }
  return s;
}
const stored = (/** @type {Any} */ font) => /** @type {Any} */ (setup({ font })).session;
/** As a test and the store's reader replay a script: a failed line runs again, and the first difference stops. @param {string} text @param {Any} s */
async function whole(text, s) {
  const { failures } = await replayScript(text, { registry, run: (l, o) => runCommand(s, l, o) });
  return { width: width(s), failures };
}
/** As the binary does: a failed line is a comment, and the lines after a stop still run. @param {string} text @param {Any} s */
async function byLine(text, s) {
  /** @type {string[]} */
  const failures = [];
  for (const l of text.split('\n')) await runCommand(s, l, { replay: true }).catch((err) => failures.push(`${l}: ${err.message}`));
  return { width: width(s), failures };
}
/** The script with a line put after its first comment for a project file step but a checkpoint. @param {string} text @param {string} line */
const after = (text, line) => text.replace(/^(# (?!checkpoint).* \(a project file step, not replayed\))$/m, `$1\n${line}`);

const NUMBERED = ['export by the agent', 'export by an MCP client', 'export --propose by the person', 'skill by the agent', 'skill by the person', 'project export', 'cut comment', '--propose in the why', 'export accepted'];

test('a script of 0.4.1 stops at a number in doubt, and replays right once a "# skip" line settles it', async () => {
  for (const name of [...NUMBERED, 'restore that waits', 'restore at once']) {
    const { text, committed, width: was } = OLD[name], n = name.startsWith('restore') ? 2 : 1;
    // The whole copy has the command as it was typed, so only the other one is cut.
    for (const copy of name === 'cut comment' ? [committed] : [text, committed]) for (const read of [whole, byLine]) {
      const r = await read(copy, createSession({ font: fontFor(name) }));
      assert.equal(r.failures.length, 1, `${name}: ${r.failures}`);
      assert.match(r.failures[0], new RegExp(`^accept \\$p${n + 1}.*may be another proposal here: the script does not say whether "# .*took a number.*Write "# skip \\$p${n} to \\$p${n}" on`, 's'), name);
      const mended = await read(after(copy, `# skip $p${n} to $p${n}`), createSession({ font: fontFor(name) }));
      assert.deepEqual([mended.failures, mended.width], [[], was], name);
    }
  }
});

test('a script of 0.4.1 with steps that took no number replays as it did', async () => {
  for (const name of ['export at once', 'export refused', 'save and storage']) for (const copy of [OLD[name].text, OLD[name].committed]) {
    assert.deepEqual(await whole(copy, stored(createSampleFont())), { width: OLD[name].width, failures: [] }, name);
  }
  // Before format 3 the line of an export that waited did not name an MCP client.
  assert.match((await whole(OLD['export at once'].text.replace('# stemma-script 3', '# stemma-script 2'), createSession({ font: createSampleFont() }))).failures[0], /^accept \$p1 .*# export otf/);
  // In doubt, but it took none: "# skip none" says so, and it has to be true.
  const text = OLD['export at once'].text.replace('# export otf (', '# export nosuch (');
  assert.match((await whole(text, createSession({ font: createSampleFont() }))).failures[0], /in doubt|may be another proposal/);
  assert.deepEqual(await whole(after(text, '# skip none'), createSession({ font: createSampleFont() })), { width: 590, failures: [] });
});

test('a script of 0.4.1 stops at a reject with no number that may mean another proposal', async () => {
  for (const [name, own] of /** @type {[string, string][]} */ ([['reject of an export, typed', '# reject'], ['reject of an export, by the tool', 'reject $p1'], ['reject of a skill, by the tool', 'reject $p1'], ['reject among two callers', 'reject $p1']])) {
    const { text, width: was } = OLD[name];
    const r = await whole(text, stored(createSampleFont()));
    assert.match(r.failures[0], /^reject failed on replay: reject: the script does not say which proposal this closed/, name);
    assert.deepEqual(await whole(text.replace(/^reject$/m, own), stored(createSampleFont())), { width: was, failures: [] }, name);
  }
  // One edit is open: the comment alone, or the export the tool's line holds, is what the line may have meant.
  const one = (/** @type {string} */ name) => OLD[name].text.replace(/^(?:# by agent\n)?edit setWidth width=700 .*\n/m, '');
  for (const name of ['reject of an export, typed', 'reject of a skill, by the tool']) {
    assert.equal(one(name).match(/^edit /gm)?.length, 1);
    assert.match((await whole(one(name), stored(createSampleFont()))).failures[0], /^reject failed on replay: reject: the script does not say/, name);
  }
  // A "# skip" line settles the numbers, not which proposal the line closed.
  const skipped = after(OLD['reject of an export, typed'].text, '# skip $p1 to $p1');
  assert.match((await whole(skipped, createSession({ font: createSampleFont() }))).failures[0], /^reject failed on replay/);
});

test('an accept with no number after a restore that waited stops, and stops again with its number', async () => {
  const s = OLD['restore that waits'].text.replace(/^accept \$p3$/m, 'accept');
  const at = async (/** @type {string} */ text) => (await whole(text, createSession({ font: createSampleFont() }))).failures[0];
  assert.match(await at(s), /^accept failed on replay: accept: this may have accepted what "# restore cp .*a replay stops there/);
  assert.match(await at(after(s, '# skip $p2 to $p2').replace(/^accept$/m, 'accept $p2')), /^accept \$p2 failed on replay: accept \$p2: \$p2 is a number this script skips.*restore/);
});

test('a pipeline that failed after its edit is in doubt where the reader does not run it again', async () => {
  const { text, width: was } = OLD['pipeline that failed after its edit'];
  assert.deepEqual(await whole(text, createSession({ font: createSampleFont() })), { width: was, failures: [] });
  const r = await byLine(text, createSession({ font: createSampleFont() }));
  assert.match(r.failures[0], /^accept \$p2: \$p2 may be another proposal here.*# failed \(person\): edit/s);
});

test('the acts of every case, saved now, replay to the font they were saved with, from both copies and by both readers', async () => {
  for (const [name, { acts, width: was }] of Object.entries(OLD)) {
    const s = await play(stored(fontFor(name)), acts), f = await s.scriptFile();
    assert.equal(width(s), was, name);
    for (const copy of [f.text, f.committed]) for (const read of [whole, byLine]) for (const open of [stored, (/** @type {Any} */ font) => createSession({ font })]) {
      if (name === 'reject of an export, by the tool' && open !== stored) continue; // the tool's line is no comment, and needs a project
      if (name === 'cut comment' && copy === f.committed) assert.match(copy, /^# export Light" \(a project/m);
      const r = await read(copy, open(fontFor(name)));
      assert.deepEqual([r.failures, r.width], [[], was], `${name}\n${copy}`);
    }
    // A rejection of what the tool's own line holds in a replay is a line, so that the replay closes it too.
    if (name.endsWith('by the tool')) for (const copy of [f.text, f.committed]) {
      const again = stored(createSampleFont());
      await whole(copy, again);
      assert.equal(again.state.exports.size, 0, name);
      assert.match(copy, /^reject \$p1$/m);
    }
    // Only a file with such a line is one that an older Stemma refuses.
    assert.equal(readScriptHeader(f.text)?.format, /^# skip \$p/m.test(f.text) ? NEWEST_FORMAT : 3, name);
  }
});

test('a step that took no number says so where that would be in doubt, and the file stays one an older Stemma reads', async () => {
  const two = OLD['export at once'].acts.slice(1);
  for (const [first, doubt] of /** @type {[string, RegExp]} */ ([['project save', /^# project save \(a project.*\)\n# skip none$/m], ['edit setWidth width=nosuch --glyph n | uses n -- P', /^# failed \(person\): edit .*\n# skip none$/m]])) {
    const f = await (await play(stored(createSampleFont()), [['person', first], ...two])).scriptFile();
    assert.match(f.text, doubt);
    assert.equal(readScriptHeader(f.text)?.format, 3);
    for (const copy of [f.text, f.committed]) for (const read of [whole, byLine]) assert.deepEqual(await read(copy, createSession({ font: createSampleFont() })), { width: 590, failures: [] }, `${first}\n${copy}`);
  }
});

test('the numbers start again with the script when another font opens', async () => {
  const t = /** @type {Any} */ (setup({ font: createSampleFont() }));
  await t.run('save');
  const { acts, width: was } = OLD['export by the agent'];
  await play(t.session, acts); // not saved, so none of its proposals opens again
  await t.run(`open ${(await t.run('projects'))[0].id} --discard`);
  const s = await play(t.session, acts);
  const { text } = await s.scriptFile();
  assert.deepEqual(text.match(/^# skip .*$/gm), ['# skip $p1 to $p1']);
  assert.deepEqual(await whole(text, createSession({ font: createSampleFont() })), { width: was, failures: [] });
});

test('two comments in doubt with a proposal between them are settled one after the other', async () => {
  const at = async (/** @type {string} */ text) => whole(text, createSession({ font: createSampleFont() }));
  // What 0.4.1 wrote for an export, A, an export, B, the rejection of the first export and an accept of B.
  const [head, a, b] = [OLD['export by the agent'].text.split('\n').slice(0, 3).join('\n'), 590, 700].map((x) => typeof x === 'number' ? `edit setWidth width=${x} --glyph n --propose -- P` : x);
  const out = '# by agent\n# export otf (a project file step, not replayed)';
  const script = (/** @type {string[]} */ ...skips) => [head, out, ...skips.slice(0, 1), a, out, ...skips.slice(1), b, 'accept $p4'].join('\n');
  assert.match((await at(script())).failures[0], /Write "# skip \$p1 to \$p1" on the line after it.*1 more comment is in doubt/);
  assert.match((await at(script('# skip $p1 to $p1'))).failures[0], /Write "# skip \$p3 to \$p3" on the line after it[^.]*$/);
  assert.deepEqual(await at(script('# skip $p1 to $p1', '# skip $p3 to $p3')), { width: 700, failures: [] });
});

test('a rejection of a skipped export says to make the line a comment, and then replays right', async () => {
  const { text, width: was } = OLD['export rejected'], skipped = after(text, '# skip $p1 to $p1');
  assert.match((await whole(skipped, createSession({ font: createSampleFont() }))).failures[0], /^reject \$p1 .*Put a # before the line if it closed an export/);
  assert.deepEqual(await whole(skipped.replace(/^reject \$p1$/m, '# reject $p1'), createSession({ font: createSampleFont() })), { width: was, failures: [] });
});

test('a number in doubt stops a line that has it in its JSON, and not one that has it in its reason', async () => {
  const at = async (/** @type {string} */ line) => (await whole(OLD['export by the agent'].text.replace(/^accept \$p2$/m, line), createSession({ font: createSampleFont() }))).failures;
  assert.match((await at('ask {"question":"Which?","variants":["$p1","$p2"]}'))[0], /^ask .*may be another proposal here/);
  assert.deepEqual(await at('edit setWidth width=610 --glyph v -- Like $p2'), []);
});

test('a slash skill in the chat has the numbers before it skipped, as every other line does', async () => {
  for (const opens of [true, false]) {
    const first = /** @type {Any} */ (setup({ font: createSampleFont() }));
    if (opens) await first.run('edit setWidth width=640 --glyph n --propose -- S');
    await first.run('save');
    const t = /** @type {Any} */ (setup({ rootFS: first.rootFS }));
    await t.run(`open ${(await t.run('projects'))[0].id}`);
    const s = t.session;
    if (!opens) await runCommand(s, 'export otf', { by: 'agent' });
    const chat = createChat({ session: s, transport: async function* () { yield* turnEvents([{ type: 'text', text: 'Which one?' }]); }, onEvent: () => {} });
    await chat.send('/add-ligatures on the n');
    await play(s, [['agent', 'edit setWidth width=590 --glyph n --propose -- A'], ['agent', 'edit setWidth width=700 --glyph n --propose -- B'], ['person', 'accept $p2']]);
    assert.equal(width(s), 590);
    const f = await s.scriptFile();
    assert.match(f.text, /^# skip \$p1 to \$p1\n(?:glyph n\n|master Light\n)*skill add-ligatures$/m);
    for (const copy of [f.text, f.committed]) for (const read of [whole, byLine]) assert.deepEqual(await read(copy, createSession({ font: createSampleFont() })), { width: 590, failures: [] }, copy);
  }
});

test('a session that began with a proposal opened again says so, and its script stops where other proposals are open', async () => {
  const first = /** @type {Any} */ (setup({ font: createSampleFont() }));
  await first.run('edit setWidth width=640 --glyph n --propose -- S');
  await first.run('save');
  const open = async () => { const t = /** @type {Any} */ (setup({ rootFS: first.rootFS })); await t.run(`open ${(await t.run('projects'))[0].id}`); return t.session; };
  const { acts, width: was } = OLD['export by the agent'];
  const s = await play(await open(), [...acts.slice(0, 3), ['person', 'accept $p3']]);
  assert.equal(width(s), was);
  const { text } = await s.scriptFile();
  assert.deepEqual(text.match(/^# skip .*$/gm), ['# skip $p1 to $p2']);
  assert.deepEqual(await whole(text, createSession({ font: createSampleFont() })), { width: was, failures: [] });
  // In a project with a proposal of its own the same numbers are others, for a new script and an older one.
  assert.match((await whole(text, await open())).failures[0], /# skip \$p1 to \$p2: this session had given \$p1 before the script began/);
  assert.match((await whole(OLD['export at once'].text, await open())).failures[0], /^accept \$p1 failed on replay: \$p1 may be another proposal here: this session had given \$p1/);
});

test('a "# skip" line that does not fit the numbers given stops, and counts in a replay alone', async () => {
  const { acts } = OLD['export by the agent'];
  const { text } = await (await play(stored(createSampleFont()), acts)).scriptFile();
  for (const line of ['# skip $p2 to $p3', '# skip $p1 to $p0']) {
    assert.match((await whole(text.replace('# skip $p1 to $p1', line), createSession({ font: createSampleFont() }))).failures[0], /the next number here is \$p1/, line);
  }
  // Right after a failed act a replay may have run it or not; anywhere else it stands at the start.
  assert.match((await whole(text.replace('# skip $p1 to $p1', 'edit setWidth width=560 --glyph n --propose -- C\n# skip $p1 to $p1'), createSession({ font: createSampleFont() }))).failures[0], /the next number here is \$p2/);
  // An act in between ends that: the line after it is no longer the failed act's.
  assert.match((await byLine(['# stemma-script 15', '# failed (person): edit setWidth width=1 --glyph n | uses $nosuch -- P', 'edit setWidth width=560 --glyph n --propose -- C', '# skip $p1 to $p1'].join('\n'), createSession({ font: createSampleFont() }))).failures[0], /the next number here is \$p2/);
  const live = createSession({ font: createSampleFont() });
  await runCommand(live, '# skip $p1 to $p9');
  assert.equal((/** @type {Any} */ (await runCommand(live, 'edit setWidth width=601 --glyph n --propose -- D'))).proposal, '$p1');
});

test('the script a replay writes replays too', async () => {
  for (const name of ['export by the agent', 'export rejected', 'pipeline that failed after its edit']) {
    const { acts, width: was } = OLD[name];
    const { text } = await (await play(stored(createSampleFont()), acts)).scriptFile();
    const again = createSession({ font: createSampleFont() });
    await whole(text, again);
    const second = (await again.scriptFile())?.text ?? '';
    assert.deepEqual(await whole(second, createSession({ font: createSampleFont() })), { width: was, failures: [] }, name);
  }
});

test('the binary reads the numbers of a new script, and fails on an older one that is in doubt', async () => {
  const dir = await tempDir('stemma-numbers-');
  await saveProject(createNodeFS(dir), createSampleFont());
  const folder = join(dir, 'StemmaTest.stemma'), file = join(dir, 'x.stemma-script');
  const run = async (/** @type {string} */ text) => { await writeFile(file, text); return [spawnSync(process.execPath, [BIN, folder, '--script', file], { encoding: 'utf8' }), spawnSync(process.execPath, [BIN, folder], { encoding: 'utf8', input: text })]; };
  for (const name of ['export by the agent', 'export accepted', 'export rejected', 'pipeline that failed after its edit']) {
    const { text } = await (await play(stored(createSampleFont()), OLD[name].acts)).scriptFile();
    for (const r of await run(text)) assert.equal(r.status, 0, r.stderr);
    for (const r of await run(OLD[name].text)) { assert.equal(r.status, 1); assert.match(r.stdout + r.stderr, /may be another proposal here/); }
  }
});
