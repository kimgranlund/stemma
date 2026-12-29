#!/usr/bin/env node
// Writes the product's own texts where people and search engines read them, from src/ui/product.json, the one place they are
// changed. So far: the head of index.html, and the picture a shared link shows, which scripts/make-share-card.cjs draws.
//
//   node scripts/build-texts.mjs          write them
//   node scripts/build-texts.mjs --check  fail where one differs from the source (npm run validate)

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CARD, SIZE, cardProblem } from './share-card.mjs';

/** @typedef {{ title: string, description: string, chatRecorded: string, chatLive: string, site: string, card: { line: string, alt: string } }} Product */

const START = '<!-- The product\'s texts: change src/ui/product.json, then run node scripts/build-texts.mjs -->', END = '<!-- /texts -->';
const esc = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** The main page's title, description and share card. live: the chat answers, where it otherwise plays a recording. @param {Product} p @param {{ live?: boolean }} [opts] */
export function pageTexts(p, { live = false } = {}) {
  const description = `${p.description} ${live ? p.chatLive : p.chatRecorded}`;
  const og = { type: 'website', url: p.site, title: p.title, description, image: `${p.site}${CARD}`, 'image:width': String(SIZE.width), 'image:height': String(SIZE.height), 'image:alt': p.card.alt };
  return [START, `<title>${esc(p.title)}</title>`, `<meta name="description" content="${esc(description)}">`,
    ...Object.entries(og).map(([k, v]) => `<meta property="og:${k}" content="${esc(v)}">`), '<meta name="twitter:card" content="summary_large_image">', END].join('\n');
}

/** A page with those texts in place of the ones it has. @param {string} html @param {Product} p @param {{ live?: boolean }} [opts] */
export function withTexts(html, p, opts) {
  const start = html.indexOf(START), end = html.indexOf(END);
  if (start < 0 || end < start) throw new Error(`index.html has no place for the texts: a line "${START}" and a line "${END}"`);
  return html.slice(0, start) + pageTexts(p, opts) + html.slice(end + END.length);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url), at = (/** @type {string} */ p) => new URL(p, root), check = process.argv.includes('--check');
  const product = JSON.parse(readFileSync(at('src/ui/product.json'), 'utf8')), html = readFileSync(at('index.html'), 'utf8'), next = withTexts(html, product);
  const problems = [cardProblem(existsSync(at(CARD)) ? readFileSync(at(CARD)) : null, product)];
  if (next !== html) { if (check) problems.push('index.html differs from src/ui/product.json: run node scripts/build-texts.mjs'); else writeFileSync(at('index.html'), next); }
  const found = problems.filter((p) => p !== null);
  if (found.length) { console.error(found.join('\n')); process.exitCode = 1; } else console.log('texts: the main page and its share card are those of src/ui/product.json');
}
