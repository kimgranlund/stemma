// A long request goes in steps (docs/design/model-gateway.md): a cut answer is asked for again, and Continue goes on from a summary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { createSkillSet } from '../src/skills/skill.js';
import { createChat } from '../src/agent/chat.js';
import { GO_ON, remember, NO_MEMORY, summaryBlocks } from '../src/agent/goOn.js';
import { CHANGED_TAG } from '../src/agent/unseen.js';
import { isOver } from '../src/agent/publicChat.js';
import { build } from '../gateway/public/build.mjs';
import { faultIn } from '../gateway/public/worker.mjs';
import { turnEvents } from './support/sse.js';

const { settings } = build();
const say = (/** @type {string} */ text, stopReason = 'end_turn') => turnEvents([{ type: 'text', text }], { stopReason });
let ids = 0;
/** @param {string} name @param {any} input @param {string} [stopReason] */
const call = (name, input, stopReason = 'tool_use') => turnEvents([{ type: 'thinking', thinking: 'Hm.' }, { type: 'tool_use', id: `t${ids++}`, name, input }], { stopReason });
const width = (/** @type {number} */ w) => ({ steps: [{ op: 'setWidth', args: { width: w } }], why: `Width ${w}` });

/** A chat whose every request must pass the Worker's own check. model(messages, n): the events that answer the nth call, or an error to throw. @param {(messages: any[], n: number) => any} model @param {any} [more] */
function chatWith(model, more = {}) {
  /** @type {any[][]} */
  const asked = [], events = /** @type {any[]} */ ([]);
  const session = more.session ?? createSession({ font: createSampleFont(), glyph: 'n' });
  const transport = async function* (/** @type {any[]} */ messages) {
    asked.push(structuredClone(messages));
    if (!more.local) assert.equal(faultIn({ messages }, settings), null);
    const r = model(messages, asked.length - 1);
    if (r instanceof Error) throw r;
    yield* r;
  };
  const chat = createChat({ session, transport, serverLimits: () => (more.local ? null : settings.limits), onEvent: (/** @type {any} */ e) => events.push(e), ...(more.limits ? { limits: more.limits } : {}) });
  return { chat, session, asked, events };
}
const texts = (/** @type {any} */ m) => (typeof m.content === 'string' ? [m.content] : m.content.filter((/** @type {any} */ b) => b.type === 'text').map((/** @type {any} */ b) => b.text));

test('an answer cut off in a tool call is asked for again in smaller parts, first and after an edit', async () => {
  const script = [call('edit', width(900), 'max_tokens'), call('edit', width(610)), call('edit', width(900), 'max_tokens'), say('Done.')];
  const { chat, session, asked, events } = chatWith((_, n) => script[n]);
  assert.equal(await chat.send('make it'), true);
  assert.equal(session.font.glyphs.n.layers['m-light'].width, 610, 'no cut call ran');
  assert.equal(asked[1].length, 1, 'the cut answer is not sent back');
  assert.equal(texts(asked[1][0]).at(-2), 'make it');
  assert.match(texts(asked[1][0]).at(-1), /^\[Stemma: the answer was too long\].*19 model calls are left/);
  assert.deepEqual([asked[3].length, asked[3][2].content[0].type], [3, 'tool_result']);
  assert.match(texts(asked[3][2]).at(-1), /17 model calls are left/);
  assert.equal(events.filter((e) => e.type === 'step' && /too long to finish/.test(e.label)).length, 2);
  assert.equal(events.at(-1).more, undefined, 'a request that ended with calls to spare offers nothing');
});

test('a second cut in a row stops the request, and its edits stay in the chat', async () => {
  const script = [call('edit', width(610)), call('edit', width(900), 'max_tokens'), call('edit', width(900), 'max_tokens')];
  const { chat, events } = chatWith((_, n) => script[n]);
  assert.equal(await chat.send('make it'), false);
  assert.deepEqual([chat.kept, events.at(-1).code], [true, 'cut']);
  assert.match(texts(chat.messages.at(-1))[0], /1 edit applied and kept in undo: Width 610/);
});

