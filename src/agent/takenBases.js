// The glyphs an accept of part of a proposal leaves as they are that would then place another glyph (#1177): the part gives the name of
// their base to one, as where two glyphs change names with each other, and the whole edit does not. A component names its base by name.
//
//   takenBases(font.glyphs, after, changes)  -> [{ host: 'h', target: 'light', placement: 'c1', base: 'n', reason: 'taken' }]
import { everyLayer } from '../core/model.js';
/** @import { Glyph } from '../core/types.js' */

/** Glyphs by name; null for one that goes. @typedef {Record<string, Glyph | null | undefined>} Glyphs */

/**
 * @param {Glyphs} now @param {Glyphs} after the glyphs the whole edit changes @param {Glyphs} changes those of them that were picked
 * @returns {{ host: string, target: string, placement: string, base: string, reason: 'taken' }[]} as newlyBrokenComponents (core/model.js) lists what it finds
 */
export function takenBases(now, after, changes) {
  // A glyph that the edit makes gets its id as it lands, and is told by its name until then.
  const idOf = (/** @type {Glyphs} */ glyphs, /** @type {string} */ name) => { const g = Object.hasOwn(glyphs, name) ? glyphs[name] : null; return g ? g.id ?? name : null; };
  const taken = new Set(Object.keys(changes).filter((n) => idOf(changes, n) && idOf(now, n) && idOf(changes, n) !== idOf(now, n)));
  if (!taken.size) return [];
  const whole = { ...now, ...after }, byId = new Map(Object.values(whole).map((g) => [g?.id, g]));
  // The glyph that the placement has in the whole edit, which can give it another base, or take it or its host away: then it has none.
  const wanted = (/** @type {string} */ host, /** @type {Glyph} */ g, /** @type {string} */ target, /** @type {string} */ id) => {
    const then = g.id == null ? whole[host] : byId.get(g.id);
    const c = then && everyLayer(then).find(([t]) => t === target)?.[1].components?.find((x) => x.id === id);
    return c ? idOf(whole, c.base) : null;
  };
  return Object.entries(now).filter(([host]) => !Object.hasOwn(changes, host)).flatMap(([host, g]) => (g ? everyLayer(g) : []).flatMap(([target, layer]) => (layer.components ?? [])
    .filter((c) => g && taken.has(c.base) && wanted(host, g, target, c.id) !== idOf(changes, c.base)).map((c) => ({ host, target, placement: c.id, base: c.base, reason: /** @type {const} */ ('taken') }))));
}
