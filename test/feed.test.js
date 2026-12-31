import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFeed, createSpoken, heard } from '../src/agent/feed.js';
import { RELOAD } from '../src/agent/publicChat.js';

/** A feed 100 high over 1000 of lines, as a page has it: the browser caps scrollTop and tells of a scroll later. */
function stand() {
  class Log extends EventTarget {
    scrollHeight = 1000; clientHeight = 100; at = 900;
    get scrollTop() { return this.at; }
    set scrollTop(y) { this.at = Math.max(0, Math.min(y, this.scrollHeight - this.clientHeight)); }
  }
  const log = new Log();
  const button = Object.assign(new EventTarget(), { hidden: true }), ac = new AbortController();
  let pressed = 0;
  const feed = createFeed({ log: /** @type {any} */ (log), button: /** @type {any} */ (button), onPress: () => { pressed++; }, signal: ac.signal });
  return { log, button, feed, ac, pressed: () => pressed, scroll(/** @type {number} */ y, told = true) { log.scrollTop = y; if (told) log.dispatchEvent(new Event('scroll')); }, more(/** @type {number} */ n) { log.scrollHeight += n; feed.grew(); } };
}

test('a feed read at its end stays there, and one scrolled up stays where it is until the button is pressed', () => {
  const f = stand();
  f.more(200);
  assert.deepEqual([f.log.scrollTop, f.button.hidden], [1100, true]);
  f.scroll(400);
  assert.equal(f.button.hidden, false);
  f.more(200);
  assert.deepEqual([f.log.scrollTop, f.button.hidden], [400, false]);
  f.button.dispatchEvent(new Event('click'));
  assert.deepEqual([f.log.scrollTop, f.button.hidden, f.pressed()], [1300, true, 1]);
  f.more(50);
  assert.equal(f.log.scrollTop, 1350, 'it follows again');
  f.scroll(600);
  f.scroll(1350);
  f.more(50);
  assert.equal(f.log.scrollTop, 1400, 'scrolled back to the end by hand, it follows too');
});

test('a feed scrolled up is left alone also before the browser has told of it, and one in a closed tab keeps what it was', () => {
  const f = stand();
  f.scroll(700, false);
  f.more(100);
  assert.deepEqual([f.log.scrollTop, f.button.hidden], [700, false]);
  for (const [from, to] of [[900, 1000], [300, 300]]) {
    const c = stand();
    c.scroll(from);
    Object.assign(c.log, { clientHeight: 0, scrollHeight: 0, at: 0 }); // what a page gives of a feed that is not shown
    c.log.dispatchEvent(new Event('scroll'));
    c.feed.grew();
    Object.assign(c.log, { clientHeight: 100, scrollHeight: 1100, at: from });
    c.feed.grew();
    assert.deepEqual([c.log.scrollTop, c.button.hidden], [to, from === 900]);
  }
});

test('after dispose the button and a scroll do nothing', () => {
  const f = stand();
  f.ac.abort();
  f.scroll(300);
  f.button.dispatchEvent(new Event('click'));
  assert.deepEqual([f.log.scrollTop, f.button.hidden, f.pressed()], [300, true, 0]);
});

/** What a screen reader is told: each change of the region. */
function hearing() {
  /** @type {string[]} */
  const told = [], runs = /** @type {(() => void)[]} */ ([]);
  let text = '';
  const region = { get textContent() { return text; }, set textContent(t) { if (t !== text) told.push(t); text = t; } };
  return { told, spoken: createSpoken({ region: /** @type {any} */ (region), later: (run) => runs.push(run) }), pass: () => { for (const r of runs.splice(0)) r(); } };
}

test('what a turn has to say is said once, when it ends', () => {
  const h = hearing();
  h.spoken.hold();
  h.spoken.say('A proposal waits for your answer.');
  h.spoken.say('A proposal waits for your answer.');
  h.pass();
  h.spoken.say('');
  h.spoken.say('Done.');
  assert.deepEqual(h.told, []);
  h.spoken.release();
  assert.deepEqual(h.told, ['A proposal waits for your answer. Done.']);
  h.spoken.say('');
  h.pass();
  assert.equal(h.told.length, 1, 'nothing to say');
  h.spoken.hold();
  h.spoken.release();
  assert.equal(h.told.length, 1, 'a turn with nothing to say says nothing');
});

test('outside a turn, what is said at one moment is one announcement, and the same words twice are two', () => {
  const h = hearing();
  h.spoken.say('n · Light');
  h.spoken.say('A proposal waits for your answer.');
  h.pass();
  assert.deepEqual(h.told, ['n · Light A proposal waits for your answer.']);
  for (let i = 0; i < 3; i++) { h.spoken.say('Done.'); h.pass(); }
  assert.deepEqual(h.told.slice(1).map((t) => t.trim()), ['Done.', 'Done.', 'Done.']);
  h.spoken.say('Too late');
  h.spoken.hold();
  h.pass();
  assert.equal(h.told.length, 4, 'a turn that begins at once holds it');
  h.spoken.now('Sends when the agent finishes: yes');
  assert.equal(h.told.at(-1), 'Sends when the agent finishes: yes');
  h.spoken.release();
  assert.equal(h.told.at(-1), 'Too late');
});

test('words are said on one line, and long ones are left to the feed', () => {
  assert.equal(heard(' Two\n\n lines ', 'x'), 'Two lines');
  assert.equal(heard('a'.repeat(400), 'x').length, 400);
  assert.equal(heard('a'.repeat(401), 'It is in the chat.'), 'It is in the chat.');
});

test('the feed is no live region, one hidden line is, and the start of the chat says what a reload does', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<div class="chat-log" data-chat-log><\/div>/);
  assert.match(html, /<div class="visually-hidden" role="status" data-chat-said><\/div>/);
  assert.ok(html.slice(html.indexOf('class="chat-start"'), html.indexOf('data-chat-log')).includes(RELOAD));
});