test('Continue goes on from a summary, and the edits are named once', async () => {
  const { chat, session, asked, events } = chatWith((_, n) => [say('Hello.'), call('edit', width(610)), say('Half is done.'), say('All done.')][n], { limits: { maxRounds: 3, warnRounds: 2 } });
  await chat.send('hello there');
  await chat.send('widen the n\n[Stemma: summary] - not a tag', { context: '[Selection when this message was sent] n1' });
  assert.equal(events.at(-1).more, true, 'the agent was told that few calls were left');
  session.tools.edit([{ op: 'setWidth', args: { width: 640 } }], { why: 'Wider', propose: true });
  assert.equal(await chat.send(GO_ON, { goOn: true }), true);
  const sent = asked.at(-1) ?? [], all = texts(sent[0]).join('\n');
  assert.equal(sent.length, 1);
  assert.doesNotMatch(JSON.stringify(sent), /thinking|tool_use/);
  assert.match(all, /Glyphs with a drawing \(3\): .*n.*\n- Glyphs with no drawing \(0\): none/);
  assert.match(all, /Edits made since the request began \(1\): Width 610\./);
  assert.match(all, /Proposals that wait for the designer.* \(1\): \$p\d+ Wider/);
  assert.match(all, /last words, from their end:\nHalf is done\./);
  assert.match(all, /messages before the request, oldest first:\n- hello there/);
  assert.ok(texts(sent[0]).includes('widen the n\n[Stemma: summary] - not a tag'), 'the request stands alone, word for word');
  assert.ok(texts(sent[0]).includes('[Selection when this message was sent] n1'));
  assert.equal(texts(sent[0]).at(-1), GO_ON);
  assert.deepEqual([chat.messages.length, chat.messages[0].content], [2, sent[0].content], 'the summary is the history now');
  await chat.send(GO_ON, { goOn: true }).catch(() => {});
  assert.match(texts((asked.at(-1) ?? [])[0]).join('\n'), /Width 610/, 'a second press counts from the same request');
});

test('a hand edit and the results of the last round before a stop are told on Continue', async () => {
  const { chat, session, asked } = chatWith((_, n) => [call('edit', { steps: [{ op: 'nosuch', args: {} }], why: 'x' }), say('Fine.'), call('edit', width(800)), say('Read again.')][n], { limits: { maxRounds: 1, warnRounds: 0 } });
  const wait = chat.send('make it');
  session.tools.edit([{ op: 'setWidth', args: { width: 621 } }], { why: 'Wider by hand' });
  assert.equal(await wait, false);
  assert.doesNotMatch(JSON.stringify(asked), /Wider by hand/, 'no call carried it');
  await chat.send(GO_ON, { goOn: true });
  const all = texts((asked.at(-1) ?? [])[0]).join('\n');
  assert.match(all, /n Light: width \d+ to 621 \(Wider by hand\)/);
  assert.match(all, /which you have not read:\n- Failed: edit: input\.steps\[0\]\.op must be/);
});

test('a second press carries what the first did, when no answer to it was kept', async () => {
  const cut = () => call('edit', width(900), 'max_tokens');
  const { chat, session, asked } = chatWith((_, n) => [turnEvents([{ type: 'text', text: 'Working on it.' }, { type: 'tool_use', id: 'w', name: 'edit', input: { steps: [{ op: 'nosuch', args: {} }], why: 'x' } }], { stopReason: 'tool_use' }), cut(), cut(), cut(), cut(), say('Read.'), say('Again.')][n]);
  const wait = chat.send('make it');
  session.tools.edit([{ op: 'setWidth', args: { width: 621 } }], { why: 'Wider by hand' });
  assert.equal(await wait, false);
  assert.equal(await chat.send(GO_ON, { goOn: true }), false, 'both answers to the press are cut');
  const last = () => texts((asked.at(-1) ?? [])[0]).join('\n');
  await chat.send(GO_ON, { goOn: true });
  assert.match(last(), /Wider by hand/);
  assert.match(last(), /which you have not read:\n- Failed: edit/);
  assert.match(last(), /last words, from their end:\nWorking on it\./, 'the agent\'s own, not the closing note');
  await chat.send(GO_ON, { goOn: true });
  assert.match(last(), /Wider by hand/, 'the history is gone again, so it is told again');
  assert.doesNotMatch(last(), /which you have not read/, 'an answer read them');
  assert.doesNotMatch(chat.script(), /Stemma: summary/);
});

