// The server of the public page's chat: a Cloudflare Worker that holds the API key, which a public page cannot.
//
//   GET  /v1/messages                                { mode: 'live' | 'no-key', model, effort, choices, limits, view }
//   POST /v1/messages { messages, model?, effort? }  one model call, answered with the API's own event stream
//
// The origin check stops other sites in a browser and no script, which can send any origin. So the limits bound what a
// call can cost, and how many there are in a day unless the settings say "none". Each call is counted before it is made,
// and a missing key, limit or count refuses it.
// Nothing here uses Node. Design: docs/design/model-gateway.md, "The public chat".

import { open, UpstreamError } from '../send.mjs';
import { checkMessages, requestBody } from '../requestCheck.mjs';
import { boundBlock } from '../../src/agent/history.js';

export const PATH = '/v1/messages';
export const KEY = 'STEMMA_ANTHROPIC_API_KEY';
/**
 * How the API begins its answer when a month's spend is used up: a 400 for a limit set on the organization or the workspace, a 429 for the
 * account's own. Both say when access resumes, the account's on the first of the next month at 00:00 UTC (platform.claude.com/docs/en/api/rate-limits,
 * checked 30 December 2026; the 400 has no code to read, so its documented first words are read).
 */
const MONTH_USED = /^The API answered (?:400: invalid_request_error|429: rate_limit_error): You have reached your (?:specified )?(?:workspace )?API usage limits\b/;
/** When the API says that access resumes, or else the first of the month after this day. @param {string} said @param {string} day */
function monthAgain(said, day) {
  const told = /\bregain access on (\d{4}-\d\d-\d\d) at (\d\d:\d\d) UTC\b/.exec(said), at = new Date(told ? `${told[1]}T${told[2]}:00Z` : NaN);
  return (Number.isNaN(at.getTime()) ? new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)))) : at).toISOString();
}
/** The limits of a day. Each may be the word "none", so that a limit is off only where the settings say so. */
const DAILY = ['callsPerDay', 'callsPerVisitor'];
const LIMITS = [...DAILY, 'requestBytes', 'messages', 'messageChars', 'answerTokens'];

/**
 * What build.mjs writes: this folder's config.json, the part of the gateway's config a call needs with the instructions in it, the tools, and a hash of all that and of the Worker's files.
 * @typedef {{ settings: any, gateway: any, tools: any[], view: string }} Built
 */

/** @param {any} o */
const plain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
/** @param {any} o @param {string[]} keys */
const only = (o, keys) => Object.keys(o).every((k) => keys.includes(k));

/**
 * Whether o is a list of web origins, each as a browser sends it: scheme, host and maybe a port, with no path and no slash at the end
 * (developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Origin). `URL.canParse` comes with the Worker's compatibility date, any after
 * 2022-10-31 (developers.cloudflare.com/workers/configuration/compatibility-flags). Both checked 30 December 2026. @param {any} o
 */
const isOrigins = (o) => Array.isArray(o) && o.length > 0 && o.every((a) => typeof a === 'string' && /^https?:[^*]+$/.test(a) && URL.canParse(a) && new URL(a).origin === a);

/** Whether the settings are whole. One that is missing, misspelt or no whole number above 0 makes the Worker refuse every call; a limit of a day may be "none". @param {any} s @param {any} gateway */
export function settingsHold(s, gateway) {
  if (!plain(s) || !only(s, ['origins', 'models', 'efforts', 'effort', 'limits']) || !isOrigins(s.origins)) return false;
  if (!plain(s.models) || !Object.keys(s.models).length || !Object.values(s.models).every((id) => gateway?.choices?.models?.some((/** @type {any} */ m) => m.id === id))) return false;
  if (!Array.isArray(s.efforts) || !s.efforts.every((/** @type {any} */ e) => gateway.choices.efforts.includes(e)) || !s.efforts.includes(s.effort)) return false;
  return plain(s.limits) && only(s.limits, LIMITS) && LIMITS.every((k) => (Number.isSafeInteger(s.limits[k]) && s.limits[k] > 0) || (DAILY.includes(k) && s.limits[k] === 'none'));
}

