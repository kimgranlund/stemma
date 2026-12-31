import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFeed, createSpoken, heard } from '../src/agent/feed.js';
import { RELOAD } from '../src/agent/publicChat.js';

/** A feed 100 high over 1000 of lines, as a page has it: the browser caps scrollTop, tells of a scroll later, and of sizes once in a frame. */
function stand(/** @type {{ after: (run: () => void) => void }} */ t, clientHeight = 100) {
  class Log extends EventTarget {
    scrollHeight = clientHeight && 1000; clientHeight = clientHeight; at = clientHeight && 900;
    get scrollTop() { return this.at; }
    set scrollTop(y) { this.at = Math.max(0, Math.min(y, this.scrollHeight - this.clientHeight)); }
  }
  class Element extends EventTarget { constructor(folds = false) { super(); this.folds = folds; } closest() { return this.folds ? this : null; } }
  /** @type {(() => void)[]} */
  const frames = [];
  let sized = () => {}, changed = (/** @type {any[]} */ _list) => {};
  const watched = new Set();
  const fakes = {
    Element, requestAnimationFrame: (/** @type {() => void} */ run) => frames.push(run),
    ResizeObserver: class { constructor(/** @type {() => void} */ run) { sized = () => { if (watched.size) run(); }; } observe(/** @type {any} */ el) { watched.add(el); } unobserve(/** @type {any} */ el) { watched.delete(el); } disconnect() { watched.clear(); } },
    MutationObserver: class { constructor(/** @type {(list: any[]) => void} */ run) { changed = run; } observe() {} disconnect() { changed = () => {}; } },
  };
  const g = /** @type {any} */ (globalThis), was = Object.keys(fakes).map((k) => [k, g[k]]);
  Object.assign(g, fakes);
  t.after(() => { for (const [k, v] of was) g[k] = v; });
  const log = new Log(), added = /** @type {any[]} */ ([]);
  // The button takes 26 of the feed's height, and the browser caps the place at once.
  class Button extends EventTarget {
    shown = false; takes = 0;
    get hidden() { return !this.shown; }
    set hidden(h) { this.shown = !h; log.clientHeight += h ? this.takes : -this.takes; log.scrollTop = log.scrollTop; }
  }
  const button = new Button(), ac = new AbortController();
  let pressed = 0;
  const feed = createFeed({ log: /** @type {any} */ (log), button: /** @type {any} */ (button), onPress: () => { pressed++; }, onAdded: (el) => added.push(el), signal: ac.signal });
  const frame = () => { for (const run of frames.splice(0)) run(); sized(); };
  return {
    log, button, feed, ac, added, watched, frame, line: () => new Element(),
    press(folds = true) { const e = new Event('click'); Object.defineProperty(e, 'target', { value: new Element(folds) }); log.dispatchEvent(e); }, pressed: () => pressed,
    lines: (/** @type {any[]} */ addedNodes, /** @type {any[]} */ removedNodes = []) => changed([{ addedNodes, removedNodes }]),
    scroll(/** @type {number} */ y, told = true) { log.scrollTop = y; if (told) log.dispatchEvent(new Event('scroll')); },
    more(/** @type {number} */ n) { log.scrollHeight += n; frame(); },
  };
}

test('a feed read at its end stays there, and one scrolled up stays where it is until the button is pressed', (t) => {
  const f = stand(t);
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
  f.scroll(1348);
  assert.equal(f.button.hidden, false, 'two short of the end is not the end');
  f.scroll(1349);
  f.more(50);
  assert.equal(f.log.scrollTop, 1400, 'scrolled back to the end by hand, it follows too, and a page that rounds is at its end');
});

