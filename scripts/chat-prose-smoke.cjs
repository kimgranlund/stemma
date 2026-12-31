#!/usr/bin/env node
// An agent's reply in the browser (docs/design/screen-layout.md, "Every kind of formatting"): what no unit test sees.
// Needs a server in replay mode: npm start -- --replay gateway/replay
//   node scripts/chat-prose-smoke.cjs [url] [--webkit | --firefox] [--shots folder]
// Shows test/fixtures/reply.md, which has every kind, in both themes and two pane widths, piece by piece as a reply
// streams in. Checks: the size of each heading; no word or figure of a table is broken over two lines; a wide table and
// a long line of code scroll in their own box and nothing else is wider than the pane; the first and last block have no
// space outside them; a decision card and a question show their marks as formatting; and the person's own message is a
// solid bubble at the right, as wide as its words need.

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const playwright = require('playwright');

const args = process.argv.slice(2), shots = args.includes('--shots') ? args[args.indexOf('--shots') + 1] : null;
const url = args.find((a) => /^https?:/.test(a)) ?? 'http://localhost:5173/';
const SIZES = { H1: '15px', H2: '14px', H3: '13px', H4: '12px', H5: '12px', H6: '11px', P: '12px' };

/**
 * The feed for the one who hears it and the one who scrolled up (#1319): an answer in many pieces, with a tool call before
 * it, is one change of what a screen reader is told; a reader who scrolled up stays there while an answer and a card come,
 * and one press leads to the newest line; the page says that a reload clears the chat before there is one.
 */
