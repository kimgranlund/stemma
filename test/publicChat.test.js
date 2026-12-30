// The public chat's Worker (gateway/public/), over a stand-in for the API, a clock and a store: no network and no key.
// Design: docs/design/model-gateway.md, "The public chat".

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createWorker, faultIn, settingsHold, visitorPart, KEY, PATH } from '../gateway/public/worker.mjs';
import { Usage } from '../gateway/public/usage.mjs';
import { build, FILES } from '../gateway/public/build.mjs';
import { createGateway, loadConfig } from '../gateway/gateway.mjs';
import { modelView } from '../evals/modelView.mjs';
import { SSEParser, Turn, echo } from '../src/agent/stream.js';

const built = build(), { settings } = built, { limits } = settings;
/** The Worker with other limits than the committed ones. @param {Record<string, any>} over */
const withLimits = (over) => ({ ...built, settings: { ...settings, limits: { ...limits, ...over } } });
/** The page's two addresses, written out: read from the settings they would be compared with themselves. */
const HOME = 'https://kimgranlund.github.io', NEXT = 'https://stemma.nonoun.io';
const LIMITED = withLimits({ callsPerDay: 100, callsPerVisitor: 20 }), FREE = { callsPerDay: 'none', callsPerVisitor: 'none' };
const SECRET = 'sk-stand-in-for-a-key', WORDS = 'my very private words', NOON = Date.parse('2026-12-28T12:00:00Z');
/** Every header of an answer that was counted but for its type: nothing of the API's, and the visitor's own count alone. */
const COUNTED = { 'access-control-allow-origin': HOME, vary: 'origin', 'cache-control': 'no-store', 'x-your-calls-today': '1' };
const hi = [{ role: 'user', content: 'hi' }];

/** A file's lines without comments, so that nothing passes for being written in one. @param {string} path */
const linesOf = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').split('\n').map((l) => l.replace(/(^|\s)#.*$/, '').trimEnd()).filter(Boolean);

/** A Durable Object's storage that waits before it answers, as the real one may. */
function slowStorage() {
  const held = new Map(), wait = () => new Promise((ok) => setTimeout(ok, 1));
  return {
    held, /** @type {number | null} */ alarm: null,
    async get(/** @type {string} */ k) { await wait(); return held.get(k); },
    async put(/** @type {Record<string, any>} */ o) { await wait(); for (const [k, v] of Object.entries(o)) held.set(k, v); },
    async deleteAll() { await wait(); held.clear(); this.alarm = null; },
    async setAlarm(/** @type {number} */ t) { await wait(); this.alarm = t; },
  };
}

/** A Worker with everything it needs, what it logged and what it sent. @param {{ over?: any, env?: any, reply?: (init: any) => any, now?: () => number }} [parts] */
function setup({ over = built, env = {}, reply = () => new Response('event: ping\ndata: {}\n\n'), now = () => NOON } = {}) {
  /** @type {any[]} */ const sent = []; /** @type {string[]} */ const log = [];
  const storage = slowStorage(), counts = new Map([['all', new Usage({ storage })]]);
  /** The count of a name, one for each as Cloudflare keeps them: a call counted under another name than "all" is missed by the day's limit. @param {string} n */
  const countOf = (n) => { if (!counts.has(n)) counts.set(n, new Usage({ storage: slowStorage() })); return /** @type {Usage} */ (counts.get(n)); };
  const worker = createWorker(over, { now, log: (line) => log.push(line), fetchImpl: /** @type {any} */ (async (/** @type {string} */ url, /** @type {any} */ init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return reply(init); }) });
  const all = { [KEY]: SECRET, USAGE: { idFromName: (/** @type {string} */ n) => n, get: (/** @type {string} */ n) => ({ fetch: (/** @type {string} */ u, /** @type {any} */ init) => countOf(n).fetch(new Request(u, init)) }) }, ...env };
  /** @param {any} [body] @param {{ method?: string, origin?: string | null, ip?: string | null, path?: string, signal?: AbortSignal }} [how] */
  const ask = (body = { messages: hi }, { method = 'POST', origin = HOME, ip = '203.0.113.7', path = PATH, signal } = {}) => worker.fetch(new Request(`https://chat.example${path}`, {
    method, signal, headers: { ...(origin ? { origin } : {}), ...(ip ? { 'cf-connecting-ip': ip } : {}), 'content-type': 'application/json' }, ...(method === 'POST' ? { duplex: 'half', body: typeof body === 'string' || body instanceof ReadableStream ? body : JSON.stringify(body) } : {}),
  }), all);
  return { ask, sent, log, storage };
}

