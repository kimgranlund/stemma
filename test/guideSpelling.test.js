// The guide's search in either spelling (design-system/spelling.js), and that its package holds every file it asks for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { inGuideSpelling } from '../design-system/spelling.js';

test('a search in British spelling is put in the guide\'s, and every other word is left as typed', () => {
  for (const [typed, want] of [['colour', 'color'], ['centre', 'center'], ['centred', 'centered'], ['centreline', 'centerline'], ['neighbouring', 'neighboring'], ['mitred', 'mitered'], ['labelled', 'labeled'], ['recognise', 'recognize'], ['grey behaviour', 'gray behavior'], ['colou', 'colo'], ['neighbou', 'neighbo'], ['recognis', 'recogniz']]) assert.equal(inGuideSpelling(typed), want);
  for (const word of ['color', 'centered', 'central', 'concentric', 'precise', 'exercise', 'label', 'mitered', '--agent', 'y']) assert.equal(inGuideSpelling(word), word);
});

test('every script, style sheet and page of the guide that a packaged file names is in the package', async () => {
  const { runtime } = await import('../design-system/published.mjs'), at = (/** @type {string} */ name) => new URL(`../design-system/${name}`, import.meta.url), missing = [];
  for (const name of runtime) for (const [, file] of readFileSync(at(name), 'utf8').matchAll(/["'`(](?:\.\/)?([\w-]+\.(?:js|css|html))(?=[?#"'`)])/g))
    if (!runtime.includes(file) && existsSync(at(file))) missing.push(`${name} names ${file}`);
  assert.deepEqual(missing, []);
});
