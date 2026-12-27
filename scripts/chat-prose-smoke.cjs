#!/usr/bin/env node
// An agent's reply in the browser (docs/design/screen-layout.md, "Every kind of formatting"): what no unit test sees.
// Needs a server in replay mode: npm start -- --replay gateway/replay
//   node scripts/chat-prose-smoke.cjs [url] [--webkit] [--shots folder]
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

(async () => {
  const browser = await playwright[args.includes('--webkit') ? 'webkit' : 'chromium'].launch();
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
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