test('the committed settings, and the marks and lengths that the price rests on', () => {
  assert.deepEqual(settings, {
    origins: [HOME, NEXT], models: { sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5' }, efforts: ['low', 'medium', 'high'], effort: 'medium',
    limits: { callsPerDay: 1000, callsPerVisitor: 'none', requestBytes: 96 * 1024, messages: 60, messageChars: 20000, answerTokens: 8000 },
  });
  assert.deepEqual(linesOf('gateway/public/wrangler.toml'), [
    'name = "stemma-public-chat"', 'main = "entry.mjs"', 'compatibility_date = "2026-12-01"', 'workers_dev = true', 'preview_urls = false', '[observability]', 'enabled = false',
    '[[durable_objects.bindings]]', 'name = "USAGE"', 'class_name = "Usage"', '[[migrations]]', 'tag = "v1"', 'new_sqlite_classes = ["Usage"]',
  ], 'the whole file but its comments: one Worker, one count, no logs');
});

test('the built file holds the instructions and the tools the evals ran with, and its hash changes with every file of the Worker', async () => {
  const hash = (/** @type {string} */ t) => createHash('sha256').update(t).digest('hex').slice(0, 12), view = await modelView(new URL('..', import.meta.url).pathname);
  assert.deepEqual([hash(built.gateway.system), hash(JSON.stringify(built.tools))], [view.system, view.tools]);
  /** @param {string} file @returns {string[]} what a file and the ones it imports are, from gateway/public/ */
  const joined = (file) => [file, ...[...readFileSync(new URL(`../gateway/public/${file}`, import.meta.url), 'utf8').matchAll(/^(?:import|export) .* from '(.+)';/gm)].map((m) => new URL(m[1], new URL(`../gateway/public/${file}`, import.meta.url)).pathname).filter((p) => !p.endsWith('/built.mjs')).flatMap((p) => joined(relative(p)))];
  const relative = (/** @type {string} */ p) => FILES.find((f) => new URL(`../gateway/public/${f}`, import.meta.url).pathname === p) ?? assert.fail(`${p} is joined into the Worker and not in FILES`);
  assert.deepEqual([...new Set([...joined('entry.mjs'), 'config.json', 'wrangler.toml'])].sort(), [...FILES].sort());
});

test('GET says whether the chat is live, in the shape of the local gateway, and calls nothing', async () => {
  const { ask, sent, storage } = setup(), res = await ask(null, { method: 'GET' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    mode: 'live', model: 'sonnet', effort: 'medium', choices: { models: [{ id: 'sonnet', label: 'Sonnet 5.6' }, { id: 'haiku', label: 'Haiku 5.5' }], efforts: ['low', 'medium', 'high'] }, limits, view: built.view,
  });
  assert.equal(res.headers.get('access-control-allow-origin'), HOME);
  const flight = await ask(null, { method: 'OPTIONS' });
  assert.deepEqual([flight.status, flight.headers.get('access-control-allow-origin'), flight.headers.get('access-control-allow-headers')], [204, HOME, 'content-type']);
  assert.deepEqual([sent.length, storage.held.size], [0, 0]);
});

test('the page is answered at each of its addresses, and each answer names the address that asked alone', async () => {
  for (const origin of [HOME, NEXT]) for (const [method, status] of /** @type {const} */ ([['GET', 200], ['OPTIONS', 204], ['POST', 200]])) {
    const { ask, sent } = setup(), res = await ask(method === 'POST' ? undefined : null, { method, origin });
    assert.deepEqual([res.status, res.headers.get('access-control-allow-origin'), res.headers.get('vary'), sent.length], [status, origin, 'origin', method === 'POST' ? 1 : 0], `${method} from ${origin}`);
  }
});

test('the two addresses share one count, of the day and of a visitor', async () => {
  const { ask, sent } = setup({ over: withLimits({ callsPerDay: 2, callsPerVisitor: 'none' }) }), seen = [];
  for (const origin of [HOME, NEXT, HOME]) { const res = await ask(undefined, { origin }); seen.push([res.status, res.headers.get('access-control-allow-origin'), res.headers.get('x-your-calls-today')]); }
  assert.deepEqual([seen.map((s) => s.slice(0, 2)), sent.length], [[[200, HOME], [200, NEXT], [429, HOME]], 2]);
  assert.deepEqual(seen.slice(0, 2).map((s) => s[2]), ['1', '2'], 'one visitor, counted on at the other address');
});

test('a missing key, count or setting, or one misspelt or no whole number above 0, refuses GET and POST', async () => {
  /** @type {[string, any][]} */
  const broken = [['no key', { env: { [KEY]: undefined } }], ['an empty key', { env: { [KEY]: '' } }], ['no count', { env: { USAGE: undefined } }]];
  const withSettings = (/** @type {any} */ s) => ({ over: { ...built, settings: s } });
  for (const k of ['models', 'efforts', 'effort', 'limits']) { const { [k]: _, ...rest } = settings; broken.push([`no ${k}`, withSettings(rest)]); }
  for (const k of Object.keys(limits)) {
    const { [k]: value, ...rest } = limits;
    broken.push([`no ${k}`, withSettings({ ...settings, limits: rest })], [`${k} misspelt`, withSettings({ ...settings, limits: { ...rest, [`${k}s`]: value } })], [`${k} beside a misspelt one`, withSettings({ ...settings, limits: { ...limits, [`${k}s`]: value } })]);
    for (const bad of [0, -1, 1.5, '7', null, Infinity]) broken.push([`${k} ${bad}`, withSettings({ ...settings, limits: { ...limits, [k]: bad } })]);
  }
  for (const k of Object.keys(limits)) for (const bad of [...(/^callsPer/.test(k) ? [] : ['none']), 'None', '', 'no']) broken.push([`${k} "${bad}"`, withSettings({ ...settings, limits: { ...limits, [k]: bad } })]);
  broken.push(['a model the gateway does not name', withSettings({ ...settings, models: { sonnet: 'claude-sonnet-9' } })], ['an effort it does not name', withSettings({ ...settings, efforts: ['medium', 'huge'] })], ['a default off the list', withSettings({ ...settings, effort: 'max' })], ['one more setting', withSettings({ ...settings, retries: 2 })]);
  for (const [why, parts] of broken) {
    const { ask, sent, storage } = setup(parts), get = await ask(null, { method: 'GET' }), post = await ask();
    assert.deepEqual([get.status, (await get.json()).mode, post.status, (await post.json()).code, sent.length, storage.held.size], [503, 'no-key', 503, 'setup', 0, 0], why);
  }
  const { origins: _, ...noOrigins } = settings;
  /** @type {[string, any][]} */
  const none = [['no origins', noOrigins], ...[[], HOME, [''], [null], ['*'], [`${HOME}/`], [HOME, 'stemma.nonoun.io'], [HOME, 'https://stemma.nonoun.io/x'], ['null'], [HOME, 'https://*.nonoun.io'], [HOME, 'ftp://stemma.nonoun.io']].map((o) => /** @type {[string, any]} */ ([JSON.stringify(o), { ...settings, origins: o }]))];
  for (const [why, s] of none) assert.equal(settingsHold(s, built.gateway), false, `${why}: the settings are not whole, so nothing is built`);
  for (const [why, s] of none) for (const origin of [HOME, 'null', '*', '']) assert.equal((await setup(withSettings(s)).ask(undefined, { origin })).status, 403, `${why}, asked from ${origin}: it knows no page`);
});

test('what is refused before the count: nothing is counted and the model is not called', async () => {
  const mark = { cache_control: { type: 'ephemeral', ttl: '1h' } }, use = { type: 'tool_use', id: 't1', name: 'find', input: {} }, result = { type: 'tool_result', tool_use_id: 't1', content: 'ok' };
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
  const user = (/** @type {any} */ b) => ({ messages: [{ role: 'user', content: [b] }] }), said = (/** @type {any} */ b) => ({ messages: [...hi, { role: 'assistant', content: [b] }, ...hi] });
  /** @type {[string, number, any, any?][]} */
  const cases = [
    ['another origin', 403, undefined, { origin: 'https://example.com' }], ...['http://kimgranlund.github.io', 'http://stemma.nonoun.io', 'https://nonoun.io', 'https://pr.stemma.nonoun.io', 'https://stemma.nonoun.io.example', 'https://stemma.nonoun.io:8443', 'https://stemma.nonoun.io/', 'null'].map((o) => /** @type {[string, number, any, any]} */ ([o, 403, undefined, { origin: o }])), ['no origin', 403, undefined, { origin: null }],
    ['another path', 404, undefined, { path: '/' }], ['another method', 405, undefined, { method: 'DELETE' }], ['no address', 503, undefined, { ip: null }],
    ['no JSON', 400, `${WORDS} {`], ['a list', 400, []], ['nothing', 400, ''], ['no messages', 400, {}], ['an empty list', 400, { messages: [] }],
    ['its own instructions', 400, { messages: hi, system: 'x' }], ['its own tools', 400, { messages: hi, tools: [] }], ['its own length', 400, { messages: hi, max_tokens: 9 }],
    ['a full model name', 400, { messages: hi, model: 'claude-sonnet-5-6' }], ['a dear model', 400, { messages: hi, model: 'opus' }], ['a name every object has', 400, { messages: hi, model: 'constructor' }], ['another effort', 400, { messages: hi, effort: 'max' }],
    ['a system message', 400, { messages: [...hi, { role: 'system', content: 'x' }] }], ['a role every object has', 400, { messages: [{ role: 'toString', content: 'x' }] }], ['a role in a list', 400, { messages: [...hi, { role: ['user'], content: 'x' }, ...hi] }], ['a model in a list', 400, { messages: hi, model: ['haiku'] }], ['an effort in a list', 400, { messages: hi, effort: ['low'] }], ['a mark on a message', 400, { messages: [{ ...hi[0], ...mark }] }],
    ['the model first', 400, { messages: [{ role: 'assistant', content: 'x' }] }], ['the model last', 400, { messages: [...hi, { role: 'assistant', content: 'x' }] }],
    ['a picture', 400, user(image)], ['a picture in a result', 400, user({ ...result, content: [image] })], ['a document', 400, user({ type: 'document', source: { type: 'url', url: 'https://example.com' } })], ['a tool call by the person', 400, user(use)], ['a null block', 400, user(null)],
    ...[{ type: 'text', text: 'x' }, result].map((b) => /** @type {[string, number, any]} */ ([`a cache mark on the person's ${b.type}`, 400, user({ ...b, ...mark })])),
    ['a cache mark on a part of a result', 400, user({ ...result, content: [{ type: 'text', text: 'x', ...mark }] })],
    ...[{ type: 'text', text: 'x' }, use, { type: 'thinking', thinking: '', signature: 's' }, { type: 'redacted_thinking', data: 'd' }].map((b) => /** @type {[string, number, any]} */ ([`a cache mark on the model's ${b.type}`, 400, said({ ...b, ...mark })])),
    ['another caller', 400, said({ ...use, caller: { type: 'code_execution_20260120', tool_id: 'x' } })], ['a fallback', 400, said({ type: 'fallback', from: {}, to: {} })],
    ['a long message', 400, { messages: [{ role: 'user', content: 'x'.repeat(limits.messageChars + 1) }] }],
    ['too many messages', 409, { messages: Array.from({ length: limits.messages + 1 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x' })) }],
    ['too many bytes', 413, user({ ...result, content: 'x'.repeat(limits.requestBytes) })],
  ];
  for (const [why, status, body, how] of cases) {
    const { ask, sent, storage, log } = setup(), res = await ask(body, how), text = await res.text();
    assert.deepEqual([res.status, sent.length, storage.held.size, res.headers.get('x-your-calls-today')], [status, 0, 0, null], why);
    assert.deepEqual([res.headers.get('access-control-allow-origin'), res.headers.get('vary')], [status === 403 ? null : HOME, 'origin'], `${why}: whether the page can read it`);
    assert.ok(!`${text}${log}`.includes(WORDS) && !`${text}${log}`.includes(SECRET), why);
  }
});

test('the limit is of bytes: two-byte letters pass at it, and one byte more does not', async () => {
  const shell = (/** @type {string} */ t) => JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: t }] }] });
  const room = limits.requestBytes - shell('').length, full = 'é'.repeat(Math.floor(room / 2)) + 'x'.repeat(room % 2);
  assert.equal(Buffer.byteLength(shell(full)), limits.requestBytes);
  assert.deepEqual([(await setup().ask(shell(full))).status, (await setup().ask(shell(`${full}x`))).status], [200, 413]);
  // A body three times as long is let go at the limit.
  let given = 0;
  const endless = new ReadableStream({ pull(c) { given += 1024; c.enqueue(new Uint8Array(1024).fill(32)); if (given > 3 * limits.requestBytes) c.close(); } });
  assert.equal((await setup().ask(endless)).status, 413);
  assert.ok(given < limits.requestBytes + 10 * 1024, `${given} bytes were read`);
});

