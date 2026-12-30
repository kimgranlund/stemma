// The guide's search in either spelling (design-system/spelling.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inGuideSpelling } from '../design-system/spelling.js';

test('a search in British spelling is put in the guide\'s, and every other word is left as typed', () => {
  for (const [typed, want] of [['colour', 'color'], ['centre', 'center'], ['centred', 'centered'], ['centreline', 'centerline'], ['neighbouring', 'neighboring'], ['mitred', 'mitered'], ['labelled', 'labeled'], ['recognise', 'recognize'], ['grey behaviour', 'gray behavior'], ['colou', 'colo'], ['neighbou', 'neighbo'], ['recognis', 'recogniz']]) assert.equal(inGuideSpelling(typed), want);
  for (const word of ['color', 'centered', 'central', 'concentric', 'precise', 'exercise', 'label', 'mitered', '--agent', 'y']) assert.equal(inGuideSpelling(word), word);
});
