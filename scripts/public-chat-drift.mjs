#!/usr/bin/env node
// Says when the public chat's Worker is older than main: the page is published on every push to main and the Worker by
// hand. Compares the hash of its instructions, tools and files with the one the Worker gives, and when they differ opens
// one issue, unless it is open already. Run by .github/workflows/previews.yml after a push to main.
//
//   PUBLIC_CHAT_URL=https://HOST/v1/messages REPO=owner/name GH_TOKEN=… node scripts/public-chat-drift.mjs
//
// Design: docs/design/model-gateway.md, "The public chat".

import { fileURLToPath } from 'node:url';
import { build } from '../gateway/public/build.mjs';

export const TITLE = 'The public chat runs an older version than main';

/**
 * @param {{ url: string, repo: string, token: string, fetchImpl?: typeof fetch, built?: { view: string, settings: { origins: string[] } } }} o
 * @returns {Promise<string>} what was found and done, in a line
 */
export async function checkDrift({ url, repo, token, fetchImpl = globalThis.fetch, built = build() }) {
  const res = await fetchImpl(url, { headers: { origin: built.settings.origins[0] }, signal: AbortSignal.timeout(10_000) });
  const { view } = await res.json();
  if (!/^[0-9a-f]{12}$/.test(String(view))) throw new Error(`The Worker answered ${res.status} and did not say what it runs.`);
  if (view === built.view) return `The Worker runs what main has (${view}).`;
  /** @param {string} path @param {object} [body] */
  const github = async (path, body) => {
    const r = await fetchImpl(`https://api.github.com/repos/${repo}/issues${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
    return r.json();
  };
  // The bot's login as GitHub gives it for an issue a workflow opened (seen on github.com, 28 December 2026).
  const open = (await github('?state=open&creator=github-actions%5Bbot%5D&per_page=100')).find((/** @type {any} */ i) => i.title === TITLE && !i.pull_request);
  if (open) return `The Worker runs ${view}, main has ${built.view}; issue #${open.number} says so already.`;
  const made = await github('', { title: TITLE, body: `The Worker runs \`${view}\` and main has \`${built.view}\`, so the agent on the public page works with older instructions or tools than the page.\n\nTo mend it, start the workflow **Public chat** from main and close this issue.` });
  return `The Worker runs ${view}, main has ${built.view}; opened issue #${made.number}.`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PUBLIC_CHAT_URL: url, REPO: repo, GH_TOKEN: token } = process.env;
  if (!url || !repo || !token) { console.error('Set PUBLIC_CHAT_URL, REPO and GH_TOKEN.'); process.exit(2); }
  console.log(await checkDrift({ url, repo, token }));
}