test('the recorded conversation of 11 December passes, turn by turn', () => {
  /** @type {any[]} */ const messages = [];
  for (let i = 1; i <= 16; i++) {
    if (messages.at(-1)?.role !== 'user') messages.push({ role: 'user', content: 'go on' });
    assert.equal(faultIn({ messages, model: 'haiku', effort: 'low' }, settings), null, `call ${i}`);
    const turn = new Turn();
    for (const { data } of new SSEParser().feed(readFileSync(new URL(`../gateway/replay/${String(i).padStart(3, '0')}.sse`, import.meta.url), 'utf8'))) turn.feed(data);
    const content = echo(turn.content()), calls = content.filter((/** @type {any} */ b) => b.type === 'tool_use');
    messages.push({ role: 'assistant', content });
    if (calls.length) messages.push({ role: 'user', content: calls.map((/** @type {any} */ b, /** @type {number} */ n) => ({ type: 'tool_result', tool_use_id: b.id, content: n ? 'ok' : [{ type: 'text', text: 'ok' }], ...(n ? { is_error: true } : {}) })) });
  }
});

test('the call: the server\'s model, instructions and tools, the local gateway\'s body but for the length and the fallbacks, and only the sending function\'s headers', async () => {
  const { ask, sent } = setup();
  await ask({ messages: hi }); await ask({ messages: hi, model: 'haiku', effort: 'high' });
  const local = createGateway(loadConfig(), { key: SECRET });
  for (const [i, pick] of [{ model: 'claude-sonnet-5-6', effort: 'medium' }, { model: 'claude-haiku-5-5', effort: 'high' }].entries()) {
    const { fallbacks, ...same } = local.body(hi, pick);
    assert.equal(sent[i].init.body, JSON.stringify({ ...same, max_tokens: 8000 }));
    assert.ok(!('fallbacks' in sent[i].body) && !['temperature', 'top_p', 'top_k'].some((k) => k in sent[i].body));
    assert.deepEqual([sent[i].body.cache_control, sent[i].body.system.map((/** @type {any} */ b) => b.cache_control)], [{ type: 'ephemeral' }, [{ type: 'ephemeral' }]], 'a cache of five minutes, which is what the price counts');
    assert.deepEqual(Object.keys(sent[i].init.headers).sort(), ['accept', 'anthropic-beta', 'anthropic-version', 'content-type', 'x-api-key']);
    assert.doesNotMatch(sent[i].init.headers['anthropic-beta'], /fallback/);
    assert.ok(!JSON.stringify(sent[i].init.headers).includes('203.0.113.7'));
  }
  const own = { ...built, gateway: { ...built.gateway, choices: { ...built.gateway.choices, models: built.gateway.choices.models.map((/** @type {any} */ m) => ({ ...m, request: { ...m.request, fallbacks: 'default' } })) } } }, later = setup({ over: own });
  await later.ask();
  await later.ask({ messages: hi, model: 'haiku' });
  assert.deepEqual(later.sent.map(({ body }) => [body.model, 'fallbacks' in body]), [['claude-sonnet-5-6', false], ['claude-haiku-5-5', false]], 'nor when a model gets its own');
});

