// Questions with choices and canvas threads (tools.ask / tools.answer), against a real
// session: no DOM. The cards themselves are checked in the browser smoke.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { runCommand, runToolLine } from '../src/agent/cli.js';
import { registry } from '../src/kernel/index.js';
import { replayScript, readScriptHeader, ANSWER_MARK, ANSWER_FORMAT } from '../src/agent/scriptFile.js';

const fresh = () => createSession({ font: createSampleFont(), glyph: 'n' });
const trap = (depth) => `apply inkTrap 'n / all >> corner[concave][turnAngle>=80]' --depth ${depth} --propose`;

test('ask stores an open question, tells the agent to end its turn, and shows in context', () => {
  const s = fresh();
  const r = s.tools.ask({ question: 'Which serif?', choices: ['Bracketed', 'Slab'], fields: { Height: 40 } });
  assert.equal(r.question, '$q1');
  assert.deepEqual(r.choices, ['1. Bracketed', '2. Slab']);
  assert.match(r.next, /End your turn/);
  const q = s.state.questions.get('$q1');
  assert.equal(q.status, 'open');
  assert.deepEqual(q.fields, { Height: '40' });
  assert.ok(JSON.stringify(s.tools.context()).includes('$q1'));
});

test('ask refuses bad input: no question, too few choices, a point that is not there, a variant that is not a proposal', () => {
  const s = fresh();
  assert.throws(() => s.tools.ask({ choices: ['a', 'b'] }), /question/);
  assert.throws(() => s.tools.ask({ question: 'x', choices: ['only'] }), /2 to 6/);
  assert.throws(() => s.tools.ask({ question: 'x', choices: ['a', 'b'], at: ['n/Light/n999'] }), /not a point/);
  assert.throws(() => s.tools.ask({ question: 'x', variants: ['$p1', '$p2'] }), /not an open proposal/);
});

test('answer by number or label, with changed fields and a comment, as one line for the chat', () => {
  const s = fresh();
  s.tools.ask({ question: 'Which serif?', choices: ['Bracketed', 'Slab'], fields: { Height: 40 } });
  assert.throws(() => s.tools.answer('$q1', { choice: 3 }), /choose 1 to 2/);
  assert.throws(() => s.tools.answer('$q1', { choice: 1, fields: { Width: 2 } }), /no field Width/);
  const r = s.tools.answer('$q1', { choice: 'slab', fields: { Height: 36 }, comment: 'Keep it low.' });
  assert.equal(r.choice, 2);
  assert.equal(r.text, 'Answer to $q1 (Which serif?): 2. Slab; Height 36 (changed by me). Keep it low.');
  assert.throws(() => s.tools.answer('$q1', { choice: 1 }), /already answered/);
});

test('a question with variants accepts the chosen proposal and rejects the rest', async () => {
  const s = fresh();
  await runCommand(s, trap('0.4stem'));
  await runCommand(s, trap('0.8stem'));
  const r = await runCommand(s, 'ask {"question":"Which depth?","variants":["$p1","$p2"],"at":["n/Light/n19"]}');
  assert.match(r.choices[1], /^2\. B · Ink traps at 0\.8 stem/);
  assert.equal(r.thread, 'shown on the canvas with 2 variants');
  const a = await runCommand(s, 'answer $q1 B -- deeper');
  assert.equal(a.accepted, '$p2');
  assert.equal(s.state.proposals.size, 0);
  const traps = s.font.glyphs.n.layers[s.state.master].treatments.filter((t) => t.type === 'inkTrap');
  assert.equal(traps.length, 1);
  assert.equal(traps[0].params.depth, '0.8stem');
});