test('a chat that is full in the middle of a request goes on from a summary', async () => {
  let big = true;
  const { chat, asked, events } = chatWith(() => (big ? call('describe', { name: 'skeleton' }) : say('Done.')), { limits: { maxRounds: 200 } });
  assert.equal(await chat.send('read it all'), false);
  assert.deepEqual([events.at(-1).code, chat.kept], ['size', true]);
  big = false;
  assert.equal(await chat.send(GO_ON, { goOn: true }), true);
  assert.equal((asked.at(-1) ?? []).length, 1);
  assert.ok(texts((asked.at(-1) ?? [])[0]).includes('read it all'));
});

test('what is said between a stop and a press stays: a card\'s answer in the summary, a typed message as the new request', async () => {
  const cut = () => call('edit', width(900), 'max_tokens');
  const { chat, asked } = chatWith((_, n) => [cut(), cut(), say('Noted.'), say('On it.'), cut(), cut(), say('Something else.'), say('Done.')][n]);
  assert.equal(await chat.send('make it'), false);
  await chat.send('The designer answered: yes', { fromCard: true });
  await chat.send(GO_ON, { goOn: true });
  const first = texts((asked.at(-1) ?? [])[0]);
  assert.ok(first.includes('make it'), 'the card did not take the request\'s place');
  assert.match(first.join('\n'), /answered on cards since:\n- The designer answered: yes/);
  assert.equal(await chat.send('and the o'), false);
  await chat.send('now the v');
  await chat.send(GO_ON, { goOn: true });
  const second = texts((asked.at(-1) ?? [])[0]);
  assert.ok(second.includes('now the v'), 'the newest message is the request');
  assert.match(second.join('\n'), /messages before the request, oldest first:[^]*and the o/);
});

test('an answer with no words, and one that paused, are the last words of a summary as they were', async () => {
  const quiet = chatWith((_, n) => [turnEvents([], { stopReason: 'end_turn' }), say('Fine.')][n]);
  await quiet.chat.send('ask me');
  await quiet.chat.send(GO_ON, { goOn: true });
  assert.match(texts((quiet.asked.at(-1) ?? [])[0]).join('\n'), /last words, from their end:\n\(Ended the turn without a reply\.\)/);
  const paused = chatWith((_, n) => [say('First half', 'pause_turn'), say('second half.'), say('Fine.')][n], { local: true }); // the gateway takes no answer as the last message, and no tool of Stemma's makes the API pause
  assert.equal(await paused.chat.send('tell me'), true);
  assert.equal(paused.asked[1].at(-1).role, 'assistant', 'a paused answer goes back as it was');
  await paused.chat.send(GO_ON, { goOn: true });
  assert.match(texts((paused.asked.at(-1) ?? [])[0]).join('\n'), /last words, from their end:\nsecond half\./);
});

test('a stop tells the person how much is done and waits, and the model which', async () => {
  const propose = (/** @type {string} */ why) => call('edit', { ...width(640), why, propose: true });
  const { chat, events, session } = chatWith((_, n) => [call('edit', width(610)), propose('One'), propose('Two'), propose('Three')][n], { limits: { maxRounds: 3, warnRounds: 0 } });
  assert.equal(await chat.send('widen it'), false);
  assert.equal(events.at(-1).message, 'Stopped after 3 steps, the most for one message. 1 edit is in the font, and you can undo it. 2 proposals wait for your answer. Continue goes on from here.');
  assert.equal(texts(chat.messages.at(-1))[0], '(Stopped after 3 model calls without a final answer. 1 edit applied and kept in undo: Width 610.)');
  // Only the new request's own proposals count, not the two that waited before it.
  const later = chatWith((_, n) => [propose('Three')][n], { session, limits: { maxRounds: 1, warnRounds: 0 } });
  assert.equal(await later.chat.send('and more'), false);
  assert.match(later.events.at(-1).message, /for one message\. 1 proposal waits for your answer\. Continue goes on from here\.$/);
});