test('the answer is the API\'s own stream, which the Worker does not read', async () => {
  const bytes = readFileSync(new URL('../gateway/replay/001.sse', import.meta.url)); let read = 0;
  const { ask } = setup({ reply: () => new Response(new ReadableStream({ pull(c) { if (read < bytes.length) c.enqueue(new Uint8Array(bytes.subarray(read, read += 1000))); else c.close(); } }, { highWaterMark: 0 }), { headers: { 'x-leak': 'leak', 'request-id': 'req_1' } }) });
  const res = await ask();
  assert.deepEqual([res.status, Object.fromEntries(res.headers), read], [200, { ...COUNTED, 'content-type': 'text/event-stream; charset=utf-8' }, 0]);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
});

test('with no limit of a day every call is counted and none refused, and either limit holds by itself', async () => {
  const { ask, sent, storage } = setup({ over: withLimits(FREE) }), all = await Promise.all(Array.from({ length: 130 }, (_, i) => ask(undefined, { ip: i < 110 ? '203.0.113.7' : '198.51.100.1' })));
  assert.deepEqual([all.every((r) => r.status === 200), sent.length, storage.held.get('all')], [true, 130, 130]);
  assert.equal((await ask()).headers.get('x-your-calls-today'), '111');
  for (const [k, whose] of [['callsPerVisitor', 'visitor'], ['callsPerDay', 'day']]) {
    const one = setup({ over: withLimits({ ...FREE, [k]: 2 }) });
    assert.deepEqual([(await one.ask()).status, (await one.ask()).status, (await (await one.ask()).json()).whose], [200, 200, whose]);
  }
});

