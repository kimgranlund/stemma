// Writes built.mjs, which the Worker carries: its settings, the instructions, the tools and the part of the gateway's
// config that a call needs. Run when the Worker is deployed; the file is not committed, so no copy goes stale.
//
//   node gateway/public/build.mjs          write gateway/public/built.mjs
//   node gateway/public/build.mjs --view   print the hash that GET /v1/messages gives as view, and write nothing

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { registry } from '../../src/kernel/index.js';
import { createModelTools } from '../../src/tools/modelTools.js';
import { loadConfig } from '../gateway.mjs';
import { settingsHold } from './worker.mjs';

const at = (/** @type {string} */ path) => new URL(path, import.meta.url);
/** The files Wrangler joins, whose change needs a deploy as much as the instructions' does. */
export const FILES = ['config.json', 'entry.mjs', 'usage.mjs', 'worker.mjs', 'wrangler.toml', '../send.mjs', '../requestCheck.mjs', '../../src/agent/history.js'];

/** @returns {import('./worker.mjs').Built} */
export function build() {
  const cfg = loadConfig(), settings = JSON.parse(readFileSync(at('config.json'), 'utf8'));
  if (!settingsHold(settings, cfg)) throw new Error('gateway/public/config.json: a setting is missing, misspelt or no whole number above 0, names a model or an effort that gateway/config.json does not, or holds an address that is no plain origin');
  const ids = Object.values(settings.models);
  // Without the beta for fallbacks, which the Worker takes out of every call.
  const gateway = {
    anthropicVersion: cfg.anthropicVersion, betas: cfg.betas.filter((/** @type {string} */ b) => !b.startsWith('server-side-fallback-')), request: cfg.request, system: cfg.system,
    choices: { models: cfg.choices.models.filter((/** @type {any} */ m) => ids.includes(m.id)), efforts: cfg.choices.efforts }, connectTimeoutMs: cfg.limits.connectTimeoutMs,
  };
  const tools = createModelTools(registry).definitions(), hash = createHash('sha256').update(JSON.stringify({ settings, gateway, tools }));
  for (const f of FILES) hash.update(`\n\0${f}\n`).update(readFileSync(at(f)));
  return { settings, gateway, tools, view: hash.digest('hex').slice(0, 12) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const built = build();
  if (process.argv.includes('--view')) console.log(built.view);
  else {
    writeFileSync(at('built.mjs'), `// Written by gateway/public/build.mjs. Never edited by hand.\nexport default ${JSON.stringify(built)};\n`);
    console.log(`gateway/public/built.mjs: ${built.tools.length} tools, view ${built.view}`);
  }
}