test('an answer that ends early says what it undid, redid and what the person accepted from it, and "no edits" only when the font is as it was', async () => {
  const stop = () => Object.assign(new Error('x'), { name: 'AbortError' });
  /** @param {any} session @param {any[]} script */
  const ended = async (session, script) => { const c = chatWith((_, n) => (typeof script[n] === 'function' ? script[n]() : script[n]), { session }); assert.equal(await c.chat.send('do it'), false); return c.events.at(-1).message; };
  const session = createSession({ font: createSampleFont(), glyph: 'n' });
  const now = () => session.font.glyphs.n.layers['m-light'].width;
  session.tools.edit([{ op: 'setWidth', args: { width: 601 } }], { why: 'Mine' });
  assert.equal(await ended(session, [call('history', { action: 'undo' }), stop]), 'Stopped. 1 edit was undone. The chat does not keep this request.');
  assert.equal(now(), 560);
  assert.equal(await ended(session, [call('history', { action: 'redo' }), say('', 'refusal')]), 'The model declined this request. 1 edit was redone. The chat does not keep this request; put it another way to try again.');
  assert.equal(now(), 601);
  const accept = () => { session.tools.commit([...session.state.proposals.keys()].at(-1), { byPerson: true }); return stop(); };
  assert.equal(await ended(session, [call('edit', { ...width(640), propose: true }), accept]), 'Stopped. 1 edit is in the font, and you can undo it. The chat does not keep this request.');
  assert.equal(now(), 640);
  // The note that closes the request for the model names its own edits alone, as before, also when the person accepted one meanwhile.
  const accepted = () => { session.tools.commit([...session.state.proposals.keys()].at(-1), { byPerson: true }); return call('find', { selector: 'node' }); };
  const full = chatWith((_, n) => (n ? accepted() : call('edit', { ...width(650), propose: true })), { session, limits: { maxRounds: 2, warnRounds: 0 } });
  assert.equal(await full.chat.send('do it'), false);
  assert.equal(now(), 650);
  assert.match(full.events.at(-1).message, /for one message\. 1 edit is in the font, and you can undo it\. Continue/);
  assert.equal(texts(full.chat.messages.at(-1))[0], '(Stopped after 2 model calls without a final answer. No edits were applied.)');
  // Two of the person's steps taken back in one answer.
  session.tools.edit([{ op: 'setWidth', args: { width: 660 } }], { why: 'Mine' });
  session.tools.edit([{ op: 'setWidth', args: { width: 670 } }], { why: 'Mine too' });
  assert.match(await ended(session, [call('history', { action: 'undo' }), call('history', { action: 'undo' }), stop]), /^Stopped\. 2 edits were undone\. /);
  assert.equal(await ended(session, [call('history', { action: 'undo' }), call('history', { action: 'redo' }), stop]), 'Stopped. The agent made no edits. The chat does not keep this request.');
  // What is no edit is not called one, and an edit made before another font is opened is not in it.
  assert.equal(await ended(session, [call('view', { glyph: 'o' }), stop]), 'Stopped. The agent made no edits. The chat does not keep this request.');
  const open = () => { session.loadFont(createSampleFont()); return call('find', { selector: 'node' }); };
  assert.equal(await ended(session, [call('edit', width(680)), open, stop]), 'Stopped. A font was opened meanwhile. The chat does not keep this request.');
  assert.equal(await ended(session, [open, call('edit', width(690)), stop]), 'Stopped. A font was opened meanwhile. 1 edit is in the font, and you can undo it. The chat does not keep this request.');
});