test('with the committed settings the 1,001st call of a day is refused, and one visitor alone may make the thousand', async () => {
  const { ask, sent, storage } = setup();
  await ask();
  for (const k of storage.held.keys()) if (k !== 'day') storage.held.set(k, 999);
  const last = await ask(), before = [...storage.held];
  assert.deepEqual([last.status, storage.held.get('all'), last.headers.get('x-your-calls-today')], [200, 1000, '1000']);
  const over = await ask(undefined, { ip: '198.51.100.1' });
  assert.deepEqual([over.status, sent.length, [...storage.held], await over.json()], [429, 2, before, { code: 'limit', whose: 'day', again: '2026-12-29T00:00:00.000Z', error: 'The visitors of this page have used all of today\'s answers in this chat.' }]);
});

test('with limits of a day, the 21st call of a visitor and the 101st of the day are refused, also when all arrive at once', async () => {
  const { ask, sent, storage } = setup({ over: LIMITED }), own = await Promise.all(Array.from({ length: 25 }, () => ask()));
  const good = own.filter((r) => r.status === 200), over = await Promise.all(own.filter((r) => r.status === 429).map((r) => r.json()));
  assert.deepEqual([good.length, sent.length, good.map((r) => Number(r.headers.get('x-your-calls-today'))).sort((a, b) => a - b)], [20, 20, Array.from({ length: 20 }, (_, i) => i + 1)]);
  assert.deepEqual(over, Array(5).fill({ code: 'limit', whose: 'visitor', again: '2026-12-29T00:00:00.000Z', error: 'You have used all of today\'s answers in this chat.' }));
  assert.ok(own.every((r) => (r.status === 200) === r.headers.has('x-your-calls-today') && !r.headers.has('access-control-expose-headers')), 'only a counted answer says how many, and no page reads it');
  const others = await Promise.all(Array.from({ length: 90 }, (_, i) => ask(undefined, { ip: `198.51.100.${i}` })));
  const refused = others.filter((r) => r.status === 429);
  assert.deepEqual([sent.length, refused.length, (await refused[0].json()).whose], [100, 10, 'day']);
  assert.ok(![...storage.held.keys()].join().includes('203.0.113'), 'the count holds no address');
});

