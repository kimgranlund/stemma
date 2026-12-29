// The one client for the Messages API: the runtime's own fetch, raw HTTP, no SDK (the repo takes no
// runtime dependencies without Kim's approval). It uses nothing of Node, so a Worker can run it too.
// Ported from the stemma-prototype gateway (editor/upstream.py).
//
// - The endpoint is pinned here. Only tests pass another one, as an argument.
// - Redirects are never followed (redirect: 'manual'), so the key only goes to the pinned host.
// - Retries happen only before the first byte reaches the page; a retry mid-stream would repeat output.
// - Error text is redacted: the key and the workspace id never reach the page or a log.

export const ENDPOINT = 'https://api.anthropic.com/v1/messages';
/** Kim, 23 December 2026: never on a paid run, not as the model, a judge or a fallback. A judge is a model of its own request, or one a tool of this one names. */
const NOT_ON_A_KEY = /fable/i;

/**
 * The model of a request that may not run on an API key: any `model` in what is sent, or a name in `fallbacks`. What people
 * and models write (messages, system) is not looked at.
 * @param {any} body the plain data that is sent, as JSON.parse gives it @returns {string | null}
 */
export function notOnAKey(body) {
  const { messages: _m, system: _s, ...sent } = body;
  /** @type {any[]} */
  const named = [sent.fallbacks].flat();
  JSON.stringify(sent, (key, value) => { if (key === 'model') named.push(value); return value; });
  return named.find((m) => typeof m === 'string' && NOT_ON_A_KEY.test(m)) ?? null;
}

export const RETRYABLE = new Set([408, 429, 500, 502, 503, 504, 529]);

export class UpstreamError extends Error {
  constructor(message, { status = null, retryable = false } = {}) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.retryable = retryable;
  }
}

export function redact(text, secrets) {
  let out = String(text);
  for (const s of secrets) if (s) out = out.split(s).join('[redacted]');
  return out;
}

function errorText(status, payload, secrets) {
  if (status === 401) return 'The API refused the key (401). Check ANTHROPIC_API_KEY (or STEMMA_ANTHROPIC_API_KEY).';
  let text;
  try {
    const err = JSON.parse(payload).error ?? {};
    text = `${err.type ?? 'error'}: ${err.message ?? ''}`;
  } catch {
    text = payload.slice(0, 300);
  }
  return redact(text, secrets);
}

/**
 * Open one streamed request. Resolves to the 200 Response once headers arrive;
 * its body is the raw event stream. Retries retryable statuses and network
 * errors with backoff before that point. Throws UpstreamError with a message
 * that is safe to show. A request that names Fable is refused before the key is used.
 */
export async function open(body, key, {
  version, betas = [], workspace = null, endpoint = ENDPOINT, retries = 2,
  connectTimeoutMs = 30000, signal, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), fetchImpl = globalThis.fetch,
} = {}) {
  const payload = JSON.stringify(body), never = notOnAKey(JSON.parse(payload)); // the very text that is sent, whatever the body was made of
  if (never) throw new UpstreamError(`${never} never runs on an API key (Kim, 23 December 2026; docs/design/model-gateway.md); pick another model. Nothing was sent.`);
  const headers = {
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'x-api-key': key,
    'anthropic-version': version,
  };
  if (betas.length) headers['anthropic-beta'] = betas.join(',');
  if (workspace) headers['anthropic-workspace-id'] = workspace;
  const secrets = [key, workspace];
  for (let attempt = 0; ; attempt++) {
    let failure;
    // The connect timeout covers the wait for headers only; it is cleared before the body streams.
    const connect = new AbortController();
    const timer = setTimeout(() => connect.abort(new Error(`no answer within ${connectTimeoutMs / 1000} s`)), connectTimeoutMs);
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST', headers, body: payload, redirect: 'manual',
        signal: signal ? AbortSignal.any([signal, connect.signal]) : connect.signal,
      }).finally(() => clearTimeout(timer));
      if (res.status >= 300 && res.status < 400) {
        throw new UpstreamError(`The API answered with a redirect (${res.status}); the gateway does not follow redirects.`, { status: res.status });
      }
      if (res.status === 200) return res;
      const text = errorText(res.status, await res.text(), secrets);
      failure = new UpstreamError(`The API answered ${res.status}: ${text}`, { status: res.status, retryable: RETRYABLE.has(res.status) });
    } catch (err) {
      if (err instanceof UpstreamError) throw err;
      if (signal?.aborted) throw err;
      failure = new UpstreamError(`Could not reach the API: ${redact(err?.cause?.message ?? err?.message ?? err, secrets)}`, { retryable: true });
    }
    if (!failure.retryable || attempt >= retries) throw failure;
    await sleep(Math.min(8000, 500 * 2 ** attempt));
  }
}