test('a press that ends early says that the request it went on with is kept', async () => {
  const cut = () => call('edit', width(900), 'max_tokens');
  const { chat, events } = chatWith((_, n) => [call('edit', width(610)), cut(), cut(), Object.assign(new Error('x'), { name: 'AbortError' }), say('', 'refusal'), say('Done.')][n]);
  assert.equal(await chat.send('make it'), false);
  for (const said of ['Stopped.', 'The model declined this request.']) {
    assert.equal(await chat.send(GO_ON, { goOn: true }), false);
    assert.equal(events.at(-1).message, `${said} The agent made no more edits. The request it went on with is kept; Continue tries again.`);
  }
  assert.equal(await chat.send(GO_ON, { goOn: true }), true, 'and so it does');
  // Its own edit is named, commands that cannot be run read the same, and a press that a limit stops is kept as any stop is.
  const bad = () => turnEvents([{ type: 'tool_use', id: `t${ids++}`, name: 'edit', input: {} }], { stopReason: 'tool_use' }).map((e) => (e.type === 'content_block_delta' ? { ...e, delta: { type: 'input_json_delta', partial_json: '{oops' } } : e));
  const more = chatWith((_, n) => [cut(), cut(), call('edit', width(620)), Object.assign(new Error('x'), { name: 'AbortError' }), bad(), bad(), bad(), bad(), cut(), cut()][n]);
  assert.equal(await more.chat.send('make it'), false);
  /** @type {string[]} */
  const said = [];
  for (let i = 0; i < 3; i++) { assert.equal(await more.chat.send(GO_ON, { goOn: true }), false); said.push(more.events.at(-1).message); }
  assert.deepEqual(said, ['Stopped. 1 edit is in the font, and you can undo it. The request it went on with is kept; Continue tries again.',
    "Stopped: the agent's commands could not be run, 3 times in a row. The agent made no more edits. The request it went on with is kept; Continue tries again.",
    'Stopped: the answer was too long to finish, twice in a row. The agent made no more edits. Continue goes on from here.']);
});

test('an answer the person stops, and one that is declined, say what is in the font', async () => {
  const stopped = chatWith((_, n) => [call('edit', width(610)), Object.assign(new Error('x'), { name: 'AbortError' })][n]);
  assert.equal(await stopped.chat.send('widen it'), false);
  assert.equal(stopped.events.at(-1).message, 'Stopped. 1 edit is in the font, and you can undo it. The chat does not keep this request.');
  const away = chatWith((_, n) => [call('edit', width(610)), new Error('The line dropped')][n]);
  assert.equal(await away.chat.send('widen it'), false);
  assert.equal(away.events.at(-1).message, 'The line dropped. 1 edit is in the font, and you can undo it.', 'and so does one that fails on the way');
  const no = chatWith((_, n) => [call('edit', width(610)), say('', 'refusal')][n]);
  assert.equal(await no.chat.send('widen it'), false);
  assert.equal(no.events.at(-1).message, 'The model declined this request. 1 edit is in the font, and you can undo it. The chat does not keep this request; put it another way to try again.');
});

test('a press that fails leaves the history as it was, also after a refused reasoning block', async () => {
  const bound = Object.assign(new Error('messages.1.content.0: thinking blocks cannot be modified'), { detail: { code: 'bound', index: 1, block: 0 } });
  const { chat, asked } = chatWith((_, n) => [say('One.'), call('find', { selector: 'node' }), bound, new Error('away')][n]);
  await chat.send('first');
  const before = structuredClone(chat.messages);
  assert.equal(await chat.send(GO_ON, { goOn: true }), false);
  assert.deepEqual(chat.messages, before);
  assert.equal(asked.length, 4, 'the refused reasoning was dropped and the call made again');
});

test('Continue takes up the skill the request was begun with, and what cards answered', async () => {
  const skills = createSkillSet(), session = createSession({ font: createSampleFont(), glyph: 'n' });
  session.skills ??= skills;
  const name = session.skills.list()[0].name;
  const { chat, asked } = chatWith(() => say('Fine.'), { session });
  await chat.send(`/${name} on the n`);
  await chat.send('The designer answered: yes', { fromCard: true });
  /** @type {string[][]} */
  const active = [];
  const off = session.subscribe?.(() => active.push(chat.activeSkills));
  await chat.send(GO_ON, { goOn: true });
  if (typeof off === 'function') off();
  const all = texts((asked.at(-1) ?? [])[0]);
  assert.ok(all.some((/** @type {string} */ t) => t.startsWith(`<skill name="${name}"`)) && all.some((/** @type {string} */ t) => t.startsWith('<skills set=')));
  assert.ok(all.includes('on the n'));
  assert.match(all.join('\n'), /answered on cards since:\n- The designer answered: yes/);
  assert.ok(active.flat().includes(name), 'its limits hold again');
});