async function reading(browser, check) {
  const { turnEvents, toSSE } = await import('../test/support/sse.js');
  const page = await browser.newPage({ viewport: { width: 1280, height: 700 } });
  const text = 'The left stem of the n is ten units wider than the right one, so I made both the same. '.repeat(3).trim();
  const recording = 'This is a recording, not a reply to you.'; // the server replays, so each answer says it
  /** @type {any[][]} */
  const answers = [
    turnEvents([{ type: 'tool_use', id: 't1', name: 'edit', input: { steps: [{ op: 'setWidth', args: { width: 610 } }], why: 'Wider' } }], { stopReason: 'tool_use' }),
    pieces(turnEvents([{ type: 'text', text }])),
    pieces(turnEvents([{ type: 'text', text: 'Another line of the answer.\n\n'.repeat(60) }])),
    pieces(turnEvents([{ type: 'text', text: 'A short one.\n\n'.repeat(30) }])),
    turnEvents([{ type: 'tool_use', id: 't2', name: 'edit', input: { steps: [{ op: 'setWidth', args: { width: 620 } }], why: 'Wider, since the letter looked narrow beside the o. '.repeat(12) } }], { stopReason: 'tool_use' }),
    turnEvents([{ type: 'text', text: 'Done.' }]),
  ];
  /** Each text in pieces of four letters. @param {any[]} events */
  function pieces(events) {
    return events.flatMap((e) => (e.delta?.type === 'text_delta' ? (e.delta.text.match(/[^]{1,4}/g) ?? []).map((/** @type {string} */ t) => ({ ...e, delta: { ...e.delta, text: t } })) : [e]));
  }
  await page.route('**/api/messages', (r) => r.fulfill({ contentType: 'text/event-stream', body: toSSE(answers.shift()) }));
  await page.goto(url);
  await page.waitForFunction(() => window.stemma?.chat);
  await page.evaluate(() => document.querySelector('#tab-chat')?.click());
  check(/Reloading the page clears this chat\./.test(await page.locator('.chat-start').innerText()), 'before the first message the page says that a reload clears the chat');
  await page.evaluate(() => {
    const told = /** @type {string[]} */ (window.told = []);
    const live = '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]';
    new MutationObserver((list) => {
      const at = new Set(list.map((m) => (m.target instanceof Element ? m.target : m.target.parentElement)?.closest(live)).filter((el) => el && document.querySelector('#chat').contains(el)));
      for (const el of at) if (el.textContent) told.push(el.textContent);
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
  });
  const log = page.locator('[data-chat-log]'), newest = page.getByRole('button', { name: 'Go to the newest line' });
  const idle = () => page.waitForFunction(() => !document.getElementById('chat').classList.contains('busy'), null, { timeout: 10000 });
  const send = async (/** @type {string} */ t) => { await page.fill('#chat textarea', t); await page.press('#chat textarea', 'Enter'); };
  const place = () => log.evaluate((el) => ({ top: Math.round(el.scrollTop), left: el.scrollHeight - el.scrollTop - el.clientHeight }));
  await send('make the stems the same');
  await page.locator('[data-chat-log]').getByText('so I made both the same').waitFor();
  await idle();
  const told = await page.evaluate(() => window.told.splice(0));
  check(told.length === 2 && told[0] === 'Send now stops the agent' && told[1] === `${recording} ${text} 1 edit`, `an answer in ${Math.ceil(text.length / 4)} pieces is told once, with its edits: ${JSON.stringify(told)}`);
  await send('/metrics');
  await page.waitForTimeout(150);
  check((await place()).left < 2 && (await page.evaluate(() => window.told.splice(0))).join() === 'The result is in the chat.', `a command's result is in sight, and told: ${JSON.stringify(await place())}`);
  // How far the end is out of sight, in each frame in which a line grew: this observer runs after the feed's own.
  await page.evaluate(() => {
    const el = document.querySelector('[data-chat-log]');
    window.behind = 0;
    window.sizes = new ResizeObserver(() => { window.behind = Math.max(window.behind, el.scrollHeight - el.scrollTop - el.clientHeight); });
    window.lines = new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) window.sizes.observe(n); });
    window.lines.observe(el, { childList: true });
  });
  await send('say more');
  await page.waitForFunction(() => document.querySelector('[data-chat-log]').scrollHeight > 1500);
  await idle();
  await page.waitForTimeout(100);
  const behind = await page.evaluate(() => { window.sizes.disconnect(); window.lines.disconnect(); return window.behind; });
  check(behind < 2 && (await place()).left < 2 && !(await newest.isVisible()), `a feed read at its end stays there as the answer grows: ${behind}, ${JSON.stringify(await place())}`);
  const long = await page.evaluate(() => window.told.splice(0));
  check(long.at(-1) === `${recording} The agent has answered. The answer is in the chat.` && long.length === 2, `a long answer is told in one sentence: ${JSON.stringify(long)}`);
  await log.evaluate((el) => { el.scrollTop = 200; });
  await newest.waitFor({ timeout: 2000 }).catch(() => {});
  check(await newest.isVisible(), 'scrolled up, a button leads to the newest line');
  const was = await place();
  await page.evaluate(() => { stemma.session.tools.edit([{ op: 'setWidth', glyph: 'n', args: { width: 655 } }], { why: 'Wider still', propose: true }); });
  await page.waitForTimeout(150);
  check((await place()).top === was.top, `a new card leaves the reader where they are: ${was.top}, then ${(await place()).top}`);
  check((await page.evaluate(() => window.told.splice(0))).join() === 'A proposal waits for your answer.', 'the card is told');
  // Settled by the person, it is said again, with what became of it; one settled within a turn is not said to wait.
  await page.locator('[data-chat-log] .decision.open [data-act="reject"]').click();
  await page.waitForTimeout(150);
  check((await page.evaluate(() => window.told.splice(0))).join() === 'Rejected: Wider still', 'and what became of it');
  await log.evaluate((el) => { el.scrollTop = 200; }); // the click brought the card into view
  await newest.focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  check((await place()).left < 2 && !(await newest.isVisible()) && await page.evaluate(() => document.activeElement?.matches('#chat textarea')), 'one press leads to the newest line, and the keyboard goes to the message box');
  // The person's own message goes to the end; one who then scrolls up is left there by the answer.
  await log.evaluate((el) => { el.scrollTop = 200; });
  await page.evaluate(() => {
    const el = document.querySelector('[data-chat-log]');
    const sizes = new ResizeObserver(() => { window.sentAt = el.scrollHeight - el.scrollTop - el.clientHeight; sizes.disconnect(); el.scrollTop = 120; });
    new MutationObserver((list, o) => { sizes.observe(list[0].addedNodes[0]); o.disconnect(); }).observe(el, { childList: true });
  });
  await send('and now');
  await page.waitForFunction(() => document.querySelector('[data-chat-log]').textContent.includes('A short one.'));
  await idle();
  await page.waitForTimeout(100);
  check(await page.evaluate(() => window.sentAt) < 2 && (await place()).top === 120, `a message sent goes to the end, and an answer that comes to a reader who scrolled up moves nothing: ${JSON.stringify(await place())}`);
  // A slow scroll up from the end gets away from it.
  await newest.click();
  await log.hover();
  for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, -1); await page.waitForTimeout(17); }
  check((await place()).left > 5 && await newest.isVisible(), `a slow scroll up leaves the end: ${JSON.stringify(await place())}`);
  // A trace in view near the end: its long line, and the trace itself once folded, unfold and the feed does not
  // go to its end. Chromium keeps the line under the trace in its place, so the feed's own place may change.
  await send('wider');
  await log.getByText('Done.', { exact: true }).waitFor();
  await idle();
  const toEnd = () => page.locator('[data-chat-newest]').evaluate((el) => el.click()), press = (/** @type {string} */ part) => log.locator(part).last().evaluate((el) => el.click());
  for (const part of ['.trace-step.long .trace-line', '.trace-summary']) {
    if (part === '.trace-summary') await press(part); // folded first
    await toEnd();
    await page.waitForTimeout(100);
    const at = await place();
    await press(part);
    await page.waitForTimeout(100);
    const then = await place();
    check(at.left < 2 && then.left > 5, `${part} unfolds and the feed does not go to its end: ${JSON.stringify([at, then])}`);
  }
  // Any other press, as on a card's button that sends, leaves the feed following the line it brings.
  await toEnd();
  await log.evaluate((el) => { el.querySelector('.user').click(); el.append(Object.assign(document.createElement('div'), { style: 'height: 300px; flex: none' })); });
  await page.waitForTimeout(100);
  check((await place()).left < 2, `a line that a press brings is followed: ${JSON.stringify(await place())}`);
  // What the reader opens at the end of the feed stays where they are.
  await newest.click();
  await log.evaluate((el) => { const d = document.createElement('details'); d.innerHTML = '<summary>More</summary><div style="height: 900px"></div>'; el.append(d); });
  await page.waitForTimeout(100);
  const before = await place();
  check(before.left < 2, `a line added right after the press is followed: ${JSON.stringify(before)}`);
  await page.locator('[data-chat-log] summary', { hasText: 'More' }).click();
  await page.waitForTimeout(150);
  check((await place()).top === before.top && await newest.isVisible(), `what is opened at the end does not move the reader: ${before.top}, then ${JSON.stringify(await place())}`);
  // A tab that was closed meanwhile comes back where it was read.
  await newest.click();
  await page.click('#tab-changes');
  await page.evaluate(() => { stemma.session.tools.edit([{ op: 'setWidth', glyph: 'n', args: { width: 656 } }], { why: 'And wider', propose: true }); });
  await page.click('#tab-chat');
  await page.waitForTimeout(150);
  check((await place()).left < 2, `a feed left at its end is at its end when its tab opens again: ${JSON.stringify(await place())}`);
  await log.evaluate((el) => { el.scrollTop = 200; });
  await page.waitForTimeout(100);
  await page.click('#tab-changes');
  await page.click('#tab-chat');
  await page.waitForTimeout(150);
  check(await newest.isVisible() && (await place()).top === 200, `and one that was scrolled up is not moved: ${JSON.stringify(await place())}`);
  await page.close();
}

