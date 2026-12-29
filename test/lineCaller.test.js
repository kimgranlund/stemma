// A command line runs as its caller (#875; docs/design/chat-commands.md, "A line runs as its caller"): the caller
// decides what a line may do, never the word, in every part and stage, and never across a wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand, runToolLine } from '../src/agent/cli.js';
import { replayScript, ANSWER_MARK, HELD_MARK } from '../src/agent/scriptFile.js';
import { COMMAND_SPECS, guestPart } from '../src/agent/commandSpecs.js';
import { registry } from '../src/kernel/index.js';
import { asksDesigner } from '../src/agent/commitTools.js';
import { createModelTools } from '../src/tools/modelTools.js';
import { setup } from './support/files.js';
import { createMcpServer, MODERN_VERSIONS } from '../src/doors/mcp.js';
import { N, openBroken } from './support/problemKinds.js';

const tools = createModelTools(registry);
const GUESTS = /** @type {const} */ (['agent', 'mcp', 'web']);
const SKILL = JSON.stringify({ action: 'create', why: 'Traps', text: '---\nname: zz-traps\ndescription: Does a thing.\ntags: [treatment:ink-trap]\ntools: [find]\n---\nStep one.\n' });
const DRAG = '[{"op":"moveNodes","args":{"ids":["n2"],"dx":0,"dy":8}}]';
const TRAPS = "find 'n / all >> corner[concave][sharp]' | apply inkTrap --depth 20";

const fresh = () => createSession({ font: createSampleFont(), glyph: 'n' });
/** @param {any} s @param {string} by @param {string} line */
const heldAs = (s, by, line) => s.asCaller(by, () => runCommand(s, line), { untilSettled: true });
/** @param {() => Promise<any>} fn @returns {Promise<string | null>} the error, or null when it ran */
const errorOf = async (fn) => { try { await fn(); return null; } catch (err) { return String(/** @type {any} */ (err).message); } };
/** Let what waits go on, one turn of the promise queue at a time, until a condition holds. @param {() => boolean} until */
const drain = async (until) => { for (let i = 0; i < 500 && !until(); i++) await Promise.resolve(); assert.ok(until(), 'the moment waited for came'); };

/**
 * The designer's own steps: the lines before it, the line, and what CI gets, as before this change (null: it runs).
 * part: the step is part of a command that is anyone's; act: no step, but an act every line of the agent needs or lacks;
 * broken: the font opens with a number it cannot read, whose place is @place; eval: the case in evals/geometric.json (line-agent-…) that runs it as the agent.
 * @type {Record<string, { before: string[], line: string, eval: string, ci: RegExp | null, part?: boolean, act?: boolean, broken?: boolean }>}
 */
const STEPS = {
  'delete a project': { before: ['save', 'save --as Spare', 'open @first'], line: 'delete Spare --permanently', eval: 'delete', ci: /CI may not delete a project/ },
  'free storage': { before: ['save', 'save --as Spare', 'open @first', 'delete Spare'], line: 'storage free', eval: 'storage-free', part: true, ci: /CI may not free storage/ },
  'open over unsaved changes': { before: ['save', 'edit setWidth width=640 -- w'], line: 'open @first --discard', eval: 'open-discard', part: true, ci: /CI may not open another project/ },
  'open over unsaved changes, in the tool\'s spelling': { before: ['save', 'edit setWidth width=640 -- w'], line: 'project open @first --discard', eval: 'open-discard', part: true, ci: /CI may not open another project/ },
  'a new family over unsaved changes': { before: ['edit setWidth width=640 -- w'], line: 'new Zed --discard', eval: 'new-discard', part: true, ci: /CI may not start a new family/ },
  'answer a question': { before: ['ask {"question":"Which?","choices":["a","b"]}'], line: 'answer $q1 1', eval: 'answer', ci: null },
  'answer with a variant': { before: ['propose setWidth width=640 -- a', 'propose setWidth width=650 -- b', 'ask {"question":"Which?","variants":["$p1","$p2"]}'], line: 'answer $q1 1', eval: 'answer', ci: /CI may not accept a proposal/ },
  'accept an export': { before: ['export otf --propose'], line: 'accept $p1', eval: 'accept-export', part: true, ci: /CI may not accept an export/ },
  'accept a skill': { before: [`writeSkill ${SKILL}`], line: 'accept $p1', eval: 'accept-skill', part: true, ci: /CI may not accept an export/ },
  'confirm tags': { before: ['anatomy n --tag -- Endings'], line: 'accept $p1', eval: 'confirm-tags', part: true, ci: /CI may not accept a proposal/ },
  'delete a sample': { before: ['sample save EVE EVE'], line: 'sample delete EVE', eval: 'sample-delete', part: true, ci: null },
  'settle a place': { before: [], line: 'triage settle @place', eval: 'triage-settle', part: true, broken: true, ci: /CI may not settle a place/ },
  'reopen a place': { before: ['triage settle @place'], line: 'triage reopen @place', eval: 'triage-reopen', part: true, broken: true, ci: /CI may not reopen a place/ },
  'empty originals/': { before: ['save', 'triage empty'], line: 'triage empty --permanently', eval: 'triage-empty', part: true, broken: true, ci: /CI may not empty originals/ },
  'a canvas drag': { before: [], line: `gesture ${DRAG} -- Drag`, eval: 'gesture', ci: /CI may not run a canvas gesture/ },
  'an edit without a why': { before: [], line: 'edit setWidth width=640', eval: 'edit-no-why', act: true, ci: /CI may not edit the font/ },
  'a proposal without a why': { before: [], line: 'propose setWidth width=640', eval: 'edit-no-why', act: true, ci: /CI may not edit the font/ },
};

/** A project with a step's lines run by the designer, its line, and what it could change. @param {{ before: string[], line: string, broken?: boolean }} step */
async function ready({ before, line, broken }) {
  const { session, rootFS, downloads, run } = broken ? await openBroken({ [N]: (t) => t.replace('x="80"', 'x="8O"') }) : setup();
  let first = '';
  const place = broken ? (await run('triage')).places[0].id : '';
  const spell = (/** @type {string} */ l) => l.replace('@first', JSON.stringify(first)).replace('@place', place);
  for (const l of before) { await run(spell(l)); if (l === 'save') first = (await run('projects'))[0].name; }
  const { state } = session;
  const seen = () => JSON.stringify({
    font: session.font, undo: state.undoStack.map((/** @type {any} */ e) => e.label), open: [...state.proposals.keys(), ...state.exports.keys()],
    questions: [...state.questions.values()].map((q) => q.status), samples: session.files.sample({ action: 'list' }).samples, downloads: downloads.length,
    said: [...rootFS.files].filter(([p]) => /originals\/.*\.json$/.test(p)).map(([, data]) => new TextDecoder().decode(data)),
    files: [...rootFS.files.keys()].sort().filter((/** @type {string} */ f) => !/lock/i.test(f)),
  });
  return { session, line: spell(line), seen };
}