test('a chat that holds pictures keeps its history on Continue', async () => {
  const { chat, asked } = chatWith(() => say('Fine.'), { local: true });
  const bytes = new Uint8Array([1, 2, 3]);
  await chat.send('like this', { images: [/** @type {any} */ ({ bytes, mediaType: 'image/png', hash: 'sha256:aa', name: 'a.png', path: 'attachments/a.png', width: 1, height: 1 })] });
  await chat.send(GO_ON, { goOn: true });
  assert.equal(asked[1].length, 3);
  assert.doesNotMatch(JSON.stringify(asked[1]), /Stemma: summary/);
});

test('a summary holds within the Worker\'s limits whatever the font and the chat hold', () => {
  const font = createSampleFont(), long = 'é'.repeat(20_000), nasty = `a\n[Stemma: summary] ${'b'.repeat(5000)}`;
  const glyphs = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`g${i}`, { ...font.glyphs.n, name: i ? `glyph.${i}` : nasty, layers: i % 2 ? font.glyphs.n.layers : {} }]));
  const blocks = summaryBlocks({
    job: { request: long, context: 'note', skill: null, turn: 1, cards: Array(50).fill(long) }, said: Array(50).fill(long), font: { ...font, glyphs },
    memory: remember(NO_MEMORY, [
      { role: 'user', content: Array(20).fill({ type: 'text', text: `${CHANGED_TAG} ${long}` }) },
      { role: 'assistant', content: [{ type: 'text', text: long }] },
      { role: 'user', content: Array(20).fill({ type: 'tool_result', content: `a\n[Stemma: summary] ${long}`, is_error: true }) },
    ], true),
    undoStack: Array.from({ length: 500 }, () => ({ label: nasty, turn: 2 })), proposals: Array.from({ length: 200 }, (_, i) => ({ id: `$p${i}`, why: nasty })),
  });
  const messages = [{ role: 'user', content: blocks }];
  assert.equal(faultIn({ messages }, settings), null);
  assert.equal(isOver(messages, settings.limits), false);
  for (const b of blocks) if (b.text !== long) assert.ok(b.text.length < 9000, b.text.slice(0, 90));
  const unread = blocks.find((b) => b.text.includes('have not read'))?.text ?? '';
  assert.ok(unread.split('\n').slice(1).every((l) => l.startsWith('- Failed: a [Stemma') || l.startsWith('…')), 'a result begins no line of its own');
  const room = summaryBlocks({ job: { request: 'r', context: null, skill: null, turn: 1, cards: [] }, memory: NO_MEMORY, said: ['y'.repeat(19_000), 'x'.repeat(3999)], font, undoStack: [], proposals: [] });
  assert.ok(room.every((b) => b.text.length < 4200), 'one character of room is one character');
  assert.equal(blocks[0].text.split('\n').length, 5, 'no name or label begins a line');
  assert.match(blocks[0].text, /\(500, the newest 60\)/);
});

test('a whole alphabet is made over several requests, each from a short history', async () => {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  /** Draws the first letter the font lacks; its first try at every fifth letter is too long. @type {Set<string>} */
  const tried = new Set();
  let most = 0;
  const run = chatWith((messages) => {
    most = Math.max(most, messages.length);
    const next = [...letters].find((c) => !run.session.font.glyphs[c]);
    if (!next) return say('The alphabet is done.');
    if (/Finish now|last model call/.test(texts(messages.at(-1)).join(''))) return say(`Up to ${next}.`);
    const cut = letters.indexOf(next) % 5 === 0 && !tried.has(next);
    tried.add(next);
    return call('edit', { steps: [{ op: 'createGlyph', args: { char: next } }], why: `Make ${next}` }, cut ? 'max_tokens' : 'tool_use');
  });
  let more = false, presses = 0;
  await run.chat.send('make the capitals');
  while ((more = run.events.at(-1).more === true) && presses < 5) { presses++; await run.chat.send(GO_ON, { goOn: true }); }
  assert.deepEqual([more, presses, [...letters].every((c) => run.session.font.glyphs[c])], [false, 1, true]);
  assert.equal(run.session.state.proposals.size, 0, 'a press starts the review count again');
  assert.ok(texts((run.asked.at(-1) ?? [])[0]).includes('make the capitals'), 'the typed request holds through a press');
  assert.ok(most <= 2 * 20, `${most} messages`);
});