test('a slow scroll up leaves the end, and no scroll is undone', (t) => {
  for (const step of [0.5, 1, 1.9]) {
    const f = stand(t);
    for (let i = 1; i <= 6; i++) {
      f.scroll(900 - i * step); // no size changes, so no frame tells of one
      assert.equal(f.log.scrollTop, 900 - i * step);
    }
    f.more(100);
    assert.deepEqual([f.log.scrollTop, f.button.hidden], [900 - 6 * step, false]);
  }
});

test('the place is read after each move: a reader who scrolls up a little right after a line came is left there', (t) => {
  const f = stand(t);
  f.more(200);
  f.scroll(1050, false);
  f.more(100);
  assert.equal(f.log.scrollTop, 1050);
});

test('scrolled back to the end by hand, the button goes, and the feed follows again', (t) => {
  const f = stand(t);
  f.button.takes = 26;
  f.scroll(400);
  f.frame();
  f.scroll(926);
  assert.deepEqual([f.button.hidden, f.log.scrollTop], [true, 900]);
  f.more(100);
  assert.equal(f.log.scrollTop, 1000);
  const bare = stand(t); // no frame between, and a button that takes no height
  bare.scroll(400);
  bare.scroll(900);
  bare.scroll(600, false);
  bare.more(100);
  assert.equal(bare.log.scrollTop, 600);
});

test('the button that goes gives the feed its height back, and a line that comes at that moment is followed', (t) => {
  const f = stand(t);
  f.button.takes = 26;
  f.scroll(400);
  assert.equal(f.log.clientHeight, 74);
  f.button.dispatchEvent(new Event('click'));
  f.more(200);
  assert.deepEqual([f.log.scrollTop, f.log.clientHeight, f.button.hidden], [1100, 100, true]);
});

test('a line that comes before the browser tells of the last move does not look like a reader who scrolled up', (t) => {
  const f = stand(t);
  f.feed.end();
  f.log.scrollHeight += 200;
  f.log.at = 899; // rounded by a zoomed page
  f.log.dispatchEvent(new Event('scroll'));
  f.frame();
  assert.deepEqual([f.log.scrollTop, f.button.hidden], [1100, true]);
});

test('a feed scrolled up is left alone also before the browser has told of it, and also when the pane changes at that moment', (t) => {
  for (const height of [100, 60, 140]) {
    const f = stand(t);
    f.scroll(700, false);
    f.log.clientHeight = height;
    f.more(100);
    assert.deepEqual([f.log.scrollTop, f.button.hidden], [700, false]);
  }
  for (const height of [60, 140]) {
    const f = stand(t);
    f.log.clientHeight = height;
    f.log.scrollTop = f.log.scrollTop; // the browser caps it
    f.log.dispatchEvent(new Event('scroll'));
    f.frame();
    assert.deepEqual([f.log.scrollTop, f.button.hidden], [1000 - height, true], 'a pane that changes keeps the end');
  }
});

test('a feed in a closed tab keeps what it was, and stands there again when its tab opens', (t) => {
  for (const [from, to] of [[900, 1000], [300, 300]]) {
    const f = stand(t);
    f.scroll(from);
    Object.assign(f.log, { clientHeight: 0, scrollHeight: 0, at: 0 }); // what a page gives of a feed that is not shown
    f.log.dispatchEvent(new Event('scroll'));
    f.frame();
    f.log.dispatchEvent(new Event('scroll'));
    f.press();
    f.frame();
    Object.assign(f.log, { clientHeight: 100, scrollHeight: 1100 }); // a browser that forgot the place
    f.log.dispatchEvent(new Event('scroll'));
    f.frame();
    assert.deepEqual([f.log.scrollTop, f.button.hidden], [to, from === 900]);
    f.scroll(500);
    f.more(100);
    assert.deepEqual([f.log.scrollTop, f.button.hidden], [500, false], 'and it hears the reader again');
  }
  const f = stand(t, 0);
  Object.assign(f.log, { clientHeight: 100, scrollHeight: 1000 });
  f.frame();
  assert.equal(f.log.scrollTop, 900, 'a page that opened on another tab');
});