/** @param {any} b */
const isText = (b) => b.type === 'text' && typeof b.text === 'string' && only(b, ['type', 'text']);
/** The blocks the page sends back, with every key it sends for them: no picture, no cache mark and nothing the API may learn later. @type {Record<string, (b: any) => boolean>} */
const BLOCKS = {
  user: (b) => isText(b)
    || (b.type === 'tool_result' && typeof b.tool_use_id === 'string' && (b.is_error === undefined || typeof b.is_error === 'boolean') && only(b, ['type', 'tool_use_id', 'content', 'is_error'])
      && (typeof b.content === 'string' || (Array.isArray(b.content) && b.content.every((/** @type {any} */ c) => plain(c) && isText(c))))),
  assistant: (b) => isText(b)
    || (b.type === 'thinking' && typeof b.thinking === 'string' && typeof b.signature === 'string' && only(b, ['type', 'thinking', 'signature']))
    || (b.type === 'redacted_thinking' && typeof b.data === 'string' && only(b, ['type', 'data']))
    || (b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string' && plain(b.input) && only(b, ['type', 'id', 'name', 'input', 'caller'])
      && (b.caller === undefined || (plain(b.caller) && b.caller.type === 'direct' && only(b.caller, ['type'])))),
};

/** What is wrong with a request, in words of our own that hold none of the visitor's, or null. @param {any} body @param {any} settings */
export function faultIn(body, settings) {
  if (!plain(body) || !only(body, ['messages', 'model', 'effort'])) return 'The page sends only messages, a model and an effort.';
  if (body.model !== undefined && !(typeof body.model === 'string' && Object.hasOwn(settings.models, body.model))) return `The model must be one of ${Object.keys(settings.models).join(', ')}.`;
  if (body.effort !== undefined && !settings.efforts.includes(body.effort)) return `The effort must be one of ${settings.efforts.join(', ')}.`;
  if (!Array.isArray(body.messages)) return 'messages must be a non-empty list';
  for (const m of body.messages) {
    if (!plain(m) || typeof m.role !== 'string' || !Object.hasOwn(BLOCKS, m.role) || !only(m, ['role', 'content'])) return 'A message holds a role, user or assistant, and its content.';
    if (typeof m.content !== 'string' && !(Array.isArray(m.content) && m.content.every((/** @type {any} */ b) => plain(b) && BLOCKS[m.role](b)))) return 'A message holds text, tool calls and their results, and the model\'s own reasoning.';
  }
  const { messages, messageChars, requestBytes } = settings.limits;
  return checkMessages(body.messages, { maxMessages: messages, maxMessageChars: messageChars, maxImages: 0, maxToolImages: 0, maxImageBase64Chars: 0, maxTextBytes: requestBytes });
}

/** The part of an address that counts as one visitor: all of an IPv4 one, the first half of an IPv6 one, since a home holds a whole /64. @param {string} ip */
export function visitorPart(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::'), a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return all.slice(0, 4).map((h) => h.replace(/^0+(?=.)/, '')).join(':');
}

/** A visitor's name in the count: the address hashed with the key, so the count holds no address and none can be worked back from it. @param {string} ip @param {string} secret */
async function visitorName(ip, secret) {
  const enc = new TextEncoder(), key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`visitor:${visitorPart(ip)}`)))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The body as text, or null once it is over the limit, before the rest is read. @param {Request} request @param {number} maxBytes */
async function textOf(request, maxBytes) {
  if (!request.body) return '';
  const reader = request.body.getReader(), decoder = new TextDecoder();
  let text = '';
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) { reader.cancel().catch(() => {}); return null; }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * The Worker. A test hands it a stand-in for the API and a clock; the deployed one has neither from its settings.
 * @param {Built} built
 * @param {{ fetchImpl?: typeof fetch, now?: () => number, log?: (line: string) => void }} [parts]
 */
