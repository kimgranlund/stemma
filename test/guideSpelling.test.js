// The guide's search in either spelling (design-system/spelling.js), and that its package holds every file it asks for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inGuideSpelling } from '../design-system/spelling.js';

test('a search in British spelling is put in the guide\'s, and every other word is left as typed', () => {
  for (const [typed, want] of [['colour', 'color'], ['centre', 'center'], ['centred', 'centered'], ['centreline', 'centerline'], ['neighbouring', 'neighboring'], ['mitred', 'mitered'], ['labelled', 'labeled'], ['recognise', 'recognize'], ['grey behaviour', 'gray behavior'], ['colou', 'colo'], ['neighbou', 'neighbo'], ['recognis', 'recogniz']]) assert.equal(inGuideSpelling(typed), want);
  for (const word of ['color', 'centered', 'central', 'concentric', 'precise', 'exercise', 'label', 'mitered', '--agent', 'y']) assert.equal(inGuideSpelling(word), word);
});

test('every file the packaged guide asks for by name is in the package', async () => {
  const { runtime } = await import('../design-system/serve.mjs'), missing = [];
  for (const name of runtime) {
    const text = readFileSync(new URL(`../design-system/${name}`, import.meta.url), 'utf8');
    // An import or a call for a module, a style sheet's own import, and a page's scripts and style sheets.
    const asked = [...text.matchAll(/(?:from\s*|import\s*\(?\s*|@import\s+(?:url\()?)['"]\.\/([\w-]+\.(?:js|css))['"]|<(?:script|link)[^>]*(?:src|href)="(?:\.\/)?([\w-]+\.(?:js|css))"/g)].map((m) => m[1] ?? m[2]);
    for (const file of asked) if (!runtime.includes(file)) missing.push(`${name} asks for ${file}`);
  }
  assert.deepEqual(missing, []);
});
