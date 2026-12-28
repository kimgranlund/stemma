// Where the local gateway finds the API key, and what it reads of a recorded answer. The one function
// that sends the key is in send.mjs, which nothing of Node is in, so it runs elsewhere too; its names
// are handed on here for those who ask this file.

import { readFileSync } from 'node:fs';

export { ENDPOINT, RETRYABLE, UpstreamError, notOnAKey, open, redact } from './send.mjs';

export const KEY_NAME = 'ANTHROPIC_API_KEY';
export const WORKSPACE_NAME = 'ANTHROPIC_WORKSPACE_ID'; // sent as anthropic-workspace-id; a key not scoped to a workspace needs it
// Fallback names, read after the standard one. A Claude Code cloud environment
// reserves ANTHROPIC_API_KEY for itself and passes it on empty, so a Stemma key
// set there has to live under its own name.
export const ALIASES = {
  [KEY_NAME]: ['STEMMA_ANTHROPIC_API_KEY'],
  [WORKSPACE_NAME]: ['STEMMA_ANTHROPIC_WORKSPACE_ID'],
};
/**
 * One allowed value (the key or the workspace id) from the environment, else
 * from the repo's .env file. Each is looked up under its standard name, then
 * its STEMMA_ alias: environment first for both names, then .env for both.
 * An empty value counts as unset. No other name is read.
 */
export function readKey(envPath, env, name = KEY_NAME) {
  if (name !== KEY_NAME && name !== WORKSPACE_NAME) throw new Error(`the gateway does not read ${name}`);
  const names = [name, ...ALIASES[name]];
  for (const n of names) if (env[n]) return env[n];
  let text;
  try { text = readFileSync(envPath, 'utf8'); } catch { return null; }
  const found = {};
  for (const raw of text.split(/\r?\n/)) {
    let s = raw.trim();
    if (s.startsWith('export ')) s = s.slice(7).trimStart();
    const eq = s.indexOf('=');
    const n = eq < 0 ? null : s.slice(0, eq).trim();
    if (!names.includes(n) || n in found) continue;
    let v = s.slice(eq + 1).trim();
    if (v.length >= 2 && v[0] === v.at(-1) && `'"`.includes(v[0])) v = v.slice(1, -1);
    found[n] = v;
  }
  for (const n of names) if (found[n]) return found[n];
  return null;
}

/**
 * The model that answered a recorded stream (.sse text), from its message_start event, or null.
 * A recording may come from a pull request's tree, so only a plain model id is taken.
 * @param {string} sse
 */
export function recordedModel(sse) {
  for (const line of sse.split('\n')) {
    if (!line.startsWith('data:') || !line.includes('"message_start"')) continue;
    let model;
    try { model = JSON.parse(line.slice(5)).message?.model; } catch { return null; } // a cut recording names no model
    return typeof model === 'string' && /^[\w.:-]{1,80}$/.test(model) ? model : null;
  }
  return null;
}