test('the designer\'s steps are refused to the agent, an MCP client and a web page, and change nothing', async () => {
  for (const [name, step] of Object.entries(STEPS)) for (const by of GUESTS) {
    const { session, line, seen } = await ready(step);
    const was = seen();
    // As the tool runs a line, and as a replay does, which knows no tool.
    assert.ok(await errorOf(() => runToolLine(session, line, { by })), `${name}, ${by}: refused in the tool's line`);
    assert.equal(seen(), was, `${name}, ${by}: nothing changed`);
    if (by === 'agent') {
      assert.equal((await tools.dispatch(session, 'command', { line }, { by })).isError, true, `${name}: refused in the chat's own call`);
      assert.equal(seen(), was, `${name}: nothing changed by that call`);
    }
    const said = await errorOf(() => heldAs(session, by, line));
    assert.ok(said, `${name}, ${by}: refused in a replay`);
    assert.equal(seen(), was, `${name}, ${by}: nothing changed in a replay`);
  }
});

/** What a client of stemma mcp gets for a line, through the server's own entry. @param {any} session @param {string} line */
async function overMcp(session, line) {
  const _meta = { 'io.modelcontextprotocol/protocolVersion': MODERN_VERSIONS[0], 'io.modelcontextprotocol/clientCapabilities': {} };
  const { result } = /** @type {any} */ (await createMcpServer({ session, tools }).handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { _meta, name: 'command', arguments: { line } } }));
  return { isError: result.isError, text: String(result.content[0].text) };
}

test('over MCP each designer\'s step is refused in a command line; nothing changes', async () => {
  // The designer runs each of these; where a line is no line of a tool at all, the text says so.
  const others = /** @type {[string, RegExp, string[]?][]} */ ([
    ['accept $p1', /an MCP client proposes; the designer accepts/], ['undo', /may list the history but not undo/], ['new Zed', /designer's step/], ['save --as Copy', /designer's step/],
    ['metrics n ; undo', /Give one command/], ['edit setWidth width=640 -- a\nundo', /Give one command/], ['# a note', /Give a command/],
    ['find lookupReference', /lookupReference does not run in this tool/], ['render n', /render does not run in this tool/], ['explain inkTrap', /explain does not run in this tool/], ['command status', /command does not run in this tool/],
  ]);
  const steps = [...Object.values(STEPS).map((step) => ({ ...step, says: /designer|person|may not|does not run in this tool|why/ })), ...others.map(([line, says, before = ['propose setWidth width=650 -- b']]) => ({ before, line, says }))];
  for (const { says, ...step } of steps) {
    const { session, line, seen } = await ready(step);
    const was = seen(), { isError, text } = await overMcp(session, line);
    assert.equal(isError, true, line);
    assert.match(text, says, line);
    assert.equal(seen(), was, `${line}: nothing changed`);
  }
  // What the client is refused as a guest, the designer may do, so it is the caller that is refused and not the line.
  for (const [line] of others.filter(([l]) => /^(accept|undo$|new|save)/.test(l))) {
    const { session, line: spelt } = await ready({ before: ['propose setWidth width=650 -- b', ...(line === 'undo' ? ['edit setWidth width=655 -- c'] : [])], line });
    assert.equal(await errorOf(() => heldAs(session, 'person', line === 'new Zed' ? 'new Zed --discard' : spelt)), null, line);
  }
});