export function createWorker({ settings, gateway, tools, view }, { fetchImpl = (...a) => fetch(...a), now = Date.now, log = (line) => console.error(line) } = {}) {
  const whole = settingsHold(settings, gateway);

  /** @param {Request} request @param {any} env @param {Record<string, string>} cors */
  async function answer(request, env, cors) {
    /** @param {number} status @param {any} body */
    const say = (status, body) => Response.json(body, { status, headers: { 'cache-control': 'no-store', ...cors } });
    if (new URL(request.url).pathname !== PATH) return say(404, { error: 'Not found.' });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
    const key = env?.[KEY], ready = whole && typeof key === 'string' && key !== '' && Boolean(env.USAGE);
    if (request.method === 'GET') {
      if (!ready) return say(503, { mode: 'no-key', view });
      const labels = Object.entries(settings.models).map(([id, model]) => ({ id, label: gateway.choices.models.find((/** @type {any} */ m) => m.id === model).label }));
      return say(200, { mode: 'live', model: labels[0].id, effort: settings.effort, choices: { models: labels, efforts: settings.efforts }, limits: settings.limits, view });
    }
    if (request.method !== 'POST') return say(405, { error: 'Use GET or POST.' });
    if (!ready) return say(503, { code: 'setup', error: 'The chat is not set up.' });

    const { limits } = settings;
    const text = await textOf(request, limits.requestBytes);
    if (text === null) return say(413, { code: 'size', error: `This chat has grown past ${limits.requestBytes / 1024} KB. Start a new one.` });
    let body;
    try { body = JSON.parse(text); } catch { return say(400, { error: 'The body is not JSON.' }); }
    const fault = faultIn(body, settings);
    if (fault) return say(fault.startsWith('This chat') ? 409 : 400, { ...(fault.startsWith('This chat') ? { code: 'size' } : {}), error: fault });
    const ip = request.headers.get('cf-connecting-ip');
    if (!ip) return say(503, { code: 'count', error: 'This request could not be counted, so it was not sent.' });

    const day = new Date(now()).toISOString().slice(0, 10);
    let count;
    try {
      const res = await env.USAGE.get(env.USAGE.idFromName('all')).fetch('https://usage/', { method: 'POST', body: JSON.stringify({ day, visitor: await visitorName(ip, key), perVisitor: limits.callsPerVisitor, perDay: limits.callsPerDay }) });
      count = await res.json();
      if (!res.ok || !Number.isSafeInteger(count?.own) || !/^\d{4}-\d\d-\d\d$/.test(count.day) || ![null, 'visitor', 'day'].includes(count.over)) throw new Error('no count');
    } catch {
      log('the count failed');
      return say(503, { code: 'count', error: 'This request could not be counted, so it was not sent.' });
    }
    if (count.over) {
      const again = new Date(Date.parse(`${count.day}T00:00:00Z`) + 86_400_000).toISOString();
      return say(429, { code: 'limit', whose: count.over, again, error: `${count.over === 'visitor' ? 'You have used' : 'The visitors of this page have used'} all of today's answers in this chat.` });
    }
    // The visitor's own count, to see by hand that it is right. No page reads it, and the day's total is told to nobody.
    const counted = { 'x-your-calls-today': String(count.own) };

    // No fallbacks, whoever set them: another model would be asked again, at its own price.
    const { fallbacks, ...call } = requestBody({ ...gateway, request: { ...gateway.request, max_tokens: limits.answerTokens } }, {
      model: settings.models[body.model ?? Object.keys(settings.models)[0]], effort: body.effort ?? settings.effort, tools, messages: body.messages,
    });
    try {
      // No retry: a call that was counted is one call.
      const res = await open(call, key, { version: gateway.anthropicVersion, betas: gateway.betas, retries: 0, connectTimeoutMs: gateway.connectTimeoutMs, signal: request.signal, fetchImpl });
      return new Response(res.body, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', ...counted, ...cors } });
    } catch (err) {
      // The API's own words can hold the visitor's, so only the status is logged, and only which block to drop or when access resumes is told.
      const status = err instanceof UpstreamError ? err.status : null, bound = boundBlock(err);
      const headers = { 'cache-control': 'no-store', ...counted, ...cors };
      if (request.signal?.aborted) return new Response(null, { status: 499, headers });
      log(`the API answered ${status ?? 'nothing'}`);
      if (err instanceof UpstreamError && MONTH_USED.test(err.message)) {
        return Response.json({ code: 'limit', whose: 'month', again: monthAgain(err.message, day), error: 'The visitors of this page have used all of this month\'s answers in this chat.' }, { status: 429, headers });
      }
      if (bound) return Response.json({ code: 'bound', ...bound, error: 'The API refused earlier reasoning, since the history before it changed.' }, { status: 502, headers });
      return Response.json({ code: 'upstream', error: status === 429 || status === 529 ? 'The model is busy. Try again in a minute.' : 'The model could not answer.' }, { status: 502, headers });
    }
  }

  return {
    /** @param {Request} request @param {any} env */
    async fetch(request, env) {
      const origin = request.headers.get('origin');
      if (!origin || !isOrigins(settings?.origins) || !settings.origins.includes(origin)) return Response.json({ error: 'This page may not use the chat.' }, { status: 403, headers: { 'cache-control': 'no-store', vary: 'origin' } });
      const cors = { 'access-control-allow-origin': origin, vary: 'origin' };
      try { return await answer(request, env, cors); } catch {
        log('the Worker failed'); // never the error's own words, which can hold the visitor's
        return Response.json({ code: 'failed', error: 'The chat failed.' }, { status: 500, headers: { 'cache-control': 'no-store', ...cors } });
      }
    },
  };
}