test('what the reader unfolds in the feed does not move it, and any other press leaves it following', (t) => {
  const f = stand(t);
  f.press(false);
  f.more(100);
  assert.deepEqual([f.log.scrollTop, f.button.hidden], [1000, true]);
  f.press();
  f.more(300);
  assert.deepEqual([f.log.scrollTop, f.button.hidden], [1000, false]);
});

test('each line that comes is told and watched, one that goes is not, and after dispose nothing is', (t) => {
  const f = stand(t), a = f.line(), b = f.line();
  f.lines([a, b, {}]);
  f.lines([], [a]);
  assert.deepEqual([f.added, [...f.watched]], [[a, b], [f.log, b]]);
  f.press();
  f.ac.abort();
  f.scroll(300);
  f.more(10);
  f.lines([a]);
  f.button.dispatchEvent(new Event('click'));
  f.press();
  f.frame();
  assert.deepEqual([f.log.scrollTop, f.button.hidden, f.pressed(), f.added.length], [300, true, 0, 2]);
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

test('what a turn has to say is said as it stands at its end', () => {
  const h = hearing();
  let open = 1;
  const waits = () => (open ? `${open} waits.` : '');
  h.spoken.hold();
  h.spoken.say(waits);
  h.spoken.say(waits);
  open = 2;
  h.spoken.release();
  assert.deepEqual(h.told, ['2 waits.']);
  h.spoken.hold();
  h.spoken.say(waits);
  open = 0;
  h.spoken.release();
  assert.equal(h.told.length, 1, 'settled meanwhile');
});

test('outside a turn, what is said at one moment is one announcement, and the same words twice are two', () => {
  const h = hearing();
  h.spoken.say('n · Light');
  h.spoken.say('A proposal waits for your answer.');
  h.pass();
  assert.deepEqual(h.told, ['n · Light A proposal waits for your answer.']);
  for (let i = 0; i < 3; i++) { h.spoken.say('Done.'); h.pass(); }
  assert.deepEqual(h.told.slice(1).map((t) => t.trim()), ['Done.', 'Done.', 'Done.']);
  h.spoken.say('n · Bold');
  h.spoken.hold();
  assert.equal(h.told.at(-1), 'n · Bold', 'a turn that begins at once does not keep it');
  h.spoken.say(() => '');
  h.spoken.say('Done.');
  h.pass();
  assert.equal(h.told.at(-1), 'n · Bold', 'nor does what was to go out before it let the turn\'s own words out');
  h.spoken.now('Sends when the agent finishes: yes');
  assert.equal(h.told.at(-1), 'Sends when the agent finishes: yes', 'said within a turn');
  h.spoken.release();
  assert.deepEqual(h.told.slice(6), ['Done.']);
  h.spoken.now('Undone: Wider');
  h.spoken.say('1 edit undone');
  h.pass();
  assert.deepEqual(h.told.slice(7), ['Undone: Wider 1 edit undone'], 'neither takes the other\'s place');
});

test('words are said on one line, and long ones are left to the feed', () => {
  assert.equal(heard(' Two\n\n lines ', 'x'), 'Two lines');
  assert.equal(heard('a'.repeat(400), 'x').length, 400);
  assert.equal(heard('a'.repeat(401), 'It is in the chat.'), 'It is in the chat.');
});

test('the feed is no live region, one hidden line is, and the start of the chat says what a reload does', () => {
  // The button is not in the feed, or it would scroll away.
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<div class="chat-log" data-chat-log><\/div>/);
  assert.match(html, /<button type="button" class="chip chat-newest" data-chat-newest hidden>Go to the newest line<\/button>/);
  assert.match(html, /<div class="visually-hidden" role="status" data-chat-said><\/div>/);
  assert.ok(html.slice(html.indexOf('class="chat-start"'), html.indexOf('data-chat-log')).includes(RELOAD));
});