test('a day starts at midnight UTC at zero, and a call from before it that comes late does not clear it', async () => {
  let at = Date.parse('2026-12-28T23:59:59Z');
  const { ask, storage } = setup({ over: LIMITED, now: () => at });
  await ask(); await ask();
  at += 1000;
  const first = await ask();
  assert.equal(first.headers.get('x-your-calls-today'), '1');
  at -= 1000;
  assert.equal((await ask()).headers.get('x-your-calls-today'), '2', 'counted in the new day');
  for (let i = 0; i < 18; i++) await ask();
  assert.deepEqual((await (await ask()).json()).again, '2026-12-30T00:00:00.000Z', 'the hour is the end of the day it was counted in');
  assert.deepEqual([storage.held.get('day'), storage.held.get('all'), storage.alarm], ['2026-12-29', 20, Date.parse('2026-12-31T00:00:00Z')]);
  const usage = new Usage({ storage }); await usage.alarm();
  assert.equal(storage.held.size, 0, 'the last day is cleared though nobody comes back');
});

test('a count that fails or answers something else refuses, and the next call is counted again', async () => {
  for (const fetch of [async () => { throw new Error(WORDS); }, async () => new Response('no', { status: 500 }), async () => Response.json({}), async () => Response.json({ over: null }), async () => Response.json({ over: 'x', own: 1, day: '2026-12-28' }), async () => Response.json({ over: null, own: 1 })]) {
    const { ask, sent, log } = setup({ env: { USAGE: { idFromName: () => 1, get: () => ({ fetch }) } } }), res = await ask();
    assert.deepEqual([res.status, (await res.json()).code, sent.length, log], [503, 'count', 0, ['the count failed']]);
  }
  const { ask, storage } = setup(), get = storage.get;
  storage.get = async () => { throw new Error('once'); };
  assert.equal((await ask()).status, 503);
  storage.get = get;
  assert.equal((await ask()).status, 200);
});

test('one visitor is an IPv4 address, or the first half of an IPv6 one', async () => {
  const { ask, storage } = setup({ over: LIMITED }), home = [];
  for (let i = 0; i < 21; i++) home.push((await ask(undefined, { ip: `2001:db8:0:1::${i.toString(16)}` })).status);
  assert.deepEqual(home, [...Array(20).fill(200), 429], 'a home with many addresses is one visitor');
  const name = (/** @type {{ held: Map<string, any> }} */ s) => [...s.held.keys()].find((k) => k.startsWith('v:')), other = setup({ env: { [KEY]: 'sk-another-stand-in' } });
  await other.ask(undefined, { ip: '2001:db8:0:1::1' });
  assert.ok(name(storage) && name(storage) !== name(other.storage), 'the name in the count is made with the key');
  assert.equal(visitorPart('203.0.113.7'), '203.0.113.7');
  assert.equal(visitorPart('2001:DB8:0:1::5'), '2001:db8:0:1');
  assert.equal(visitorPart('2001:0db8:0000:0001:ffff:ffff:ffff:ffff'), '2001:db8:0:1');
  assert.equal(visitorPart('2001:db8::1'), '2001:db8:0:0');
  assert.equal(visitorPart('::1'), '0:0:0:0');
});

