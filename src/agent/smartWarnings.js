// What an edit says of a part whose smart layers cannot be used as it leaves them (#1251). Said by the edit, and by an accept that
// runs its steps again (acceptWarnings.js). Judged on the finished part, so a step that a later one mends is not spoken of.

import { smartProblems } from '../core/smart.js';
/** @import { Font, Glyph } from '../core/types.js' */

/**
 * The problems an open and check tell of, for the parts an edit changed.
 * @param {Font} now the font it leaves @param {Record<string, Glyph | null | undefined>} after the glyphs it changed, by the names they have now
 * @returns {{ code: string, message: string, ids: string[], glyph: string }[]}
 */
export function smartWarnings(now, after) {
  const parts = Object.keys(after).map((name) => now.glyphs[name]).filter(Boolean);
  return smartProblems(now, parts).map(({ glyph, problem, fix }) => {
    return { code: 'smartPart', message: `${glyph} ${now.glyphs[glyph].axes?.length ? 'cannot use its smart layers: ' : ''}${problem}. ${fix}`, ids: [], glyph };
  });
}