test('a chosen variant that is refused leaves the others open and the question unanswered', async () => {
  const s = fresh();
  const wide = (width) => s.tools.edit(['n', 'v'].map((glyph) => ({ op: 'setWidth', glyph, args: { width } })), { why: `${width} wide`, propose: true }).proposal;
  const other = s.tools.edit([{ op: 'setWidth', glyph: 'o', args: { width: 500 } }], { why: 'Another', propose: true }).proposal;
  const vs = [wide(700), wide(720), wide(740)];
  s.tools.ask({ question: 'How wide?', variants: vs });
  await runCommand(s, 'edit setWidth width=655 --glyph n');
  const before = [[...s.state.proposals.keys()], s.state.log.length, s.font], heard = [];
  const off = s.subscribe((why) => heard.push(why));
  assert.throws(() => s.tools.answer('$q1', { choice: 2 }), /the width of n changed since it was proposed, and accepting it would undo that\. Accept it without n, undo the later change first/);
  assert.deepEqual([[...s.state.proposals.keys()], s.state.log.length, s.font], before);
  assert.deepEqual([s.state.questions.get('$q1').status, heard], ['open', []]);
  off();
  // With the later change undone, the same answer lands and rejects the rest.
  s.tools.history('undo');
  assert.match(s.tools.answer('$q1', { choice: 2 }).text, /I accepted/);
  assert.deepEqual(['n', 'v'].map((g) => s.font.glyphs[g].layers[s.state.master].width), [720, 720]);
  assert.deepEqual([...s.state.proposals.keys()], [other]);
});

test('a chosen variant with nothing left to land leaves the others open, and one proposal is no two variants', async () => {
  const s = fresh();
  const id = s.font.glyphs.n.layers[s.state.master].paths[0].points.find((p) => p.kind === 'node').id;
  const [moves, wide] = [s.tools.edit([{ op: 'moveNodes', glyph: 'n', args: { ids: [id], dx: 5, dy: 0 } }], { why: 'Moved', propose: true }).proposal, s.tools.edit([{ op: 'setWidth', glyph: 'o', args: { width: 700 } }], { why: 'Wider', propose: true }).proposal];
  assert.throws(() => s.tools.ask({ question: 'Which?', variants: [moves, wide, moves] }), new RegExp(`\\${moves} is given twice`));
  s.tools.ask({ question: 'Which?', variants: [moves, wide] });
  await runCommand(s, 'glyph n');
  s.tools.edit([{ op: 'deleteNodes', glyph: 'n', args: { ids: [id] } }], { why: 'Gone', allMasters: true });
  const font = s.font, log = s.state.log.length;
  assert.throws(() => s.tools.answer('$q1', { choice: 1 }), new RegExp(`\\${moves} cannot be accepted: the font has changed since it was proposed \\(n\\), and nothing of it is left to land\\. Nothing changed: the other variants are still open`));
  assert.ok(s.font === font && s.state.log.length === log);
  assert.deepEqual([[...s.state.proposals.keys()], s.state.questions.get('$q1').status], [[moves, wide], 'open']);
  assert.equal(s.tools.answer('$q1', { choice: 2 }).accepted, wide);
  assert.equal(s.font.glyphs.o.layers[s.state.master].width, 700);
});