test('a failure at the API: asked once, counted, and nothing of its words, its headers or the key in the answer or the log', async () => {
  const leak = `${WORDS} ${SECRET}`, error = (/** @type {number} */ status, message = leak) => () => new Response(JSON.stringify({ error: { type: 'x', message } }), { status, headers: { 'x-leak': 'leak', location: 'https://example.com' } });
  for (const [why, reply, status, code] of /** @type {[string, () => any, string, string][]} */ ([
    ['400', error(400), '400', 'upstream'], ['401', error(401), '401', 'upstream'], ['429', error(429), '429', 'upstream'], ['500', error(500), '500', 'upstream'], ['529', error(529), '529', 'upstream'], ['a redirect', error(302), '302', 'upstream'],
    ['no answer', () => { throw new Error(leak); }, 'nothing', 'upstream'],
  ])) {
    const { ask, sent, log, storage } = setup({ reply }), res = await ask({ messages: [{ role: 'user', content: WORDS }] }), text = await res.text();
    assert.deepEqual([res.status, JSON.parse(text).code, sent.length, storage.held.get('all'), log], [502, code, 1, 1, [`the API answered ${status}`]], why);
    assert.ok(!text.includes(WORDS) && !text.includes(SECRET), why);
    assert.deepEqual(Object.fromEntries(res.headers), { ...COUNTED, 'content-type': 'application/json' }, why);
  }
  const thrown = setup({ env: { USAGE: { get idFromName() { throw new Error(leak); } } } }), res = await thrown.ask();
  assert.ok(res.status >= 500 && !`${await res.text()}${thrown.log}`.includes(WORDS));
  const inside = setup({ now: () => { throw new Error(leak); } }), failed = await inside.ask();
  const { 'x-your-calls-today': _, ...uncounted } = COUNTED;
  assert.deepEqual([failed.status, Object.fromEntries(failed.headers), (await failed.json()).code, inside.log], [500, { ...uncounted, 'content-type': 'application/json' }, 'failed', ['the Worker failed']]);
});

test('a month that is used up is told apart from any other refusal, with the day the API gives access again', async () => {
  const says = (/** @type {number} */ status, /** @type {string} */ type, /** @type {string} */ message) => () => new Response(JSON.stringify({ type: 'error', error: { type, message } }), { status });
  const own = 'You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.', month = { code: 'limit', whose: 'month', again: '2027-01-01T00:00:00.000Z', error: 'The visitors of this page have used all of this month\'s answers in this chat.' };
  for (const [status, type, message] of /** @type {[number, string, string][]} */ ([
    [400, 'invalid_request_error', own], [400, 'invalid_request_error', own.replace('specified', 'specified workspace')],
    [429, 'rate_limit_error', 'You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization\'s API tier. You will regain access on 2027-01-01 at 00:00 UTC.'],
  ])) {
    const { ask, sent, log } = setup({ reply: says(status, type, message) }), res = await ask();
    assert.deepEqual([res.status, await res.json(), sent.length, log], [429, month, 1, [`the API answered ${status}`]], message);
    assert.deepEqual(Object.fromEntries(res.headers), { ...COUNTED, 'content-type': 'application/json' });
  }
  // The day is the API's own. Where it names none that is one, it is the first of the month after the day of the call.
  for (const [said, when, again] of /** @type {[string, string, string][]} */ ([
    [own.replace('2027-01-01 at 00:00', '2026-07-15 at 06:30'), '2026-07-01T00:00:00.050Z', '2026-07-15T06:30:00.000Z'],
    ['You have reached your specified API usage limits.', '2026-07-31T23:59:59.900Z', '2026-08-01T00:00:00.000Z'],
    [own.replace('01-01', '13-45'), '2026-12-31T12:00:00.000Z', '2027-01-01T00:00:00.000Z'],
  ])) assert.equal((await (await setup({ reply: says(400, 'invalid_request_error', said), now: () => Date.parse(when) }).ask()).json()).again, again, said);
  // A month that ends while the API answers: the month of the call counts.
  let at = Date.parse('2026-12-31T23:59:59.900Z');
  const late = setup({ reply: says(400, 'invalid_request_error', 'You have reached your specified API usage limits.'), now: () => { const was = at; at = Date.parse('2027-01-01T00:00:00.100Z'); return was; } });
  assert.equal((await (await late.ask()).json()).again, '2027-01-01T00:00:00.000Z');
  // The words inside another refusal, and a refusal that only begins alike, are no month.
  for (const [status, type, message] of /** @type {[number, string, string][]} */ ([
    [400, 'invalid_request_error', `messages.0: ${own}`], [400, 'invalid_request_error', `messages.0: The API answered 400: invalid_request_error: ${own}`], [429, 'rate_limit_error', 'You have reached your rate limit.'], [500, 'api_error', own],
  ])) assert.equal((await (await setup({ reply: says(status, type, message) }).ask()).json()).code, 'upstream', message);
});

