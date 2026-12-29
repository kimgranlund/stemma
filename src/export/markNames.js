// What Glyphs' glyph data calls a glyph, by its name: a mark or no mark. The opening of a .glyphs file and the export both ask
// here, the export only where a glyph has no character of its own. Looked up as glyphsLib 6.17.2 does (glyphdata.py, read
// 28 December 2026).

import glyphData from '../vendor/glyphdata/nonspacing-marks.json' with { type: 'json' };

/**
 * nonspacing: a mark with no width. combining: a mark that keeps its width (ta-kannada.below). spacing: called a mark, and
 * attaches to nothing (acute, fatha-ar.isol, kha-kannada.below). letter: no mark (aa-khmer).
 * @typedef {'nonspacing' | 'combining' | 'spacing' | 'letter'} MarkKind
 */

/** The data keeps a letter only where its name or its character would make it a mark. @type {Map<string, MarkKind>} */
const KINDS = new Map([
  .../** @type {[string[], MarkKind][]} */ ([[glyphData.names, 'nonspacing'], [glyphData.altNames, 'nonspacing'], [glyphData.combining, 'combining'], [glyphData.spacing, 'spacing'], [glyphData.letters, 'letter']])
    .flatMap(([names, kind]) => names.map((/** @type {string} */ n) => /** @type {[string, MarkKind]} */ ([n, kind]))),
]);

/** Whether a glyph of this kind attaches to a letter when it has an anchor for that. @param {MarkKind | null} kind */
export const attaches = (kind) => kind === 'nonspacing' || kind === 'combining';

/** The characters the data calls a mark, or no mark, where Unicode's class says otherwise. */
const MARK_CODES = new Set(glyphData.markCodes), LETTER_CODES = new Set(glyphData.letterCodes);

/** Whether the data calls a character a mark of some kind: a combining mark, a spacing accent (˚), or one of its own (ˆ). @param {number} code */
const isMarkCode = (code) => MARK_CODES.has(code) || (/[\p{M}\p{Sk}]/u.test(String.fromCodePoint(code)) && !LETTER_CODES.has(code));

/**
 * What the data calls a form by its whole name, or by the name with fewer suffixes from the left (ka-khmer.below.alt reads
 * ka-khmer.below); null where only the part before the dot is known.
 * @param {string} name @returns {MarkKind | null}
 */
export function formKind(name) {
  const [base, ...suffixes] = name.split('.');
  for (const n of [name, ...suffixes.map((_, i) => [base, ...suffixes.slice(0, i + 1)].join('.'))]) { const kind = KINDS.get(n); if (kind) return kind; }
  return null;
}

/**
 * What the data calls a name, or null where it says nothing that matters here. The whole name comes first (ka-khmer.below is a
 * mark, ka-khmer a letter), then the name with fewer suffixes, then the part before the first dot, then the first part of a
 * ligature, which makes it a mark when that is one. A name that starts with an underscore is a part to build with, known by its whole name alone.
 * @param {string} name @returns {MarkKind | null}
 */
export function markKind(name) {
  if (name.startsWith('_')) return KINDS.get(name) ?? null;
  const base = name.split('.')[0], known = formKind(name) ?? KINDS.get(base);
  if (known) return known;
  if (!base.includes('_')) return null;
  const first = base.split('_')[0], script = base.match(/-[a-z]+$/)?.[0] ?? '';
  const kind = KINDS.get(first.includes('-') ? first : first + script) ?? KINDS.get(first) ?? null;
  return attaches(kind) ? kind : null;
}

/**
 * Whether the data calls a glyph a mark of any kind: by its name, or where it lacks the name by the glyph's characters, or for a form with none by those of its base.
 * @param {string} name @param {(name: string) => number[] | undefined} codesOf
 */
export function calledMark(name, codesOf) {
  const kind = markKind(name), own = codesOf(name);
  return kind ? kind !== 'letter' : ((own?.length ? own : codesOf(name.split('.')[0])) ?? []).some(isMarkCode);
}
