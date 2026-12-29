// What Glyphs' glyph data calls a glyph, by its name: a mark or no mark. The opening of a .glyphs file and the export both ask
// here, so that they agree. Looked up as glyphsLib 6.17.2 does (glyphdata.py, read 28 December 2026).

import glyphData from '../vendor/glyphdata/nonspacing-marks.json' with { type: 'json' };

/**
 * nonspacing: a mark with no width. combining: a mark that keeps its width (kha-kannada.below). spacing: called a mark, and
 * attaches to nothing (fatha-ar.isol, the vowel sign that stands alone). placed: a form of a letter that the data calls a
 * spacing mark too (kha-kannada.below, whose neighbours ta- and pa-kannada.below are combining). letter: no mark (aa-khmer).
 * @typedef {'nonspacing' | 'combining' | 'spacing' | 'placed' | 'letter'} MarkKind
 */

/** The data keeps an encoded spacing mark and a letter only where its name or its character would make it a mark. @type {Map<string, MarkKind>} */
const KINDS = new Map([
  .../** @type {[string[], MarkKind][]} */ ([[glyphData.names, 'nonspacing'], [glyphData.altNames, 'nonspacing'], [glyphData.combining, 'combining'], [glyphData.spacing, 'spacing'], [glyphData.placed, 'placed'], [glyphData.letters, 'letter']])
    .flatMap(([names, kind]) => names.map((/** @type {string} */ n) => /** @type {[string, MarkKind]} */ ([n, kind]))),
]);

/** Whether a glyph of this kind attaches to a letter when it has an anchor for that. @param {MarkKind | null} kind */
export const attaches = (kind) => kind === 'nonspacing' || kind === 'combining' || kind === 'placed';

/**
 * What the data calls a name, or null where it says nothing that matters here. The whole name comes first (ka-khmer.below is a
 * mark, ka-khmer a letter), then the name with fewer suffixes from the left (ka-khmer.below.alt reads ka-khmer.below), then the
 * part before the first dot, then the first part of a ligature, which makes it a mark when that is one.
 * @param {string} name @returns {MarkKind | null}
 */
export function markKind(name) {
  if (name.startsWith('_')) return KINDS.get(name) ?? null;
  const [base, ...suffixes] = name.split('.');
  const longer = suffixes.map((_, i) => [base, ...suffixes.slice(0, i + 1)].join('.'));
  for (const n of [name, ...longer, base]) { const kind = KINDS.get(n); if (kind) return kind; }
  if (!base.includes('_')) return null;
  const first = base.split('_')[0], script = base.match(/-[a-z]+$/)?.[0] ?? '';
  const kind = KINDS.get(first.includes('-') ? first : first + script) ?? KINDS.get(first) ?? null;
  return attaches(kind) ? kind : null;
}
