import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSampleFont } from '../src/data/sampleFont.js';
import { createSession } from '../src/agent/session.js';
import { createChat, httpTransport } from '../src/agent/chat.js';
import { connectPublicChat, refusalWords, isOver, NO_IMAGES, NO_PICTURE, TOO_LONG } from '../src/agent/publicChat.js';
import { createImageDraft } from '../src/agent/images.js';
import { buildPreview } from '../scripts/build-preview.mjs';
import { checkDrift, TITLE } from '../scripts/public-chat-drift.mjs';
import { build } from '../gateway/public/build.mjs';
import { createWorker, KEY, PATH } from '../gateway/public/worker.mjs';
import { tempDir } from './support/tempDirs.js';

const REPO = new URL('..', import.meta.url).pathname, built = build(), { origin, limits } = built.settings;
const url = `https://chat.example${PATH}`;
/** The Worker's own code behind a fetch, as the page meets it across origins. @param {{ reply?: () => Response | Promise<Response>, over?: string | null, key?: string }} [how] */
function served({ reply = () => sse([{ type: 'text', text: 'Done.' }]), over = null, key = 'test-key' } = {}) {
  /** @type {any[]} */
  const sent = [], asked = /** @type {any[]} */ ([]);
  const worker = createWorker(built, { log: () => {}, now: () => Date.UTC(2026, 11, 28, 9), fetchImpl: /** @type {any} */ (async (/** @type {any} */ _, /** @type {any} */ init) => { sent.push(JSON.parse(init.body)); return reply(); }) });
  const env = { [KEY]: key, USAGE: { idFromName: String, get: () => ({ fetch: async () => Response.json({ over, own: 1 }) }) } };
  const fetchImpl = /** @type {any} */ (async (/** @type {string} */ to, /** @type {any} */ init = {}) => { asked.push(init.body && JSON.parse(init.body)); return worker.fetch(new Request(to, { ...init, headers: { ...init.headers, origin, 'cf-connecting-ip': '203.0.113.7' } }), env); });
  return { sent, asked, fetchImpl };
}
/** @param {any[]} blocks @param {string} [stop] */
function sse(blocks, stop = blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn') {
  /** @type {any[]} */
  const ev = [{ type: 'message_start', message: { id: 'm', role: 'assistant', content: [], model: 'claude-sonnet-5-6', usage: {} } }];
  blocks.forEach((b, index) => {
    const start = b.type === 'text' ? { type: 'text', text: '' } : b.type === 'thinking' ? { type: 'thinking', thinking: '', signature: '' } : { ...b, input: {} };
    ev.push({ type: 'content_block_start', index, content_block: start });
    ev.push({ type: 'content_block_delta', index, delta: b.type === 'text' ? { type: 'text_delta', text: b.text } : b.type === 'thinking' ? { type: 'signature_delta', signature: b.signature } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    ev.push({ type: 'content_block_stop', index });
  });
  ev.push({ type: 'message_delta', delta: { stop_reason: stop }, usage: {} }, { type: 'message_stop' });
  return new Response(ev.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
}
/** A chat of the public page over the Worker. @param {ReturnType<typeof served>} on @param {any} [more] */
function pageChat(on, more = {}) {
  /** @type {any[]} */
  const events = [];
  const chat = createChat({ session: createSession({ font: createSampleFont(), glyph: 'n' }), transport: httpTransport(url, on.fetchImpl, () => ({ model: 'sonnet', effort: 'medium' }), refusalWords), serverLimits: () => limits, onEvent: (e) => events.push(e), ...more });
  return { chat, events, error: () => events.find((e) => e.type === 'error') };
}

test('the public chat answers when the Worker says it is ready, and in no other case', async () => {
  const on = served(), found = await connectPublicChat(url, on);
  assert.deepEqual([found?.url, found?.status.mode, found?.status.model, found?.limits], [url, 'live', 'sonnet', limits]);
  assert.equal(await connectPublicChat(undefined, on), null, 'no address');
  assert.equal(await connectPublicChat(url, served({ key: '' })), null, 'not set up');
  const said = (/** @type {any} */ f) => connectPublicChat(url, { fetchImpl: f, waitMs: 30 });
  assert.equal(await said(async () => { throw new TypeError('away'); }), null);
  assert.equal(await said(async () => new Response('<html>')), null);
  const answer = { ...found?.status };
  assert.ok(await said(async () => Response.json(answer)));
  for (const lacking of [{ mode: 'no-key' }, { choices: undefined }, { limits: undefined }]) assert.equal(await said(async () => Response.json({ ...answer, ...lacking })), null, JSON.stringify(lacking));
  assert.equal(await said((/** @type {any} */ _, /** @type {any} */ { signal }) => new Promise((ok, no) => { signal?.addEventListener('abort', () => no(signal.reason)); setTimeout(() => ok(Response.json(answer)), 500); })), null, 'slow');
});

test('a message is answered through the Worker, with the short name of the model', async () => {
  const on = served(), { chat, events } = pageChat(on);
  assert.equal(await chat.send('hello'), true);
  assert.deepEqual([on.asked[0].model, on.sent[0].model, events.at(-1).type], ['sonnet', 'claude-sonnet-5-6', 'complete']);
});

test('after a change of model the history goes as it was, reasoning included', async () => {
  const on = served({ reply: () => sse([{ type: 'thinking', signature: 's' }, { type: 'text', text: 'Yes.' }]) });
  let model = 'sonnet';
  const { chat } = pageChat(on, { transport: httpTransport(url, on.fetchImpl, () => ({ model, effort: 'medium' }), refusalWords) });
  await chat.send('one');
  model = 'haiku';
  assert.equal(await chat.send('two'), true);
  assert.deepEqual([on.asked[1].model, on.sent[1].model], ['haiku', 'claude-haiku-5-5']);
  assert.deepEqual(on.asked[1].messages[1].content[0], { type: 'thinking', thinking: '', signature: 's' });
});

test('no picture reaches the Worker: not from the box, nor from a tool', async () => {
  const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
  const answers = [() => sse([{ type: 'tool_use', id: 't1', name: 'find', input: {} }]), () => sse([{ type: 'text', text: 'Seen.' }])];
  const on = served({ reply: () => /** @type {any} */ (answers.shift())() });
  const { chat, events } = pageChat(on, { tools: { definitions: () => [], dispatch: async () => ({ isError: false, content: [{ type: 'text', text: 'Width 500' }, picture], cli: 'find' }) } });
  assert.equal(await chat.send('compare'), true, JSON.stringify(events.filter((e) => e.type === 'error')));
  assert.deepEqual(on.asked[1].messages.at(-1).content[0].content, [{ type: 'text', text: 'Width 500' }, { type: 'text', text: NO_PICTURE }]);
  assert.doesNotMatch(JSON.stringify(chat.messages), /base64/);
  await assert.rejects(chat.send('this', { images: [/** @type {any} */ ({ bytes: new Uint8Array(3), mediaType: 'image/png', hash: 'a' })] }), { message: NO_IMAGES });
  const draft = createImageDraft();
  draft.add({ hash: 'a' }); draft.close(NO_IMAGES);
  assert.equal(draft.size, 0);
  assert.throws(() => draft.add({ hash: 'b' }), { message: NO_IMAGES });
});

test('a chat over the Worker\'s size is not sent: a new message is refused, and a request under way stops and is kept', async () => {
  const over = 'é'.repeat(limits.requestBytes / 2);
  assert.deepEqual([isOver([{ role: 'user', content: over }], limits), isOver([{ role: 'user', content: over.slice(100) }], limits)], [true, false], 'bytes, not letters');
  assert.equal(isOver(Array(limits.messages + 1).fill({}), limits), true);
  const on = served(), full = pageChat(on);
  for (let i = 0; i < limits.messages / 2; i++) await full.chat.send('more');
  const calls = on.asked.length;
  assert.equal(await full.chat.send('one more'), false);
  assert.deepEqual([full.error().code, full.error().message, full.chat.kept, on.asked.length], ['size', TOO_LONG, false, calls]);

  const long = served({ reply: () => sse([{ type: 'tool_use', id: 't', name: 'find', input: {} }]) });
  const mid = pageChat(long, { tools: { definitions: () => [], dispatch: async () => ({ isError: false, content: 'x'.repeat(19_000), cli: 'find' }) } });
  assert.equal(await mid.chat.send('go'), false);
  assert.deepEqual([mid.chat.kept, long.asked.length], [true, 5]);
  assert.match(mid.error().message, /^Stopped: this chat has grown too long to go on\. No edits were applied\.$/);
});

test('a limit is told with the hour, in the words for one visitor or for all', async () => {
  const day = pageChat(served({ over: 'day' }));
  assert.equal(await day.chat.send('hello'), false);
  assert.equal(day.error().code, 'limit');
  assert.match(day.error().message, /^The chat has reached its limit for today, for all visitors\. It is back at .*\d.*\. Your message is kept/);
  const at = (/** @type {Date} */ d) => d.toISOString().slice(11, 16), again = '2026-12-29T00:00:00.000Z';
  assert.equal(refusalWords({ code: 'limit', whose: 'visitor', again }, at), 'You have used today’s questions here. The chat is back at 00:00. Your message is kept, and drawing and commands still work.');
  assert.equal(refusalWords({ code: 'limit', whose: 'day', again }, at), 'The chat has reached its limit for today, for all visitors. It is back at 00:00. Your message is kept, and drawing and commands still work.');
  assert.deepEqual([refusalWords({ code: 'upstream' }), refusalWords(null), refusalWords({ code: 'limit', again: 'soon' })], [undefined, undefined, undefined]);
});

test('reasoning the API refuses is dropped from the block it names, and the question asked once more', async () => {
  const bound = () => new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.' } }), { status: 400 });
  const thought = () => sse([{ type: 'thinking', signature: 's' }, { type: 'text', text: 'Yes.' }]);
  const answers = [thought, bound, thought], on = served({ reply: () => /** @type {any} */ (answers.shift() ?? bound)() }), { chat, error } = pageChat(on);
  await chat.send('one');
  assert.equal(await chat.send('two'), true, JSON.stringify([error(), on.asked.at(-1)]));
  assert.deepEqual(on.asked.map((b) => JSON.stringify(b.messages).split('"thinking"').length > 1), [false, true, false]);
  assert.equal(await chat.send('three'), false, 'refused twice in one request');
  assert.deepEqual([on.asked.length, error().code], [5, 'bound']);
});

test('only main\'s page gets the chat\'s address', async () => {
  const out = await tempDir('stemma-out-'), page = { src: REPO, out, scope: 'main', chat: url };
  assert.equal((await buildPreview(page)).manifest.chat, url);
  assert.equal(Object.hasOwn((await buildPreview({ ...page, out: await tempDir('stemma-out-'), chat: '' })).manifest, 'chat'), false);
  await assert.rejects(buildPreview({ ...page, scope: 'pr-7' }), /Only the page of main/);
  await assert.rejects(buildPreview({ ...page, chat: 'http://chat.example/v1/messages' }), /must be https/);
  const yml = readFileSync(join(REPO, '.github/workflows/previews.yml'), 'utf8');
  assert.deepEqual(yml.match(/--ref \S+ --sha "\$\w+"(?: --chat \S+)?/g), ['--ref main --sha "$main_sha" --chat "$PUBLIC_CHAT_URL"', '--ref "$ref" --sha "$sha"']);
});

test('a Worker older than main opens one issue, and none while one is open or when both are the same', async () => {
  /** @param {string} view @param {any[]} issues */
  const run = async (view, issues) => {
    const calls = /** @type {any[]} */ ([]);
    const fetchImpl = /** @type {any} */ (async (/** @type {string} */ to, /** @type {any} */ init) => {
      if (to === url) { assert.equal(init.headers.origin, origin); return Response.json({ view }); }
      calls.push([init.method, to.replace(/^.*issues/, '')]);
      return Response.json(init.method === 'POST' ? { number: 9 } : issues);
    });
    return [await checkDrift({ url, repo: 'o/r', token: 't', fetchImpl }), calls.map((c) => c[0])];
  };
  assert.deepEqual(await run(built.view, []), [`The Worker runs what main has (${built.view}).`, []]);
  assert.deepEqual(await run('old', [{ number: 3, title: 'Another' }]), [`The Worker runs old, main has ${built.view}; opened issue #9.`, ['GET', 'POST']]);
  assert.deepEqual(await run('old', [{ number: 4, title: TITLE }]), [`The Worker runs old, main has ${built.view}; issue #4 says so already.`, ['GET']]);
  await assert.rejects(run('', []), /did not say what it runs/);
});