test('a refused answer replays as it went, and one saved before the others stayed open rejects them as it did', async () => {
  const s = fresh();
  for (const width of [700, 720]) await runCommand(s, `propose setWidth width=${width} --glyph o -- ${width} wide`);
  await runCommand(s, 'propose setWidth width=800 --glyph v -- Another');
  await runCommand(s, 'ask {"question":"How wide?","variants":["$p1","$p2"]}');
  await runCommand(s, 'edit setWidth width=655 --glyph o -- Mine');
  await assert.rejects(runCommand(s, 'answer $q1 1'), /\$p1 is stale: the width of o changed.*Nothing changed/);
  await runCommand(s, 'undo');
  await runCommand(s, 'accept'); // the newest open one: the v
  await runCommand(s, 'accept'); // then the variant that stayed open
  const widths = (/** @type {any} */ x) => ['o', 'v'].map((g) => x.font.glyphs[g].layers[x.state.master].width);
  assert.deepEqual(widths(s), [720, 800]);
  const { text, committed } = await s.scriptFile();
  assert.equal(text.split(ANSWER_MARK).length, 2, 'the refused answer alone has the line');
  assert.ok(!committed.includes(ANSWER_MARK) && committed.includes('\n# failed (person) answer\n'), 'the copy git keeps says that one failed, which no replay runs');
  assert.equal(readScriptHeader(committed)?.format, 3);
  assert.equal(readScriptHeader(text)?.format, ANSWER_FORMAT);
  assert.ok(text.includes(`\n${ANSWER_MARK}\n# failed (person): answer $q1 1\n`), text);
  const replay = async (/** @type {string} */ t) => { const to = fresh(); const { failures } = await replayScript(t, { registry, run: (line, o) => runCommand(to, line, o) }); return { to, failures }; };
  const again = await replay(text);
  assert.deepEqual([again.failures, widths(again.to)], [[], [720, 800]]);
  assert.equal((await again.to.scriptFile()).text.split(ANSWER_MARK).length, 2, 'the replay writes the line too');
  // Without the line the answer rejects $p2, so the second accept takes $p1: what 0.3.0 wrote gives the font it gave.
  const unnamed = text.replace(/^accept \$p\d+$/gm, 'accept'); // as an accept with no number was written then
  const old = await replay(unnamed.replace(`${ANSWER_MARK}\n`, '').replace(`# stemma-script ${ANSWER_FORMAT}`, '# stemma-script 3'));
  assert.deepEqual([old.failures, widths(old.to)], [[], [700, 800]]);
  // A click on the card writes the same, and nothing of it stays for the next act.
  const card = fresh();
  for (const width of [700, 720]) await runCommand(card, `propose setWidth width=${width} --glyph o -- ${width} wide`);
  card.tools.ask({ question: 'How wide?', variants: ['$p1', '$p2'] });
  await runCommand(card, 'edit setWidth width=655 --glyph o -- Mine');
  assert.throws(() => card.recorded('answer $q1 1', () => card.tools.answer('$q1', { choice: 1 })), /is stale/);
  card.recorded('undo', () => card.tools.history('undo'));
  assert.deepEqual((await card.scriptFile()).text.split('\n').filter((/** @type {string} */ l) => /answer/.test(l)), [ANSWER_MARK, '# failed (person): answer $q1 1']);
  // A question with one proposal given twice, which was taken then, goes on as it did.
  const twice = await replay(['# stemma-script 3', 'propose setWidth width=700 --glyph o -- a', 'ask {"question":"Which?","variants":["$p1","$p1"]}', 'answer $q1 1'].join('\n'));
  assert.deepEqual([twice.failures, twice.to.state.proposals.size], [[], 0]);
  // The line is the next act's alone, an answer that lands writes none, and typed it is a comment.
  assert.deepEqual(widths((await replay(unnamed.replace(ANSWER_MARK, `${ANSWER_MARK}\n# a note`))).to), [700, 800]);
  // An act between the line and an answer spends it, so that answer rejects the others as it did.
  assert.deepEqual(widths((await replay(unnamed.replace(`${ANSWER_MARK}\n`, `${ANSWER_MARK}\nedit setWidth width=656 --glyph v -- Between\nundo\n`))).to), [700, 800]);
  const plain = fresh();
  for (const width of [700, 720]) await runCommand(plain, `propose setWidth width=${width} --glyph o -- ${width} wide`);
  await runCommand(plain, 'ask {"question":"How wide?","variants":["$p1","$p2"]}');
  await runCommand(plain, ANSWER_MARK);
  await runCommand(plain, 'answer $q1 1');
  assert.equal(readScriptHeader((await plain.scriptFile()).text)?.format, 3);
});

test('a variant lands from an answer beside another that gives the same ids, and one that only the designer may accept', async () => {
  const s = fresh();
  const vs = [300, 320].map((x) => s.tools.edit([{ op: 'addAnchor', glyph: 'n', args: { name: 'top', x, y: 700 } }], { why: `At ${x}`, propose: true }).proposal);
  s.tools.ask({ question: 'Where?', variants: vs });
  assert.equal(s.tools.answer('$q1', { choice: 2 }).accepted, vs[1]);
  assert.deepEqual(s.font.glyphs.n.layers[s.state.master].anchors.map((a) => a.x).includes(320), true);
  const systems = [];
  for (const stem of [60, 70]) systems.push((await runToolLine(s, `system set stem=${stem} --case upper`, { by: 'mcp' })).proposal);
  s.tools.ask({ question: 'How heavy?', variants: systems });
  const before = s.font;
  assert.equal(s.tools.answer('$q2', { choice: 2 }).accepted, systems[1]);
  assert.ok(s.font !== before && JSON.stringify(s.font.settings).includes('70'), 'the system is the one picked');
  assert.equal(s.state.proposals.size, 0);
});

