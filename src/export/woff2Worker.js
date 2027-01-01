// The WOFF2 encoder in a worker of its own, for the page (woff2.js, aside). The encoder makes code from text, which the page's
// policy refuses (docs/design/model-gateway.md, "What a page may run").
//   { id, act: 'start' | 'pack' | 'unpack', bytes } -> { id, bytes } or { id, error }, a message
import { packWoff2, startWoff2, unpackWoff2 } from './woff2.js';

const scope = /** @type {{ onmessage: unknown, postMessage: (data: unknown) => void }} */ (/** @type {unknown} */ (globalThis));
const acts = { start: async () => { await startWoff2(); }, pack: packWoff2, unpack: unpackWoff2 };

scope.onmessage = async (/** @type {{ data: { id: number, act: keyof typeof acts, bytes: Uint8Array } }} */ { data: { id, act, bytes } }) => {
  try { scope.postMessage({ id, bytes: await acts[act](bytes) }); } catch (err) { scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) }); }
};