test('a refused thinking block gives a code and the two numbers that say which', async () => {
  const said = 'Invalid `signature` in `thinking` block. The block is bound to a different conversation.';
  for (const [message, index, block] of /** @type {[string, number, number][]} */ ([[`messages.3.content.1: ${said} ${WORDS}`, 3, 1], [`${said} ${WORDS}`, 0, 0]])) {
    const { ask } = setup({ reply: () => new Response(JSON.stringify({ error: { type: 'invalid_request_error', message } }), { status: 400 }) }), res = await ask();
    assert.deepEqual([res.status, await res.json()], [502, { code: 'bound', index, block, error: 'The API refused earlier reasoning, since the history before it changed.' }]);
  }
});

test('closing the page ends the call to the API', async () => {
  const gone = new AbortController(); let ended = false;
  const { ask, sent, log } = setup({ reply: (init) => new Promise((_, no) => init.signal.addEventListener('abort', () => { ended = true; no(init.signal.reason); })) });
  const res = ask(undefined, { signal: gone.signal });
  for (let i = 0; !sent.length; i++) { assert.ok(i < 2000, 'the model was never called'); await new Promise((ok) => setTimeout(ok, 1)); }
  gone.abort();
  const soon = new Promise((_, no) => { setTimeout(() => no(new Error('the call went on')), 1000).unref(); }); // the connect timeout would end it too, much later
  assert.deepEqual([(await Promise.race([res, soon])).status, ended, sent.length, log], [499, true, 1, []]);
});

/** The workflow without its comments. It is held whole: any line of it could hand a secret to something that should not have it, or deploy another branch's code. */
const WORKFLOW = `name: Public chat
on:
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: public-chat
  cancel-in-progress: false
jobs:
  deploy:
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    timeout-minutes: 10
    environment: cloudflare
    steps:
      - name: Check out main
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
      - name: Set up Node
        uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce
        with:
          node-version: 24
      - name: The three secrets are set
        env:
          HAS_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN != '' }}
          HAS_ACCOUNT: \${{ secrets.CLOUDFLARE_ACCOUNT_ID != '' }}
          HAS_KEY: \${{ secrets.STEMMA_ANTHROPIC_API_KEY != '' }}
        run: |
          if [ "$HAS_TOKEN$HAS_ACCOUNT$HAS_KEY" != truetruetrue ]; then
            echo "::error::Set CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and STEMMA_ANTHROPIC_API_KEY in the environment cloudflare."
            exit 1
          fi
      - name: Test the Worker
        run: node --test test/publicChat.test.js
      - name: Write its instructions and tools
        run: node gateway/public/build.mjs
      - name: Install Wrangler
        working-directory: gateway/public
        run: npm ci --ignore-scripts --no-audit --no-fund
      - name: Deploy the Worker
        working-directory: gateway/public
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
        run: ./node_modules/.bin/wrangler deploy
      - name: Give the Worker its key
        working-directory: gateway/public
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          STEMMA_ANTHROPIC_API_KEY: \${{ secrets.STEMMA_ANTHROPIC_API_KEY }}
        run: printf '%s' "$STEMMA_ANTHROPIC_API_KEY" | ./node_modules/.bin/wrangler secret put STEMMA_ANTHROPIC_API_KEY`;

test('the workflow deploys by hand and from main alone, after the tests, and hands each secret to the steps that need it', () => {
  assert.deepEqual(linesOf('.github/workflows/public-chat.yml'), WORKFLOW.split('\n'));
  // GitHub fills in an expression in a script's comment too, so none may stand in the part left out above.
  const filled = (/** @type {string} */ s) => s.split('${{').length;
  assert.equal(filled(readFileSync(new URL('../.github/workflows/public-chat.yml', import.meta.url), 'utf8')), filled(WORKFLOW));
  // What the text above says, so that nobody changes both without meaning it.
  const steps = WORKFLOW.split(/\n      - (?=name:)/).slice(1), named = (/** @type {RegExp} */ told) => steps.filter((s) => told.test(s)).map((s) => s.match(/^name: (.+)/)?.[1]);
  assert.deepEqual(named(/\$\{\{ *secrets\.\w+ *\}\}/), ['Deploy the Worker', 'Give the Worker its key'], 'the steps that get a value');
  assert.deepEqual(named(new RegExp(`secrets\\.${KEY} *\\}\\}`)), ['Give the Worker its key'], 'the key goes to one step, through a pipe and into no file');
  const lock = JSON.parse(readFileSync(new URL('../gateway/public/package-lock.json', import.meta.url), 'utf8')).packages;
  assert.ok(Object.entries(lock).every(([name, p]) => !name || (/^https:\/\/registry\.npmjs\.org\//.test(p.resolved) && p.integrity)), 'every package has its hash');
  assert.ok([...WORKFLOW.matchAll(/uses: (.+)/g)].every(([, u]) => /@[0-9a-f]{40}$/.test(u)), 'actions are pinned by hash');
});