(async () => {
  const browser = await playwright[args.includes('--firefox') ? 'firefox' : args.includes('--webkit') ? 'webkit' : 'chromium'].launch();
  let failed = false;
  const check = (ok, msg) => { console.log(ok ? 'ok' : 'FAIL', msg); if (!ok) failed = true; };
  const text = readFileSync(join(__dirname, '../test/fixtures/reply.md'), 'utf8');
  for (const [colorScheme, width] of [['light', 340], ['dark', 340], ['light', 240]]) {
    const at = `${colorScheme}, ${width} px`;
    const page = await browser.newPage({ viewport: { width: 1400, height: 2400 }, colorScheme });
    page.on('pageerror', (e) => check(false, `${at}: ${e.message}`));
    await page.goto(url);
    await page.waitForFunction(() => window.stemma?.chat);
    const r = await page.evaluate(async ({ text, width }) => {
      const { renderInto } = await import(new URL('src/agent/markdown.js', document.baseURI).href);
      const log = document.querySelector('[data-chat-log]'), el = document.createElement('div');
      el.className = 'msg assistant';
      log.replaceChildren(el);
      log.style.width = `${width}px`;
      for (let i = 7; i < text.length; i += 7) renderInto(el, text.slice(0, i));
      renderInto(el, text);
      const broken = [];
      for (const cell of el.querySelectorAll('th, td')) {
        const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) for (const m of n.data.matchAll(/[^\s-]+/g)) {
          const range = document.createRange();
          range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
          if (new Set([...range.getClientRects()].map((b) => Math.round(b.top))).size > 1) broken.push(m[0]);
        }
      }
      const edge = el.getBoundingClientRect().right;
      const wide = [...el.querySelectorAll('*')].filter((x) => !x.closest('.md-table, pre') && x.getBoundingClientRect().right > edge + 1).map((x) => x.tagName);
      const boxes = [...el.querySelectorAll('.md-table, pre')].map((x) => [x.tagName, x.scrollWidth > x.clientWidth, x.getBoundingClientRect().right <= edge + 1]);
      const sizes = Object.fromEntries(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p'].map((t) => [t.toUpperCase(), getComputedStyle(el.querySelector(t)).fontSize]));
      return { broken, wide, boxes, sizes, ends: [getComputedStyle(el.firstElementChild).marginTop, getComputedStyle(el.lastElementChild).marginBottom], sideways: el.scrollWidth > el.clientWidth, left: el.innerText.match(/\*\*|~~|&amp;|<br>|\[[ x]\]|\[!NOTE|=====|\|/g) ?? [] };
    }, { text, width });
    check(JSON.stringify(r.sizes) === JSON.stringify(SIZES), `${at}: heading sizes ${Object.values(r.sizes).join(' ')}`);
    check(!r.broken.length, `${at}: words and figures in the table are whole${r.broken.length ? `, not ${r.broken.join(', ')}` : ''}`);
    check(!r.wide.length && !r.sideways, `${at}: nothing is wider than the pane ${r.wide.join(' ')}`);
    check(r.boxes.length === 2 && r.boxes.every((b) => b[2]) && r.boxes[1][1], `${at}: the table and the code scroll in their own box ${JSON.stringify(r.boxes)}`);
    // A table too wide for any pane, in whatever font the machine has, scrolled while the reply goes on.
    const more = await page.evaluate(async () => {
      const { renderInto } = await import(new URL('src/agent/markdown.js', document.baseURI).href);
      const el = document.createElement('div'), row = (/** @type {string} */ s) => `|${`${s}|`.repeat(14)}\n`;
      el.className = 'msg assistant';
      document.querySelector('[data-chat-log]').append(el);
      const text = `${row('Condensed')}${row('---')}${row('1,120')}\n- a\n  - b\n- c\n\nAnd`;
      renderInto(el, text);
      const box = el.querySelector('.md-table'), wider = box.scrollWidth > box.clientWidth;
      box.scrollLeft = 40;
      renderInto(el, `${text} more`);
      const inner = getComputedStyle(el.querySelector('li ul'));
      const got = { wider, inside: el.scrollWidth <= el.clientWidth, stays: el.querySelector('.md-table').scrollLeft, nested: [inner.marginTop, inner.marginBottom] };
      el.remove();
      return got;
    });
    check(more.wider && more.inside && more.stays === 40, `${at}: a wide table scrolls, and stays where it was as the reply goes on ${JSON.stringify(more)}`);
    check(more.nested.every((m) => m === '2px'), `${at}: a list in a list keeps close to its item`);
    check(r.ends.every((m) => m === '0px'), `${at}: no space outside the first and last block`);
    check(JSON.stringify(r.left) === '["|"]', `${at}: no mark is left but the pipe that is in code: ${JSON.stringify(r.left)}`);
    if (shots) await page.locator('.msg.assistant').screenshot({ path: join(shots, `reply-${colorScheme}-${width}.png`) });
    if (width === 340) {
      const card = await page.evaluate(async () => {
        const why = '**Wider** `n`, see [docs](https://example.com/a)';
        stemma.session.tools.edit([{ op: 'setWidth', glyph: 'n', args: { width: 640 } }], { why, propose: true });
        stemma.session.tools.ask({ question: 'Which *serif*?', choices: ['**Slab**, [docs](https://example.com/a)', 'None'] });
        await new Promise((ok) => setTimeout(ok, 100));
        const tags = (/** @type {string} */ q) => [...document.querySelector(q)?.querySelectorAll('*') ?? []].map((x) => x.tagName).join(' ');
        const link = (/** @type {string} */ q) => getComputedStyle(document.querySelector(`${q} a`)).color;
        const colours = new Set([link('.msg.assistant'), link('#chat .decision:not(.question) .why'), link('.proposal .why')]).size;
        return { colours, why: tags('#chat .decision:not(.question) .why'), tab: tags('.proposal .why'), asked: tags('.question .why'), choice: tags('.question [data-choice-text]') };
      });
      check(JSON.stringify(card) === JSON.stringify({ colours: 1, why: 'STRONG CODE A', tab: 'STRONG CODE A', asked: 'EM', choice: 'STRONG' }), `${at}: cards show formatting, and no link in a button: ${JSON.stringify(card)}`);
      await page.fill('#chat textarea', '/status');
      await page.press('#chat textarea', 'Enter');
      const link = await page.locator('#chat .decision.link.open:not(.question) .decision-line').first().textContent();
      check(/Wider n, see docs/.test(link ?? ''), `${at}: a card shrunk to a line has no marks: ${link}`);
      const said = await page.evaluate(() => {
        const log = document.querySelector('[data-chat-log]'), sent = log.querySelector('.msg.user');
        // The message sent above answers the open question, so its words are long: the same box, with few words and many.
        const [short, long] = [1, 2].map(() => /** @type {HTMLElement} */ (sent.cloneNode()));
        short.textContent = 'Rounder, please';
        long.textContent = 'Make the bowl of the b a little rounder and keep the stem as it is, please. '.repeat(4);
        sent.after(short, long);
        const all = log.getBoundingClientRect(), end = all.left + log.clientLeft + log.clientWidth - parseFloat(getComputedStyle(log).paddingRight);
        const probe = document.createElement('i');
        probe.style.color = 'var(--accent)';
        log.append(probe);
        const accent = getComputedStyle(probe).color;
        const got = [short, long].map((el) => { const b = el.getBoundingClientRect(); return { right: Math.abs(b.right - end) < 1, share: b.width / log.clientWidth, whole: el.scrollWidth <= el.clientWidth }; });
        // A word longer than the line, what went with a message, and its picked words.
        short.textContent = 'o'.repeat(200);
        const word = short.scrollWidth <= short.clientWidth;
        const notes = ['msg attached sent', 'msg attached sent images'].map((cls) => {
          const el = document.createElement('div');
          el.className = cls;
          el.innerHTML = '<span style="inline-size: 150px"></span><span style="inline-size: 200px"></span>'; // two images that wrap
          long.after(el);
          const box = el.getBoundingClientRect(), inside = /** @type {Element} */ (el.firstElementChild).getBoundingClientRect(), pad = parseFloat(getComputedStyle(el).paddingRight);
          el.remove();
          return Math.abs(box.right - end) < 1 && Math.abs(inside.right + pad - end) < 1;
        });
        const s = getComputedStyle(short), you = getComputedStyle(short, '::before'), picked = getComputedStyle(short, '::selection');
        const out = { got, blue: s.backgroundColor === accent, ink: s.color !== s.backgroundColor, word, notes, picked: picked.backgroundColor === s.color && picked.color === s.backgroundColor, edge: s.borderTopWidth, who: you.content, hidden: you.position === 'absolute' && you.width === '1px' && you.clipPath === 'inset(50%)' };
        probe.remove(); short.remove(); long.remove();
        return out;
      });
      check(said.got.every((b) => b.right && b.whole) && said.got[0].share < 0.5 && said.got[1].share > 0.7 && said.got[1].share < 0.9 && said.blue && said.ink && said.word && said.notes.every(Boolean) && said.picked && said.edge === '1px' && said.who.includes('You') && said.hidden, `${at}: the person's message is a blue bubble at the right, as wide as its words need: ${JSON.stringify(said)}`);
    }
    await page.close();
  }
  await reading(browser, check);
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