test('the canvas marks: one per point of an open question, in the shown glyph and master only', () => {
  const s = fresh();
  s.tools.ask({ question: 'Which corner?', choices: ['This one', 'That one'], at: ['n/Light/n19', 'n/Light/n2'] });
  const marks = s.questionMarks();
  assert.deepEqual(marks.map((m) => m.n), [1, 2]);
  assert.ok(marks.every((m) => typeof m.x === 'number' && typeof m.y === 'number'));
  s.canvas.setMaster(s.font.masters[1].id);
  assert.deepEqual(s.questionMarks(), []);
  s.canvas.setMaster(s.font.masters[0].id);
  s.tools.answer('$q1', { choice: 1 });
  assert.deepEqual(s.questionMarks(), []);
});

test('a message tagged /$q1 carries the question as context', () => {
  const s = fresh();
  s.tools.ask({ question: 'Which serif?', choices: ['Bracketed', 'Slab'] });
  const c = s.questionContext('$q1');
  assert.equal(c.label, '$q1 · Which serif?');
  assert.match(c.note, /about \$q1, "Which serif\?" \(open\)\. Choices: 1\. Bracketed; 2\. Slab/);
  assert.equal(s.questionContext('$q9'), null);
});

test('only the person answers: the model has ask but no answer, and exports and skills are never variants', async () => {
  const { createModelTools } = await import('../src/tools/modelTools.js');
  const s = fresh();
  const names = createModelTools(s.registry).names();
  assert.ok(names.includes('ask'));
  assert.ok(!names.includes('answer'));
  await runCommand(s, trap('0.4stem'));
  s.state.exports.set('$p9', { id: '$p9', kind: 'skill', why: 'A skill' });
  assert.throws(() => s.tools.ask({ question: 'Which?', variants: ['$p1', '$p9'] }), /\$p9 is not an open proposal/);
});

test('words alone answer a question: no choice, the comment is the answer, and variants stay open', async () => {
  const s = fresh();
  s.tools.ask({ question: 'Which part of the n is the junk?', choices: ['The stem', 'The shoulder'] });
  const r = s.tools.answer('$q1', { comment: 'the two small boxes that were already removed' });
  assert.equal(r.choice, null);
  assert.equal(r.text, 'Answer to $q1 (Which part of the n is the junk?): none of the choices; in my own words: the two small boxes that were already removed');
  assert.equal(s.state.questions.get('$q1').status, 'answered');
  // Neither a choice nor words is no answer.
  s.tools.ask({ question: 'Which?', choices: ['a', 'b'] });
  assert.throws(() => s.tools.answer('$q2', {}), /own words/);
  assert.throws(() => s.tools.answer('$q2', { comment: '  ' }), /own words/);
  // The CLI spells it with the words after --.
  // With no id too, and a later " -- " stays in the words.
  const c = await runCommand(s, 'answer -- neither -- the bowl');
  assert.match(c.text, /none of the choices; in my own words: neither -- the bowl$/);
  await runCommand(s, trap('0.4stem'));
  await runCommand(s, trap('0.8stem'));
  await runCommand(s, 'ask {"question":"Which depth?","variants":["$p1","$p2"]}');
  const v = await runCommand(s, 'answer $q3 -- shallower than both');
  assert.match(v.text, /variants are still open/);
  assert.equal(s.state.proposals.size, 2);
});

test('ask reads an address back part by part when it names no point', () => {
  const s = fresh();
  // A full address with its path, of the glyph in view, is a point.
  assert.equal(s.tools.ask({ question: 'x', choices: ['a', 'b'], at: ['n/Light/p1/n19'] }).question, '$q1');
  // Kim's screenshot: the model wrote the glyph in view's point under another glyph's name.
  assert.throws(() => s.tools.ask({ question: 'x', choices: ['a', 'b'], at: ['o/Light/p1/n19'] }), (err) =>
    /o in Light has no point n19\. The glyph in view is n; the first part of an address is the glyph name\. An address is glyph\/master\/point \(the path is optional\), such as n\/Light\/n2, or the point id alone \(n2\)/.test(err.message));
  assert.throws(() => s.tools.ask({ question: 'x', choices: ['a', 'b'], at: ['Q/Light/n19'] }), /names glyph "Q", which the font does not have/);
  assert.throws(() => s.tools.ask({ question: 'x', choices: ['a', 'b'], at: ['n/Heavy/n19'] }), /names master "Heavy", which the font does not have/);
});
