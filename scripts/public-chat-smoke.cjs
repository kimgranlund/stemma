#!/usr/bin/env node
// The public page's chat in the browser, over the Worker's own code (docs/design/model-gateway.md, "The public chat"). Needs
// Playwright (not a dependency). No key, no network: both servers run here, and the API is a function in this file.
//   node scripts/build-preview.mjs --src . --out /tmp/site --scope main --label main --chat https://chat.example/v1/messages
//   SMOKE_BROWSER=webkit node scripts/public-chat-smoke.cjs /tmp/site   (without it, Chromium)
// Checks: the editor starts while the Worker is slow, and a message typed then waits, unless the typing goes on; a request edits the font; a limit is read
// across origins and keeps the message; an uncounted call says so; a full chat offers a new one; leaving the page ends the call
// to the API; with no key in the Worker the recording plays and says that it is one.

const { [process.env.SMOKE_BROWSER ?? 'chromium']: engine } = require('playwright');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');

const dir = path.resolve(process.argv[2] ?? '/tmp/site'), root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.sse': 'text/event-stream' };
if (!JSON.parse(fs.readFileSync(path.join(dir, 'preview.json'), 'utf8')).chat) throw new Error('build the site with --chat https://chat.example/v1/messages first');
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const listen = (server) => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${server.address().port}`)));

(async () => {
  const { build } = await import(path.join(root, 'gateway/public/build.mjs')), { createWorker, KEY, PATH } = await import(path.join(root, 'gateway/public/worker.mjs'));
  let chatAt = '', asked = 0;
  const pages = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (file.endsWith('/')) file += 'index.html';
    if (!file.startsWith(dir) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
    // The chat's address is known only now: in the page's list of what it may call as well (scripts/page-policy.mjs).
    const name = path.relative(dir, file), text = () => fs.readFileSync(file, 'utf8');
    const body = name === 'preview.json' ? JSON.stringify({ ...JSON.parse(text()), chat: chatAt }) : name === 'index.html' ? text().replace(new URL(JSON.parse(fs.readFileSync(path.join(dir, 'preview.json'), 'utf8')).chat).origin, new URL(chatAt).origin) : fs.readFileSync(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(body);
  });
  const origin = await listen(pages), built = build();
  built.settings.origins = [origin]; // the deployed file has the public page's

  const state = { stop: 'end_turn', over: null, slow: 0, answers: [], hang: false, ended: false }, bodies = [];
  const stream = (block, stop) => new Response([{ type: 'message_start', message: { id: 'm', role: 'assistant', content: [], model: 'claude-sonnet-5-6', usage: {} } },
    { type: 'content_block_start', index: 0, content_block: block.type === 'text' ? { type: 'text', text: '' } : { ...block, input: {} } },
    { type: 'content_block_delta', index: 0, delta: block.type === 'text' ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } },
    { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: stop }, usage: {} }, { type: 'message_stop' }].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  const worker = createWorker(built, { log: () => {}, fetchImpl: async (_, init) => {
    bodies.push(JSON.parse(init.body));
    if (state.hang) return new Promise((_ok, no) => init.signal.addEventListener('abort', () => { state.ended = true; no(init.signal.reason); }));
    const next = state.answers.shift();
    return next ? stream(next, 'tool_use') : stream({ type: 'text', text: `Answer ${bodies.length}.` }, state.stop);
  } });
  const env = { [KEY]: 'test-key', USAGE: { idFromName: String, get: () => ({ fetch: async () => Response.json({ over: state.over, own: 1, day: new Date().toISOString().slice(0, 10) }) }) } };
  const chat = http.createServer(async (req, res) => {
    const chunks = [], gone = new AbortController();
    res.on('close', () => { if (!res.writableEnded) gone.abort(new Error('the page has gone')); });
    for await (const c of req) chunks.push(c);
    if (req.method === 'POST') asked++;
    await wait(state.slow);
    const answer = await worker.fetch(new Request(`https://chat.example${req.url}`, { method: req.method, headers: { ...req.headers, 'cf-connecting-ip': '203.0.113.7' }, signal: gone.signal, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
    if (!res.destroyed) res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
  });
  chatAt = (await listen(chat)) + PATH;

  const browser = await engine.launch(), box = '#chat form.composer textarea', errors = [];
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin + '/');
    await page.waitForFunction(() => window.stemma?.chat);
    return page;
  };
  const lines = (page) => page.$$eval('[data-chat-log] > *', (els) => els.map((e) => e.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean));
  const send = async (page, text) => { await page.fill(box, text); await page.press(box, 'Enter'); };
  const said = (page, text) => page.waitForFunction((t) => document.querySelector('[data-chat-log]').textContent.includes(t) && !document.getElementById('chat').classList.contains('busy'), text, { timeout: 15000 });
  const ok = (what) => console.log(`ok ${what}`);
  try {
    state.slow = 1500;
    let page = await open();
    await send(page, 'early');
    assert.equal(await page.inputValue(box), 'early');
    assert.ok(await page.evaluate(() => !!window.stemma.session.font.glyphs.n), 'the editor has started');
    await said(page, 'Answer 1.');
    state.slow = 0;
    assert.match((await lines(page))[0], /^You can ask the agent to do almost anything\..* are sent to Anthropic by way of Cloudflare\.$/);
    assert.equal((await lines(page))[1], 'Reloading the page clears this chat.');
    assert.deepEqual([await page.textContent('[data-chat-mode]'), await page.$('[data-chat-image]'), await page.inputValue(box)], ['main · Sonnet 5.6 · Medium', null, '']);
    ok('the editor starts while the Worker is slow, and an early message is answered after the notice');

    state.slow = 1500;
    const other = await open(), calls = asked;
    await send(other, 'half');
    await other.fill(box, 'half a sentence');
    await said(other, 'You can ask the agent');
    await wait(300);
    assert.deepEqual([await other.inputValue(box), asked], ['half a sentence', calls]);
    await other.close();
    state.slow = 0;
    ok('someone who goes on typing while the Worker is slow sends nothing half-typed');

    const note = () => page.evaluate(() => window.stemma.session.font.glyphs.n.note);
    assert.equal(await note(), undefined);
    state.answers = [{ type: 'tool_use', id: 't1', name: 'edit', input: { steps: [{ op: 'setGlyphProperties', args: { glyph: 'n', note: 'seen' } }], why: 'a note' } }];
    await send(page, 'leave a note');
    await said(page, 'Answer 3.');
    assert.equal(await note(), 'seen', (await lines(page)).join(' | '));
    ok('a request edits the font');

    for (const [over, words] of [['visitor', 'You have used today’s questions here. The chat is back at'], ['day', 'The chat has reached its limit for today, for all visitors. It is back at'], ['?', 'This request could not be counted, so it was not sent.']]) {
      state.over = over;
      const calls = bodies.length;
      await send(page, `a ${over} question`);
      await said(page, words);
      await page.waitForFunction(([b, t]) => document.querySelector(b).value === t, [box, `a ${over} question`]);
      assert.equal(bodies.length, calls);
    }
    state.over = null;
    assert.deepEqual(await page.evaluate(() => window.stemma.diagnostics.all().filter((e) => /questions here|for all visitors/.test(e.message)).length), 0, 'a limit is no problem to report');
    ok('a limit, and a call that cannot be counted, are told, call nothing and keep the message');

    const extra = await open(), kept = (words) => extra.evaluate((w) => window.stemma.diagnostics.all().filter((e) => e.message.includes(w)).length, words);
    state.stop = 'max_tokens';
    await send(extra, 'long');
    await said(extra, 'This answer stopped at its longest length. What is here is kept. Continue goes on from here.');
    await extra.waitForSelector('#chat button:has-text("Continue")', { timeout: 15000 });
    state.stop = 'end_turn';
    state.answers = Array.from({ length: 20 }, (_, i) => ({ type: 'tool_use', id: `r${i}`, name: 'find', input: { selector: 'node' } }));
    await send(extra, 'go on and on');
    await said(extra, 'Stopped after 20');
    assert.deepEqual([await kept('Stopped after 20'), await extra.inputValue(box)], [1, ''], 'a request that ran out of calls is a problem, and is in the chat already');
    const pressed = bodies.length;
    await extra.click('#chat button:has-text("Continue")', { timeout: 15000 });
    for (let i = 0; i < 500 && bodies.length === pressed; i++) await wait(20);
    const went = bodies[pressed].messages, words = JSON.stringify(went);
    assert.deepEqual([went.length, /Stemma: summary/.test(words), /go on and on/.test(words), words.includes('tool_result')], [1, true, true, false], 'Continue sends a summary and not the history');
    await extra.waitForFunction(() => ![...document.querySelectorAll('#chat button')].some((b) => b.textContent === 'Continue'), null, { timeout: 5000 });
    ok('Continue goes on from a summary, and goes once it is pressed');
    const long = 'x'.repeat(20001);
    await send(extra, long);
    await extra.waitForFunction(([b, n]) => document.querySelector(b).value.length === n, [box, long.length], { timeout: 5000 });
    await extra.close();
    ok('a cut answer says so, a request out of calls is a problem and stays sent, and a message too long goes back');

    // The chat holds 6 messages by now, so this many more questions and answers fill it.
    for (let i = 0; i < built.settings.limits.messages / 2 - 3; i++) { const n = bodies.length + 1; await send(page, `m${i}`); await said(page, `Answer ${n}.`); }
    const before = asked;
    await send(page, 'the last');
    await page.waitForSelector('#chat button:has-text("Start a new chat")', { timeout: 15000 });
    await page.evaluate(() => window.stemma.session.tools.ask({ question: 'Which one?', choices: ['This', 'That'] }));
    await page.evaluate(() => window.stemma.session.tools.ticket({ kind: 'bug', title: 'A line is lost', fields: { 'what-happened': 'It went away.' } }));
    await page.click('#chat button:has-text("Start a new chat")', { timeout: 15000 });
    const left = await lines(page);
    assert.deepEqual([left.length, /Which one\?/.test(left[0]), /A line is lost.*Review and file/.test(left[1]), left[2].startsWith('You can ask'), left[3], await page.inputValue(box)], [4, true, true, true, 'Reloading the page clears this chat.', 'the last'], left.join(' | '));
    assert.equal(asked, before, 'the page counts, and asks nothing of the Worker');
    ok('a full chat offers a new one, and keeps the message, an open question and a drafted ticket');

    state.hang = true;
    await page.press(box, 'Enter');
    const last = () => JSON.stringify(bodies.at(-1).messages.at(-1)).includes('the last');
    for (let i = 0; i < 500 && !last(); i++) await wait(20);
    assert.ok(last(), 'the new chat sends it');
    await page.close();
    for (let i = 0; i < 100 && !state.ended; i++) await wait(50);
    assert.equal(state.ended, true);
    state.hang = false;
    ok('leaving the page ends the call to the API');

    env[KEY] = '';
    page = await open();
    await send(page, 'hello');
    await said(page, 'This is a recording, not a reply to you.');
    assert.match(await page.textContent('[data-chat-mode]'), /replay/);
    ok('with no key in the Worker the recording plays, and says so');
    assert.deepEqual(errors, []);
  } catch (err) { console.error('FAIL', err); process.exitCode = 1; }
  finally { await browser.close(); pages.close(); chat.close(); chat.closeAllConnections(); pages.closeAllConnections(); }
})();