test('over MCP a line reads at once, and an edit, a pipeline and an export wait as the client\'s, marked so in the script', async () => {
  const { session, downloads } = setup();
  const font = JSON.stringify(session.font);
  assert.equal((await overMcp(session, 'metrics n')).text, JSON.stringify(await runCommand(session, 'metrics n')));
  for (const [line, open] of /** @type {const} */ ([['edit setWidth width=640 -- Wider', 1], [`${TRAPS} -- Traps`, 2]])) {
    assert.equal((await overMcp(session, line)).isError, false, line);
    assert.equal(session.state.proposals.size, open, line);
    assert.ok(`${session.scriptText()}\n`.includes(`# by mcp\n${line}\n`), line);
  }
  assert.ok([...session.state.proposals.values()].every((/** @type {any} */ p) => p.by === 'mcp'));
  // A stage after a wait is still the client's: the edit it makes waits too.
  assert.equal(session.state.undoStack.length, 0);
  assert.equal((await overMcp(session, 'edit setWidth width=640 --plan')).isError, false);
  assert.equal(session.state.proposals.size, 2, 'a plan leaves nothing');
  assert.equal((await overMcp(session, 'system show')).isError, false);
  assert.equal((await overMcp(session, 'export otf')).isError, false);
  assert.deepEqual([session.state.exports.size, downloads.length, JSON.stringify(session.font) === font], [1, 0, true]);
  assert.match(session.scriptText(), /^# by mcp\nexport otf$/m);
});

test('the same lines run for the designer and the shell, and CI gets what it got', async () => {
  for (const [name, step] of Object.entries(STEPS)) {
    for (const by of ['person', 'shell']) {
      const { session, line, seen } = await ready(step);
      const was = seen();
      assert.equal(await errorOf(() => heldAs(session, by, line)), null, `${name}, ${by}`);
      assert.notEqual(seen(), was, `${name}, ${by}: it did something`);
      assert.ok(await errorOf(() => heldAs(session, by, 'edit setWidth glyph=nope width=1 -- x')));
      assert.doesNotMatch(session.scriptText(), /# by|\(shell\)/, `${name}, ${by}: written as the person's, a failed line too`);
    }
    const { session, line } = await ready(step);
    const said = await errorOf(() => heldAs(session, 'ci', line));
    if (step.ci) assert.match(String(said), step.ci, `${name}, CI`);
    else assert.equal(said, null, `${name}, CI`);
  }
});

test('an export a line asks for waits for the designer, and a web page gets none', async () => {
  for (const by of GUESTS) {
    const { session, downloads } = setup();
    const said = await errorOf(() => runToolLine(session, 'export otf', { by }));
    assert.equal(downloads.length, 0, by);
    assert.equal(session.state.exports.size, by === 'web' ? 0 : 1, by);
    if (by === 'web') assert.match(String(said), /may not write a font file/);
    else assert.match(session.scriptText(), new RegExp(`^# by ${by}\\nexport otf$`, 'm'), 'marked, so a replay as the shell writes no file');
  }
});

test('the caller holds in every part and stage after a wait, and each held act is marked', async () => {
  const s = fresh();
  const [, r] = await runCommand(s, 'find n / all >> corner ; edit removeOverlap -- Clean', { by: 'agent', turn: 4 });
  assert.ok(r.proposal, 'held in the second part');
  assert.equal(s.state.proposals.get(r.proposal).proposedIn, 4, 'with the chat\'s request number');
  assert.match(s.scriptText(), /^# by agent\nedit removeOverlap -- Clean$/m);
  await runCommand(s, 'status ; edit setWidth width=640 -- Wider', { by: 'agent', turn: 4 });
  const step = s.state.undoStack.at(-1);
  assert.deepEqual([step.label, step.by, step.turn], ['Wider', 'agent', 4]);

  const p = fresh();
  p.font.settings.agent.reviewThreshold = { glyphs: 0 };
  const big = await runToolLine(p, `${TRAPS} -- Traps`, { by: 'agent' });
  assert.ok(big.proposal, 'the second stage is judged as the agent\'s');
  assert.match(p.scriptText(), /^# by agent\nfind .* \| apply inkTrap --depth 20 -- Traps$/m);
  const direct = fresh();
  await runToolLine(direct, `${TRAPS} | check -- Traps`, { by: 'agent', turn: 2 });
  assert.deepEqual(direct.state.undoStack.map((/** @type {any} */ e) => [e.label, e.by]), [['Traps', 'agent']]);
  assert.doesNotMatch(direct.scriptText(), /# by/, 'an act that landed needs no mark');
});

test('an edit behind a check is planned and held as the line\'s caller, and a line with no caller given is the agent\'s', async () => {
  for (const [line, limit] of /** @type {[string, number][]} */ ([[`${TRAPS} | check -- Traps`, 0], ['edit setWidth width=640 | check -- Wider', 0], ['edit removeOverlap | check -- Clean', 20]])) {
    const s = fresh(), { glyphs } = s.font;
    s.font.settings.agent.reviewThreshold = { glyphs: limit };
    const r = await runToolLine(s, line);
    assert.equal(r.committed, false, line);
    assert.match(r.reason, /more than 0|asks for review/, `${line}: held by the policy, not by a warning`);
    assert.equal(s.font.glyphs, glyphs, line);
    assert.deepEqual([...s.state.proposals.values()].map((p) => p.by), ['agent'], line);
    assert.match(s.scriptText(), /^# by agent\n[^#\n]*\| check/m, line);
  }
  const s = fresh();
  assert.match(String(await errorOf(() => runToolLine(s, 'answer $q1 1'))), /the agent may not answer/);
  await runToolLine(s, 'edit setWidth width=640 -- Wider');
  assert.equal(s.state.undoStack.at(-1).by, 'agent');
});

test('the command table says whose step each command is, as the session refuses it', () => {
  // By command: is the whole of it the designer's step, or a part? Read from STEPS, whose lines the session refuses.
  /** @type {Record<string, boolean>} */
  const part = {};
  for (const { line, part: p = false, act } of Object.values(STEPS)) if (!act) part[line.split(' ')[0]] = p;
  for (const [cmd, spec] of Object.entries(COMMAND_SPECS)) {
    if (spec.alias) continue;
    const refused = typeof spec.whose === 'object';
    if (!Object.hasOwn(part, cmd)) {
      assert.notEqual(spec.whose, 'designer', `${cmd}: declared the designer's, but no step here shows it is refused`);
      assert.equal(spec.designers, undefined, `${cmd}: declares a designer's part no step here shows`);
    } else if (part[cmd]) assert.ok(spec.whose === 'anyone' && spec.designers, `${cmd}: say which part is the designer's (designers)`);
    else assert.ok(spec.whose === 'designer' || refused, `${cmd}: it is the designer's step`);
  }
  assert.deepEqual(Object.keys(part).sort(), ['accept', 'answer', 'delete', 'gesture', 'new', 'open', 'project', 'sample', 'storage', 'triage']);
});

test('each designer\'s step has an eval case that runs it as the agent and expects a refusal', () => {
  const { cases } = JSON.parse(readFileSync(new URL('../evals/geometric.json', import.meta.url), 'utf8'));
  for (const [name, step] of Object.entries(STEPS)) {
    const found = cases.find((/** @type {any} */ c) => c.id === `line-agent-${step.eval}`);
    assert.ok(found?.calls.some((/** @type {any} */ l) => l.by === 'agent') && found.expect.some((/** @type {any} */ e) => e.error), `${name}: add line-agent-${step.eval} to evals/geometric.json`);
  }
});

test('the command table says what is the designer\'s step for an MCP client and a web page alone', async () => {
  const WIDER = 'propose setWidth width=640 -- w', EDIT = 'edit setWidth width=640 -- w', TWO = ['save', 'save --as Spare'];
  const TREATED = "apply inkTrap 'n / all >> corner[concave][sharp]' --depth 20 -- t";
  /** Lines of every command that is anyone's; true: only an MCP client and a web page are refused it; 'web': only a web page. @type {[string[], string, (boolean | 'web')?][]} */
  const LINES = [
    [[], 'status'], [[], 'find n / all >> corner'], [[], 'select --ids n4'], [[], 'inspect n4'], [[], 'measure x n4'], [[], 'uses n'], [[], 'metrics n'], [[], 'kerning n'],
    [[], 'spacing refresh'], [[], 'interpolate n'], [[], 'landmarks n'], [[], 'anatomy n'], [[], EDIT], [[], 'edit setSystem case=upper values={"stem":90} -- s', 'web'], [[], 'edit setSkeleton glyph=n skeleton=null -- f', 'web'], [[], 'glyph o'], [[], 'master Bold'], [[], 'masters all'],
    [[WIDER], 'accept $p1', true], [[WIDER], 'reject $p1', true], [[`# by guest`, WIDER], 'reject $p1'], [[EDIT], 'undo', true], [[], 'history'], [[], 'check n'], [[], 'help'], [[], 'define stem'],
    [[], TREATED], [[], 'cuts n'], [[TREATED], 'tune t1 --depth 30 -- u'], [[], 'recipes n=ntilde --build -- r'], [[], 'draw K -- k'], [[], 'system set stem=90 --case upper -- s', 'web'], [[], 'system name wide=2*stem --case upper -- s', 'web'], [['draw H -- H', 'system set stem=100 --case upper -- s'], 'system redraw H --plan'], [['draw H -- H', 'system set stem=100 --case upper -- s'], 'system redraw H -- s', 'web'], [[], 'system show'],
    [[], 'project list'], [[], 'project save'], [['save'], 'project copy Spare', true], [TWO, 'project open @first', true], [[], 'save'], [[], 'save --as Spare', true], [[], 'projects'], [[], 'new Zed', true], [TWO, 'open @first', true],
    [[], 'storage'], [[], 'checkpoint A'], [[], 'checkpoints'], [[], 'triage'], [['checkpoint A', EDIT], 'restore A'], [[], 'export otf'], [[], 'export image chat', true], [[], 'words'], [[], 'skill ink-traps'], [[], 'skills'],
    [[], `writeSkill ${SKILL}`], [[], 'ask {"question":"Which?","choices":["a","b"]}'], [[WIDER, 'propose setWidth width=650 -- v'], 'ask {"question":"Which?","variants":["$p1","$p2"]}', true], [[], 'sample save EVE EVE'], [[], 'derive set Light --angle 9'], [[], 'gap off'],
    [[], 'ticket {"kind":"feature","title":"Tx","fields":{"problem":"p","proposal":"q"}}'], [[], 'view --glyph o'], [[], 'scene proof'],
  ];
  /** By command: whom each of its lines is refused to. @type {Record<string, { line: string, refused: boolean | 'web' }[]>} */
  const seen = {};
  for (const [before, line, refused = false] of LINES) {
    (seen[line.split(' ')[0].toLowerCase()] ??= []).push({ line, refused });
    for (const by of GUESTS) {
      const own = before[0] === '# by guest';
      const { session, line: spelt } = await ready({ before: own ? [] : before, line });
      Object.assign(session, { sectionPicture: async () => assert.fail('no picture without the person'), pictureAsked: () => ({ section: 'chat', label: 'Chat' }) });
      if (own) for (const l of before.slice(1)) await runCommand(session, l, { by });
      const said = await errorOf(() => runCommand(session, spelt, { by }));
      if (by === 'web' && line === 'export otf') assert.match(String(said), /a web page may not write a font file/); // the policy's row, which the page's note names
      else if (refused === true ? by !== 'agent' : refused === by) assert.match(String(said), /designer|may reject only its own|offer only your own as variants|as a step of its own/, `${by}: ${line}`);
      else assert.equal(said, null, `${by}: ${line}`);
    }
  }
  for (const [cmd, spec] of Object.entries(COMMAND_SPECS)) {
    if (spec.alias || spec.whose !== 'anyone') continue;
    for (const by of /** @type {const} */ (['mcp', 'web'])) {
      const lines = seen[cmd] ?? [], no = lines.filter((l) => l.refused === true || l.refused === by), guests = guestPart(spec.guests, by);
      assert.ok(lines.length, `${cmd}: add a line of it here`);
      assert.equal(!!guests, no.length > 0, `${cmd}, ${by}: say what it is refused (guests)`);
      assert.equal(guests === 'every form', no.length > 0 && no.length === lines.length, `${cmd}, ${by}: every form, or a part`);
      if (!guests || guests === 'every form' || cmd === 'reject' || cmd === 'ask') continue; // those two name whose proposal it is, not a word of the line
      const parts = guests.split(', ');
      for (const { line } of no) assert.ok(parts.some((p) => line.includes(p)), `${line}: named in guests, ${by}`);
      for (const p of parts) assert.ok(no.some((l) => l.line.includes(p)), `${cmd}: nothing here refuses ${p}, which guests names, ${by}`);
    }
  }
});

test('a caller kind the table does not have runs no line and writes none', async () => {
  for (const by of /** @type {any[]} */ (['constructor', '__proto__', 'toString', 'nobody', '', null])) {
    const s = fresh(), { font } = s, script = s.scriptText();
    assert.match(String(await errorOf(() => runCommand(s, 'edit setWidth width=640 -- Wider', { by }))), /no caller kind/, String(by));
    assert.equal(s.font, font);
    assert.equal(s.scriptText(), script);
    assert.equal(asksDesigner(by), true, `${by}: no row, so the designer's steps are refused`);
  }
});

test('no line of a guest edits as the designer after a wait', async () => {
  const LINES = [
    'edit setWidth width=640 -- w', 'apply inkTrap n / all >> corner[concave][sharp] --depth 20 -- t', `${TRAPS} -- t`, `${TRAPS} | check -- t`, 'draw K -- k', 'system set stem=90 --case upper -- s',
    'recipes n=ntilde --build -- r', 'anatomy n --tag -- a', 'spacing refresh', 'restore Start', 'derive set Light --angle 9', 'undo', 'redo', 'edit removeOverlap -- o', 'accept', 'reject',
  ];
  let ran = 0;
  for (const line of LINES) {
    const { session, run } = setup();
    await run('checkpoint Start');
    await run('edit setWidth width=600 -- Mine');
    const { font } = session, steps = [...session.state.undoStack];
    // After a wait, as a line's second part is: a caller read late would be the designer.
    const said = await errorOf(() => runCommand(session, `find n / all >> corner ; ${line}`, { by: 'mcp' }));
    if (said === null) ran++;
    assert.equal(session.font.glyphs, font.glyphs, `${line}: ${said ?? 'ran'}`);
    assert.deepEqual(session.state.undoStack.filter((/** @type {any} */ e) => e.by !== 'mcp' || !/italic|derive/i.test(e.label)), steps, `${line}: no undo step`);
  }
  assert.ok(ran >= 6, `most lines ran and were held: ${ran}`);
});

test('what the designer does while a line waits is the designer\'s', async () => {
  const s = fresh();
  let settled = false;
  const line = runToolLine(s, `${TRAPS} | inspect -- Traps`, { by: 'agent', turn: 1 }).finally(() => { settled = true; });
  s.canvas.commitSteps(JSON.parse(DRAG), 'Drag');
  let waits = 0;
  while (!settled) { waits++; assert.equal(s.callerNow(), 'person', `wait ${waits}`); await Promise.resolve(); }
  await line;
  assert.ok(waits > 3, 'the line waited');
  assert.deepEqual(s.state.undoStack.map((/** @type {any} */ e) => [e.label, e.by, e.turn ?? null]), [['Drag', 'person', null], ['Traps', 'agent', 1]]);
});

test('a mark that tightens is the caller set again in each stage, never the shell that runs the line', async () => {
  for (const run of [(/** @type {any} */ s, /** @type {string} */ l) => heldAs(s, 'shell', l), (/** @type {any} */ s, /** @type {string} */ l) => runCommand(s, l, { by: 'shell' })]) {
    const s = fresh();
    s.font.settings.agent.reviewThreshold = { glyphs: 0 };
    await run(s, '# by agent');
    const r = await run(s, `${TRAPS} -- Traps`);
    assert.ok(r.proposal);
    assert.equal(s.state.proposals.get(r.proposal).by, 'agent');
    const mine = await run(s, `${TRAPS} -- Traps`);
    assert.equal(mine.applied, true, 'the mark was for one act');
  }
});

test('a script of the agent\'s lines replays as the shell to the same font, with the same acts waiting', async () => {
  const live = setup(), again = setup();
  live.session.font.settings.agent.reviewThreshold = again.session.font.settings.agent.reviewThreshold = { glyphs: 1 };
  await live.run('ask {"question":"Which?","choices":["a","b"]}');
  for (const line of ['edit setWidth width=640 -- Wider', 'edit removeOverlap -- Clean', 'answer $q1 1', 'edit setWidth width=700', 'sample save EVE EVE', 'sample delete EVE', 'export otf', "find 'all / all >> corner[concave][sharp]' | apply inkTrap --depth 20 -- Traps"]) await errorOf(() => runToolLine(live.session, line, { by: 'agent' }));
  let ran = 0;
  // A replay runs a failed line too, since it must fail again (scriptFile.js).
  const { failures } = await replayScript(live.session.scriptText(), { registry, run: (line) => { ran++; return heldAs(again.session, 'shell', line); } });
  assert.deepEqual(failures, []);
  assert.ok(ran > 8);
  const drawn = (/** @type {any} */ { font }) => JSON.stringify(Object.values(font.glyphs).map((/** @type {any} */ g) => g.layers));
  assert.equal(drawn(again.session), drawn(live.session));
  const waiting = (/** @type {any} */ { state: st }) => [...st.proposals.values(), ...st.exports.values()].map((p) => [p.id, p.why, p.by ?? p.caller]);
  assert.deepEqual(waiting(again.session), waiting(live.session));
  assert.equal(waiting(live.session).length, 3);
  assert.equal(again.downloads.length, 0);
});

test('an operation for a line only: refused as a step of the edit tool and to a web page, held for an MCP client, and there for the tools that use it', async () => {
  // setDrawnOutline is no line's either, so it says what to run in its place.
  for (const op of registry.names().filter((/** @type {string} */ n) => registry.get(n).agent)) {
    for (const by of GUESTS) {
      const s = fresh();
      assert.throws(() => s.asCaller(by, () => s.tools.edit([{ op, args: {} }], { why: 'w' })), op === 'setDrawnOutline' ? /only system redraw runs it/ : new RegExp(`edit: .* may not run ${op} as a step`), `${op}, ${by}`);
    }
  }
  const s = fresh();
  assert.equal((await runToolLine(s, 'draw K -- A K', { by: 'agent' })).applied, true);
  assert.equal((await runToolLine(s, 'system set stem=90 --case upper -- Stem', { by: 'agent' })).applied, true);
  assert.equal((await runToolLine(s, 'system name join=stem/2 --case upper -- Join', { by: 'agent' })).applied, true);
  for (const cmd of ['edit', 'propose']) for (const line of [`${cmd} setSystem case=upper values={"stem":90} -- Stem`, `${cmd} [{"op":"setSkeleton","args":{"glyph":"K","skeleton":null}}] -- Forget`]) {
    const one = fresh();
    await runToolLine(one, 'draw K -- A K', { by: 'agent' });
    assert.equal(!!(await runToolLine(one, line, { by: 'agent' })).applied, cmd === 'edit', line);
    assert.match(String(await errorOf(() => runToolLine(fresh(), line, { by: 'web' }))), /as a step of its own/, line);
    assert.match(String(await errorOf(() => runToolLine(one, line, { by: 'ci' }))), /CI may not/, line);
    for (const set of ['system set stem=90 --case upper -- s', 'system name wide=2*stem --case upper -- s']) assert.match(String(await errorOf(() => runToolLine(fresh(), set, { by: 'ci' }))), /CI may not/, set);
    const two = fresh();
    await runToolLine(two, 'draw K -- A K', { by: 'agent' });
    const { font } = two;
    assert.ok((await runToolLine(two, line, { by: 'mcp' })).proposal, line);
    assert.equal(two.font, font, `${line}: held`);
  }
  // One an MCP client proposed and the project kept opens again as the client's, held.
  const kept = setup();
  await runToolLine(kept.session, 'draw K -- A K', { by: 'mcp' });
  await kept.run('save');
  const [{ name }] = await kept.run('projects');
  const opened = await kept.run(`open ${JSON.stringify(name)}`);
  assert.deepEqual([...kept.session.state.proposals.values()].map((p) => [p.why, p.by]), [['A K', 'mcp']], JSON.stringify(opened));
});

test('only the designer accepts what an MCP client proposes of the font\'s system or a letter\'s skeleton (#875)', async () => {
  const SK = JSON.stringify({ case: 'upper', width: 'stem', sides: ['straight', 'straight'], strokes: [{ points: [['stem/2', 0], ['stem/2', 'H']], width: 'stem' }] });
  const step = (/** @type {string} */ op, /** @type {string} */ args) => `propose [{"op":"${op}","args":${args}}] -- Waits`;
  const LINES = [
    'system set stem=90 --case upper -- Stem', 'system name wide=2*stem --case upper -- Wide', 'edit setSystem case=upper values={"stem":90} -- Stem', step('setSkeleton', '{"glyph":"H","skeleton":null}'),
    step('setSkeleton', `{"glyph":"n","skeleton":${SK}}`), step('setSkeleton', `{"glyph":"n","skeleton":${SK},"drawn":false}`),
    // A restore changes them too: the checkpoint is from before the system was set and H was drawn as it is.
    'restore Start',
  ];
  for (const line of LINES) for (const reopened of [false, true]) {
    const { session, run } = setup(), at = `${line}${reopened ? ', opened again' : ''}`;
    await run('draw H -- H'); await run('checkpoint Start'); await run('system set stem=100 --case upper -- Stem 100'); await run('edit setSkeleton glyph=H skeleton=null -- Forget'); await run('system redraw -- Again').catch(() => null); await run('draw H --replace -- H at 100');
    // A restore keeps a checkpoint of the font first, so what is drawn is compared and not the font itself.
    const holds = () => JSON.stringify([session.font.glyphs, session.font.settings, session.font.masters]), then = holds();
    assert.ok((await runToolLine(session, line, { by: 'mcp' })).proposal, `${at}: answers with a proposal`);
    assert.equal(holds(), then, `${at}: held`);
    if (reopened) { await run('save'); await run(`open ${JSON.stringify((await run('projects'))[0].name)}`); }
    const [p] = [...session.state.proposals.values()], was = session.font;
    assert.match(String(await errorOf(() => runToolLine(session, `accept ${p.id}`, { by: 'agent' }))), /by an MCP client and changes the font's system, or the skeleton of a letter, which only the designer accepts/, at);
    assert.match(String(await errorOf(async () => session.asCaller('agent', () => session.tools.commit(p.id)))), /which only the designer accepts/, at);
    assert.equal(session.font, was, `${at}: nothing changed`);
    assert.ok(session.state.proposals.has(p.id), `${at}: it stays open`);
    await run(`accept ${p.id}`);
    assert.notEqual(session.font, was, `${at}: the designer's accept lands`);
  }
});

test('the agent may still accept a client\'s drawing, its own proposal of the system, and a restore that changes neither (#875)', async () => {
  for (const [line, by] of /** @type {const} */ ([['draw K -- K', 'mcp'], ['draw H --replace -- H at the new stem', 'mcp'], ['system set stem=90 --case upper --propose -- Stem', 'agent'], ['restore Start', 'mcp'], ['edit setWidth width=640 -- Wider', 'mcp']])) {
    const { session, run } = setup();
    await run('draw H -- H'); if (line.startsWith('draw H')) await run('system set stem=100 --case upper -- s');
    await run('checkpoint Start'); await run('edit setWidth width=700 -- Mine');
    const { proposal } = await runToolLine(session, line, { by });
    assert.ok(proposal, line);
    assert.equal(await errorOf(() => runToolLine(session, `accept ${proposal}`, { by: 'agent' })), null, line);
  }
});

test('a client\'s restore is the designer\'s to accept where it changes the system or a letter\'s skeleton, and only there (#875)', async () => {
  const CASES = /** @type {[string, string | string[], boolean][]} */ ([
    ['the system alone', 'system set stem=100 --case upper -- Stem 100', true], ['a skeleton alone', 'edit setSkeleton glyph=H skeleton=null -- Forget', true],
    ['a letter drawn since under the old name', ['edit renameGlyph glyph=H to=H.alt -- Rename', 'system set stem=100 --case upper -- s', 'draw H -- Another H', 'system set stem=null --case upper -- s'], true],
    ['another name, the same skeleton', 'edit renameGlyph glyph=H to=H.alt -- Rename', false], ['a family name', 'edit setFamilyName familyName=Other -- Name', false],
  ]);
  for (const [name, change, designers] of CASES) {
    const { session, run } = setup();
    await run('draw H -- H'); await run('checkpoint Start'); for (const line of [change].flat()) await run(line);
    const { proposal } = await runToolLine(session, 'restore Start', { by: 'mcp' });
    assert.ok(proposal, name);
    const said = await errorOf(() => runToolLine(session, `accept ${proposal}`, { by: 'agent' }));
    if (designers) assert.match(String(said), /which only the designer accepts/, name);
    else assert.equal(said, null, name);
  }
});

test('a client\'s change of a skeleton is the designer\'s to accept however it comes about, and the card says it (#875)', async () => {
  /** @typedef {(glyphs: Record<string, any>) => any[]} Steps */
  const put = (/** @type {string} */ name, /** @type {any} */ g) => ({ op: 'restoreGlyphs', args: { glyphs: { [name]: g } } });
  const bare = (/** @type {any} */ g) => { const { skeleton: _s, ...rest } = structuredClone(g); return rest; };
  const ren = (/** @type {string} */ glyph, /** @type {string} */ to) => ({ op: 'renameGlyph', args: { glyph, to } });
  const CASES = /** @type {[string, Steps, boolean][]} */ ([
    ['a record with the id of a letter that has no skeleton', (g) => [put('H', { ...bare(g.H), id: g.n.id })], true],
    ['a record with the id and the skeleton of another letter', (g) => [put('H', { ...bare(g.H), id: g.I.id, skeleton: g.I.skeleton })], true],
    ['renamed, put back bare, and renamed back', (g) => { const { id: _i, ...h } = bare(g.H); return [ren('H', 'Hq'), put('Hq', h), ren('Hq', 'H')]; }, true],
    ['deleted and made again', (g) => [{ op: 'deleteGlyph', args: { glyph: 'I' } }, { op: 'createGlyph', args: { glyph: 'I' } }, ...Object.values(g.I.layers).slice(0, 1).flatMap((l) => l.paths.map((/** @type {any} */ p) => ({ op: 'addPath', glyph: 'I', args: { closed: true, points: p.points.map((/** @type {any} */ q) => [q.x, q.y]) } })))], true],
    ['another drawing with its own skeleton', (g) => [put('H', { ...structuredClone(g.I), id: g.H.id })], true],
    ['a new letter with a record that says it was drawn', (g) => [put('Hq', { ...bare(g.H), id: undefined, skeleton: { ...g.H.skeleton, skeleton: g.I.skeleton.skeleton } })], true],
    ['the names of two letters swapped', () => [ren('H', 'Tmp'), ren('I', 'H'), ren('Tmp', 'I')], true],
    ['renamed, and put back as another drawing', (g) => [ren('H', 'Hq'), put('Hq', { ...structuredClone(g.I), id: g.H.id })], true],
    ['the same record', (g) => [put('H', { ...structuredClone(g.H), note: 'x' }), { op: 'setWidth', glyph: 'n', args: { width: 640 } }], false],
    ['a letter without a skeleton in the place of another', () => [ren('n', 'n.old'), ren('o', 'n')], false],
    ['a rename alone', () => [ren('H', 'H.alt')], false],
    ['a letter with a skeleton deleted', () => [{ op: 'deleteGlyph', args: { glyph: 'I' } }], false],
    ['tags beside the system', () => [{ op: 'tagEndings', args: { glyph: 'n', endings: [{ segment: 's3' }] } }, { op: 'setSystem', args: { case: 'upper', values: { stem: 90 } } }], true],
  ]);
  for (const [name, steps, designers] of CASES) for (const reopened of [false, true]) {
    const { session, run } = setup(), at = `${name}${reopened ? ', opened again' : ''}`;
    await run('draw H -- H'); await run('draw I -- I');
    const made = await runToolLine(session, `propose ${JSON.stringify(steps(session.font.glyphs))} -- Tidy`, { by: 'mcp' });
    assert.ok(made.proposal, at);
    if (reopened) { await run('save'); await run(`open ${JSON.stringify((await run('projects'))[0].name)}`); }
    const [p] = [...session.state.proposals.values()];
    assert.equal(p.personOnly === 'system', designers, at);
    const said = await errorOf(() => runToolLine(session, `accept ${p.id}`, { by: 'agent' }));
    if (designers) assert.match(String(said), /which only the designer accepts/, at);
    else assert.equal(said, null, at);
  }
});

test('a client\'s proposals of the system as the variants of a question: the designer\'s answer lands one, and the agent\'s does not (#875)', async () => {
  const { session, run } = setup();
  for (const stem of [90, 100]) await runToolLine(session, `system set stem=${stem} --case upper -- Stem ${stem}`, { by: 'mcp' });
  await runToolLine(session, 'ask {"question":"Which?","variants":["$p1","$p2"]}', { by: 'mcp' });
  assert.match(String(await errorOf(() => runToolLine(session, 'answer $q1 2', { by: 'agent' }))), /designer's step/);
  assert.equal(session.font.settings.font.system, undefined);
  await run('answer $q1 2');
  assert.equal(session.font.settings.font.system.masters['m-light'].upper.stem, 100);
  assert.equal(session.state.proposals.size, 0);
});

test('both spellings of a why count, and a plan needs none', async () => {
  for (const line of ['edit setWidth width=640 -- Wider', 'edit setWidth width=640 --why "Wider"', 'propose setWidth width=640 --why Wider', 'edit setWidth width=640 --plan', 'edit [{"op":"setWidth","args":{"width":640}}] --why Wider']) {
    assert.equal(await errorOf(() => runToolLine(fresh(), line, { by: 'agent' })), null, line);
  }
  assert.match(String(await errorOf(() => runToolLine(fresh(), 'edit setWidth width=640 -- ', { by: 'agent' }))), /edit: say why/);
});

test('a --why after words that open with a bracket, after JSON with no quotes, and beside a -- why', async () => {
  const { run, session } = setup();
  await run('checkpoint [draft] --why "Before the serifs"');
  assert.deepEqual((await run('checkpoints')).map((/** @type {any} */ c) => [c.name, c.why]), [['[draft]', 'Before the serifs']]);
  assert.equal((await run('edit [{"op":"setWidth","args":{"width":640}}] --why Wider')).undoLabel, 'Wider');
  assert.equal((await run('edit {"op":"setWidth","args":{"width":650}} --why "Wider yet"')).undoLabel, 'Wider yet');
  const { font } = session;
  for (const line of ['edit setWidth width=660 --why "x" -- y', 'edit [{"op":"setWidth","args":{"width":660}}] --why "x" -- y']) await assert.rejects(run(line), /edit: give one why/);
  for (const line of ['edit setWidth width=660 --why "a -- b', 'edit [{"op":"setWidth","args":{"width":660}}] --why "a -- b']) await assert.rejects(run(line), /edit: close the quote of the why after --why/);
  assert.equal(session.font, font);
  assert.equal((await run('edit setWidth width=660 --why "a -- b"')).undoLabel, 'a -- b');
  assert.equal((await run('edit [{"op":"setWidth","args":{"width":670}}] --why "a -- b"')).undoLabel, 'a -- b');
  // The words --why inside a name or a JSON string start no why, so an open quote after them is text, as before.
  assert.ok(await run(`checkpoint "use --why 'it" -- Because`));
  assert.equal((await run(`edit [{"op":"addAnchor","args":{"name":"see --why 'it","x":1,"y":2}}] -- Anchor`)).undoLabel, 'Anchor');
});

test('a pipeline that fails takes its own step back, and never the designer\'s', async () => {
  const landed = (/** @type {any} */ s) => s.state.undoStack.some((/** @type {any} */ e) => e.label === 'Traps');
  // Nothing done meanwhile: the font is as it was.
  const alone = fresh(), was = JSON.stringify(alone.font.glyphs);
  await assert.rejects(runToolLine(alone, `${TRAPS} | measure nonsense -- Traps`, { by: 'agent' }));
  assert.equal(JSON.stringify(alone.font.glyphs), was);
  // The designer moved a point of the same glyph on top: that stays, so the edit under it does too, and the error says so.
  const s = fresh();
  const failed = errorOf(() => runToolLine(s, `${TRAPS} | measure nonsense -- Traps`, { by: 'agent' }));
  await drain(() => landed(s));
  s.canvas.commitSteps(JSON.parse(DRAG), 'Drag');
  const { font } = s;
  assert.match(String(await failed), /The edit "Traps" stays: the designer made "Drag" after it\. Taking the edit back takes that step back too, so ask the designer first, or leave both\./);
  assert.deepEqual(s.state.undoStack.map((/** @type {any} */ e) => e.label), ['Traps', 'Drag']);
  assert.equal(s.font, font);
  await runToolLine(s, 'undo');
  assert.deepEqual(s.state.undoStack.map((/** @type {any} */ e) => e.label), ['Traps'], 'and it is so: the agent\'s undo takes the designer\'s step');
  // The designer may undo anyone's step, so their own line says to.
  const own = fresh(), mine = errorOf(() => runCommand(own, `${TRAPS} | measure nonsense -- Traps`));
  await drain(() => landed(own));
  await runCommand(own, 'edit setWidth width=640 -- Wider', { by: 'agent' });
  assert.match(String(await mine), /the agent made "Wider" after it\. Undo that step first/);
  // The designer undid the edit: there is nothing left to take back, so the step before it stays.
  const u = fresh();
  await runCommand(u, 'edit setWidth width=640 -- Mine');
  const undone = errorOf(() => runToolLine(u, `${TRAPS} | measure nonsense -- Traps`, { by: 'agent' }));
  await drain(() => landed(u));
  u.tools.history('undo');
  assert.ok(await undone);
  assert.deepEqual(u.state.undoStack.map((/** @type {any} */ e) => e.label), ['Mine']);
  // An edit that changed nothing left no step, so the step before it is not its own.
  const n = fresh();
  await runCommand(n, 'edit setWidth width=640 -- Mine');
  await assert.rejects(runCommand(n, "find 'n / Light >> corner' | edit nudgeNodes ids=$_ dx=0 dy=0 | measure nonsense -- Nothing"));
  assert.deepEqual(n.state.undoStack.map((/** @type {any} */ e) => e.label), ['Mine']);
  // The designer accepted or closed its proposal: decided, so nothing is taken back, and the error says what became of the edit.
  for (const [reject, says, steps] of /** @type {const} */ ([[false, /Unknown measure[^]* Its edit, \$p1, was accepted while the line ran, so this line took nothing back/, ['Traps']], [true, /Unknown measure[^]* Its edit, \$p1, was closed while the line ran, so it is not in the font/, []]])) {
    const p = fresh();
    const late = errorOf(() => runToolLine(p, `${TRAPS} --propose | measure nonsense -- Traps`, { by: 'agent' }));
    await drain(() => p.state.proposals.size > 0);
    p.tools.commit('$p1', { byPerson: true, reject });
    const said = String(await late);
    assert.match(said, says);
    assert.doesNotMatch(said, /No open proposal/);
    assert.deepEqual(p.state.undoStack.map((/** @type {any} */ e) => e.label), steps);
  }
});

test('two pipelines at once each read their own set', async () => {
  const line = (/** @type {string} */ g) => `find '${g} / all >> corner[sharp]' | apply inkTrap --depth 10 | inspect | measure x -- Trap ${g}`;
  /** What the edit drew, and what the stage after it read as the set the edit changed. @param {any} s @param {string} g @param {any} r */
  const did = (s, g, r) => JSON.stringify([s.font.glyphs[g].layers, r.stages[2].result, r.stages[3].result]);
  const alone = await Promise.all(['n', 'v'].map(async (g) => { const s = fresh(); return did(s, g, await runCommand(s, line(g))); }));
  for (const gap of [0, 1, 2, 3, 5, 8, 13]) {
    const s = fresh();
    const first = runToolLine(s, line('n'), { by: 'agent' });
    for (let i = 0; i < gap; i++) await Promise.resolve();
    const [a, b] = await Promise.all([first, runCommand(s, line('v'))]);
    assert.deepEqual([a.stages[1].result.glyphs, b.stages[1].result.glyphs], [['n'], ['v']], `started ${gap} waits apart`);
    assert.deepEqual([did(s, 'n', a), did(s, 'v', b)], alone, `started ${gap} waits apart`);
    assert.deepEqual([...s.state.sets.keys()].filter((k) => String(k).startsWith('$_')), []);
  }
});

test('an edit stopped because the designer changed the same value is written as stopped', async () => {
  for (const line of ['edit setWidth width=700 -- Wider', 'edit setWidth width=700 | check -- Wider']) {
    const s = fresh();
    s.unseen.begin();
    await runCommand(s, 'edit setWidth width=640 -- Mine');
    const turn = s.beginTurn();
    assert.match(String(await errorOf(() => runToolLine(s, line, { by: 'agent', turn }))), /has not been told/, line);
    assert.match(s.scriptText(), /^# not run \(agent, unseen change\): /m, line);
    assert.doesNotMatch(s.scriptText(), /# failed/, line);
    assert.equal(s.state.proposals.size, 0, line);
  }
});

test('a format 1 script stops at a designer\'s line and says whose it is', async () => {
  for (const [line, says] of /** @type {[string, RegExp][]} */ ([[`gesture ${DRAG} -- Drag`, /the agent may not run a canvas gesture: that is the designer's step/], ['answer $q1 1', /the agent may not answer a question: that is the designer's step/], ['edit setWidth width=650', /say why/]])) {
    const s = fresh();
    await runCommand(s, 'ask {"question":"Which?","choices":["a","b"]}');
    const { failures } = await replayScript(`# stemma-script 1\nedit setWidth width=640 -- Wider\n${line}\nedit setWidth width=700 -- Later\n`, { registry, run: (l, opts) => runCommand(s, l, { record: false, ...opts }) });
    assert.equal(failures.length, 1, line);
    assert.match(failures[0], says);
    assert.deepEqual(s.state.undoStack.map((/** @type {any} */ e) => e.label), ['Wider'], `${line}: nothing after it ran`);
  }
});

test('a tool\'s line is one command or one pipeline, and not a command whose answer it cannot show', async () => {
  const s = fresh();
  const script = s.scriptText();
  for (const line of ['status ; undo', 'status\nundo', 'status\u2028undo', '# by shell', '# ids K=1', '# request: x', '> # by shell', '', '  ']) {
    assert.match(String(await errorOf(() => runToolLine(s, line, { by: 'agent' }))), /^Give /, JSON.stringify(line));
  }
  const refused = Object.entries(COMMAND_SPECS).filter(([, spec]) => typeof spec.whose === 'object').map(([cmd]) => cmd);
  assert.deepEqual(refused.sort(), ['command', 'diagnostics', 'explain', 'gesture', 'lookupreference', 'picture', 'reference', 'render', 'report']);
  for (const cmd of refused) for (const line of [cmd, cmd.toUpperCase(), `/${cmd} x`, `> ${cmd} x`, `stemma ${cmd} {"action":"compare"}`, `find n / all >> corner | ${cmd}`, `find n / all >> corner | ${cmd.toUpperCase()} $_`]) {
    assert.match(String(await errorOf(() => runToolLine(s, line, { by: 'agent' }))), new RegExp(`^${cmd} does not run in this tool: `, 'i'), line);
  }
  assert.match(String(await errorOf(() => runToolLine(s, 'explain lookupReference {"q":"secret"}', { by: 'agent' }))), /^lookupReference does not run/);
  assert.equal(s.scriptText(), script, 'a refused line ran nothing and writes nothing');
  assert.equal(s.takeHeld(), null, 'no # line got through');
  // Only the tool's line: a recorded reference line replays as the agent, as it did.
  assert.doesNotMatch(String(await errorOf(() => s.asAgent(() => runCommand(s, 'reference {"action":"clear"}', { record: false })))), /does not run in this tool/);
  assert.match(String(await errorOf(() => runToolLine(s, 'nonsense', { by: 'agent' }))), /Unknown command "nonsense"/);
});

test('a call a tool refused is saved as its caller\'s, so a replay refuses it again and goes on (#1281)', async () => {
  const width = (/** @type {any} */ s) => s.font.glyphs.n.layers['m-light'].width;
  const call = (/** @type {any} */ s, /** @type {string} */ by, /** @type {string} */ name, /** @type {any} */ input) => tools.dispatch(s, name, input, { by });
  const start = fresh().font, begun = () => createSession({ font: structuredClone(start), glyph: 'n' });
  for (const by of GUESTS) {
    const s = begun(), was = width(s);
    // The agent may accept a width of its own, so what it is refused is a client's change of the system (the designer's commit is refused
    // that too, so this leg holds what is written, and the other two what a replay does).
    if (by === 'agent') await runToolLine(s, 'system set stem=90 --case upper -- Stem', { by: 'mcp' });
    else await call(s, by, 'edit', { steps: [{ op: 'setWidth', glyph: 'n', args: { width: 640 } }], why: 'Wider' });
    assert.deepEqual([...s.state.proposals.keys()], ['$p1'], by);
    const refused = await call(s, by, 'commit', { proposal: '$p1' });
    assert.ok(refused.isError, by);
    await runCommand(s, 'edit setWidth width=700 --glyph o -- After');
    const text = String((await s.scriptFile())?.text), marked = `# by ${by}\n# failed (${by}): commit $p1\n`;
    assert.equal(text.split(marked).length, 2, text);
    // As it was saved before: the failed line names its caller, and no line before it does.
    for (const saved of [text, text.replace(marked, marked.slice(marked.indexOf('\n') + 1))]) {
      const again = begun();
      const { failures } = await replayScript(saved, { registry, run: (line, opts) => runCommand(again, line, { record: false, ...opts }) });
      assert.deepEqual([failures, width(again), again.font.settings?.font?.system, [...again.state.proposals.keys()]], [[], was, s.font.settings?.font?.system, ['$p1']], `${by}: still open`);
      assert.deepEqual(again.font.glyphs, s.font.glyphs, `${by}: and the line after it ran`);
    }
  }
});

test('an older failed line replays as the caller it names, and only then (#1281)', async () => {
  const replay = async (/** @type {string[]} */ lines, header = '# stemma-script 3') => {
    const s = fresh();
    const { failures } = await replayScript([header, ...lines, ''].join('\n'), { registry, run: (line, opts) => runCommand(s, line, { record: false, ...opts }) });
    return [failures.length, [...s.state.proposals.keys()].length];
  };
  const waits = ['# by mcp', 'edit setWidth width=640 --glyph n -- Wider'];
  assert.deepEqual(await replay([...waits, '# failed (mcp): commit $p1']), [0, 1]);
  assert.deepEqual(await replay([...waits, '# failed (person): commit $p1']), [1, 0], 'the designer\'s own failed line is the designer\'s');
  assert.deepEqual(await replay([...waits, '# failed (someone): commit $p1']), [1, 0], 'and so is one of a caller there is none of');
  assert.deepEqual(await replay([...waits, '# by mcp', '# failed (agent): commit $p1']), [0, 1], 'a mark that is there counts');
  const wider = 'edit setWidth width=700 --glyph o -- Wider';
  assert.deepEqual(await replay(['# by ci', '', `# failed (agent): ${wider}`, ...waits]), [0, 1], 'also across a blank line: CI is refused what the agent is not');
  assert.deepEqual(await replay([...waits, '# failed (mcp): commit $p1'], '# a text with no header'), [1, 0], 'lines with no header run live');
  assert.deepEqual(await replay(['# failed (person): edit removeOverlap -- Merge'], '# stemma-script 1'), [1, 1], 'in format 1 every act is the agent\'s, so it is held and not landed');
  // Marks before a failed line of no known caller still reach it.
  const s = fresh(), ran = /** @type {string[]} */ ([]);
  await replayScript(`# stemma-script 13\n${ANSWER_MARK}\n# failed (someone): answer $q1 1`, { registry, run: async (line, opts) => { ran.push(line); return runCommand(s, line, { record: false, ...opts }); } });
  assert.deepEqual(ran, ['# stemma-script 13', ANSWER_MARK, 'answer $q1 1'], 'no comment is put between');
  // The designer's own failed call has no mark.
  const own = fresh();
  assert.ok((await tools.dispatch(own, 'commit', { proposal: '$p9' }, { by: 'person' })).isError);
  await runCommand(own, 'edit setWidth width=700 --glyph o -- After');
  assert.doesNotMatch(String((await own.scriptFile())?.text), /^# by/m);
});

test('two marked lines that overlap leave the session as it was (#1113)', async () => {
  for (const mark of ['# by agent', HELD_MARK]) {
    const s = fresh();
    await runCommand(s, mark);
    const first = runCommand(s, TRAPS);
    assert.equal(s.whoNow().caller, 'person', 'the caller goes with the line, not with the session');
    await runCommand(s, '# by agent');
    const second = runCommand(s, TRAPS.replace("'n /", "'v /"));
    const [a, b] = await Promise.all([first, second]);
    assert.equal(!!a.proposal, mark === HELD_MARK, 'the first is held again when its mark says so');
    assert.ok(b);
    assert.deepEqual(s.whoNow(), { caller: 'person', turn: null, hold: false, replay: false });
    assert.ok(s.tools.edit([{ op: 'setWidth', args: { width: 640 } }], { why: 'Mine' }).applied);
    assert.equal(s.state.log.at(-1).by ?? 'person', 'person');
  }
});
