// The content security policy of a page: it runs the scripts it ships with and no other, so a value that was not escaped shows
// as odd text and runs nothing (#1323; docs/design/model-gateway.md, "What a page may run"). It stands in the page itself, since
// GitHub Pages sends no header of ours. scripts/build-texts.mjs writes it and validate compares it; scripts/build-preview.mjs
// adds the public chat's address. A worker takes the policy of its own file's response, which has none: the WOFF2
// encoder, which makes code from text, runs only there.
// Exports: `withPolicy`, `policyOf`.
import { createHash } from 'node:crypto';

const META = /[ \t]*<meta http-equiv="Content-Security-Policy"[^>]*>\n/g;
const CHARSET = /^([ \t]*)<meta charset[^>]*>\n/im;

/** The policy of a page, with the hash of each script written in it. connect: an address the page may call besides its own. @param {string} html @param {{ connect?: string }} [opts] */
export function policyOf(html, { connect } = {}) {
  const own = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  return Object.entries({
    'default-src': ["'self'"],
    'script-src': ["'self'", ...own],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'blob:', 'data:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", 'blob:', 'data:', ...(connect ? [new URL(connect).origin] : [])],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  }).map(([name, from]) => `${name} ${from.join(' ')}`).join('; ');
}

/** A page with its policy, before anything it loads. @param {string} html @param {{ connect?: string }} [opts] */
export function withPolicy(html, opts) {
  const bare = html.replace(META, '');
  if (!CHARSET.test(bare)) throw new Error('The page has no <meta charset> line to put its policy after.');
  return bare.replace(CHARSET, (line, indent) => `${line}${indent}<meta http-equiv="Content-Security-Policy" content="${policyOf(bare, opts)}">\n`);
}
