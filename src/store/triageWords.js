// What was said of a place that opening the font found: settled or reopened by the person, or remembered as mended by a save
// (docs/design/triage.md, the decision of 27 December 2026). The words are in the records of originals/, in `settled`.
//
//   { id, t, settled: true }                                 a settle of an open place: it holds while the text and the value used do
//   { id, t, settled: false }                                a reopen
//   { id, t, settled: false, as: 'settled' | 'mended', value }   a word on a place that was not open: it holds while the place
//                                                            has that value. An older version reads it as not settled
//
// Exports: heardOf, goesBefore, asValue, isMemory, latest.

import { canonicalJSON } from '../core/digest.js';
import { sha256Hex } from '../formats/filePaths.js';

/** @typedef {string | number | null} WordValue the number at a place, the digest of what else it is about, or null for what is gone */
/** @typedef {{ id: string, t: string, settled: boolean, as?: string, value?: WordValue }} Word */

/** Whether a save said it. @param {Word} w */
export const isMemory = (w) => w.as === 'mended';
const time = (/** @type {string} */ t) => Date.parse(t) || 0;
const text = (/** @type {Word} */ w) => JSON.stringify([w.settled, w.as ?? null, w.value ?? null]);

/** Whether a word goes before another on the same place, in any order they are given: a person's before a save's, then the later. @param {Word} a @param {Word} b */
export function goesBefore(a, b) {
  if (isMemory(a) !== isMemory(b)) return isMemory(b);
  if (time(a.t) !== time(b.t)) return time(a.t) > time(b.t);
  if (a.t !== b.t) return a.t > b.t;
  return a.settled === b.settled ? text(a) > text(b) : a.settled;
}

/** The word that goes before the others. @param {Word[]} words @returns {Word | undefined} */
export const latest = (words) => words.reduce((/** @type {Word | undefined} */ best, w) => (!best || goesBefore(w, best) ? w : best), undefined);

/**
 * What the words on a place come to: settled, reopened, mended (remembered so), or null for nothing. A word on a place that
 * was not open says nothing once the place reads open or has another value, and then a memory that does hold is heard.
 * @param {Word[]} words @param {{ open: boolean, value: WordValue | undefined, saidHere: (w: Word) => boolean }} now
 *   value: undefined when nobody asked for it; saidHere: whether a word that goes by its value may be heard, which for a place this open found is one it said itself
 * @returns {'settled' | 'reopened' | 'mended' | null}
 */
export function heardOf(words, { open, value, saidHere }) {
  const holds = (/** @type {Word | undefined} */ w) => !!w && !open && w.value === value && saidHere(w);
  const person = latest(words.filter((w) => !isMemory(w)));
  if (person && !person.as) return person.settled ? 'settled' : 'reopened';
  if (holds(person)) return 'settled';
  return words.some((w) => isMemory(w) && holds(w)) ? 'mended' : null;
}

/**
 * A place's value as a word holds it. The digest is of JSON with sorted keys, so another open of the same files gives the same one.
 * @param {number | null | { of: unknown[] }} held a number, null for what is gone, or the part of the font it is about @returns {Promise<WordValue>}
 */
export async function asValue(held) {
  if (typeof held === 'number') return held;
  if (!held) return null;
  return `sha256:${await sha256Hex(new TextEncoder().encode(canonicalJSON(JSON.parse(JSON.stringify(held.of)))))}`;
}
