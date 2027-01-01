#!/usr/bin/env node
// Writes the product's own texts where people and search engines read them, from src/ui/product.json, the one place they are
// changed: the head of index.html, the picture a shared link shows, which scripts/make-share-card.cjs draws, and the sentences
// that stand among others' words (PLACES), which are compared and put in by hand. The copies of the logo are made here too, from
// design-system/identity.js: the tab's icon, the File menu's and the mark on about.html. Each published page gets its policy here
// as well (scripts/page-policy.mjs).
//
//   node scripts/build-texts.mjs          write the head of index.html and the copies of the logo
//   node scripts/build-texts.mjs --check  fail where one differs from the source (npm run validate)

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ink, mark, paper } from '../design-system/identity.js';
import { withPolicy } from './page-policy.mjs';
import { CARD, SIZE, cardProblem, esc } from './share-card.mjs';

/** @typedef {{ title: string, description: string }} Head */
/** @typedef {{ site: string, page: Head & { chatRecorded: string, chatLive: string }, card: { line: string, alt: string }, about: Head, guide: Head, pictures: Record<string, string>,
 *   intent: string, storage: string, package: string, license: string }} Product */

const START = '<!-- The product\'s texts: change src/ui/product.json, then run node scripts/build-texts.mjs -->', END = '<!-- /texts -->';

/** The main page's title, description, address and share card. live: the chat answers, where it otherwise plays a recording. @param {Product} p @param {{ live?: boolean }} [opts] */
export function pageTexts(p, { live = false } = {}) {
  const { title, chatRecorded, chatLive } = p.page, description = `${p.page.description} ${live ? chatLive : chatRecorded}`;
  const og = { type: 'website', url: p.site, title, description, image: `${p.site}${CARD}`, 'image:width': String(SIZE.width), 'image:height': String(SIZE.height), 'image:alt': p.card.alt };
  return [START, `<title>${esc(title)}</title>`, `<meta name="description" content="${esc(description)}">`, `<link rel="canonical" href="${esc(p.site)}">`,
    ...Object.entries(og).map(([k, v]) => `<meta property="og:${k}" content="${esc(v)}">`), '<meta name="twitter:card" content="summary_large_image">', END].join('\n');
}

/** A page with those texts in place of the ones it has. @param {string} html @param {Product} p @param {{ live?: boolean }} [opts] */
export function withTexts(html, p, opts) {
  const start = html.indexOf(START), end = html.indexOf(END);
  if (start < 0 || end < start) throw new Error(`index.html has no place for the texts: a line "${START}" and a line "${END}"`);
  return html.slice(0, start) + pageTexts(p, opts) + html.slice(end + END.length);
}

const MARK = '<!-- mark -->', MARK_END = '<!-- /mark -->';
/** about.html with the mark in its header, in the page's own ink and ground so it follows the theme; the name stands beside it, so it is hidden from a screen reader. @param {string} html */
export function withMark(html) {
  const start = html.indexOf(MARK), end = html.indexOf(MARK_END);
  if (start < 0 || end < start) throw new Error(`about.html has no place for the mark: "${MARK}" and "${MARK_END}"`);
  const art = mark(false, 'poster', 32).replace(/role="img" aria-label="[^"]*"/, 'aria-hidden="true"').replaceAll(ink, 'var(--ink)').replaceAll(paper, 'var(--panel)');
  return html.slice(0, start) + MARK + art + html.slice(end);
}

/** The files written whole or in part from a source, by what each should hold. @type {Record<string, { from: string, make: (now: string, p: Product) => string }>} */
export const MADE = {
  'index.html': { from: 'src/ui/product.json or scripts/page-policy.mjs', make: (now, p) => withPolicy(withTexts(now, p)) },
  ...Object.fromEntries(['index', 'editors', 'key-sample'].map((name) => [`design-system/${name}.html`, { from: 'scripts/page-policy.mjs', make: (/** @type {string} */ now) => withPolicy(now) }])),
  'about.html': { from: 'design-system/identity.js', make: withMark },
  'src/ui/favicon.svg': { from: 'design-system/identity.js', make: () => `${mark(true, 'poster', 16)}\n` },
  'src/ui/stemma.svg': { from: 'design-system/identity.js', make: () => `${mark(true, 'poster', 24)}\n` },
};

const head = (/** @type {Head} */ t) => [`<title>${esc(t.title)}</title>`, `<meta name="description" content="${esc(t.description)}">`];
/** The texts that stand in a file of other words, each once. @type {Record<string, (p: Product) => string[]>} */
export const PLACES = {
  'about.html': (p) => head(p.about),
  'design-system/index.html': (p) => head(p.guide),
  'docs/INTENT.md': (p) => [p.intent, `**P-007. ${p.storage}**`],
  'AGENTS.md': (p) => [p.intent],
  'README.md': (p) => [`${p.card.line}. ${p.page.description}`, p.license, ...Object.entries(p.pictures).map(([file, alt]) => `![${alt}](${file})`)],
  'package.json': (p) => [`"description": ${JSON.stringify(p.package)}`],
};

/** Which of those texts a file does not have once. @param {(file: string) => string} read @param {Product} p @returns {string[]} */
export const textProblems = (read, p) => Object.entries(PLACES).flatMap(([file, texts]) => { const has = read(file); return texts(p).filter((t) => has.split(t).length !== 2).map((t) => `${file} must have this text of src/ui/product.json once: ${t}`); });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url), at = (/** @type {string} */ p) => new URL(p, root), check = process.argv.includes('--check');
  const product = JSON.parse(readFileSync(at('src/ui/product.json'), 'utf8'));
  const problems = [...textProblems((file) => readFileSync(at(file), 'utf8'), product), cardProblem(existsSync(at(CARD)) ? readFileSync(at(CARD)) : null, product)];
  for (const [file, { from, make }] of Object.entries(MADE)) {
    const now = existsSync(at(file)) ? readFileSync(at(file), 'utf8') : '', next = make(now, product);
    if (next === now) continue;
    if (check) problems.push(`${file} differs from ${from}: run node scripts/build-texts.mjs`); else writeFileSync(at(file), next);
  }
  const found = problems.filter((p) => p !== null);
  if (found.length) { console.error(found.join('\n')); process.exitCode = 1; } else console.log('texts: the pages, the share card, the README, the intent and the package say what src/ui/product.json says, and each copy of the logo is the one design-system/identity.js draws');
}
