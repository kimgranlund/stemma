// What a redraw would do to one letter, worked out on a font alone (docs/design/chat-commands.md, "An MCP client proposes a redraw").
//
//   workOutLetter(font, name, { named, read, fresh, blending })   -> an outcome, one of
//     { kind: 'draws', steps, ... }     the steps that draw it, and what they do to hand work
//     { kind: 'unchanged' }             it is already as the system draws it
//     { kind: 'leftOut', reason, ... }  a redraw does not draw it, though it could be asked to otherwise
//     { kind: 'cannot', why, would }    its corrections cannot be kept
//     { kind: 'refused', error }        its skeleton does not draw
//   A recipe that does not compile any more is thrown, since it refuses the whole redraw.
//
// It changes nothing, and it reads neither the script nor who is asking: how a letter's record is read (`read`) is the caller's to
// say, so the same can be worked out again later. Layers are targets and masters are ids, but
// `would` counts by master name, and `why`, `lost`, `error` and the warnings are sentences, which can name masters.

import { compileRecipe, recipesOf } from '../core/letterRecipes.js';
import { everyLayer, glyphNamed } from '../core/model.js';
import { copiedMasters, editedSinceDrawn, olderRecord } from '../core/skeleton.js';
import { drawSteps } from './editTools.js';
import { LAYERS_OF_ITS_OWN, layersOfItsOwn, redrawInPlace, redrawKeepingHand } from './redrawInPlace.js';
/** @import { Font, Glyph } from '../core/types.js' */
/** @import { RunBlend, Step } from '../core/compose.js' */
/** @import { ByMaster } from '../core/redrawShown.js' */

/**
 * How a redraw reads a letter, which a line of a saved script says (scriptFile.js). older: its record as it was read before 26 December
 * 2026 (WHOLE_MARK). overHand: a letter asked for by its name is drawn over its corrections (KEEP_MARK). between: its intermediate and
 * smart layers are finished with it (BETWEEN_MARK).
 * @typedef {{ older: boolean, overHand: boolean, between: boolean }} RedrawRead
 */
/**
 * keeps: it was edited by hand, and asked for in a way that keeps the corrections. finishes: its layers between masters are drawn with it.
 * @typedef {{ keeps: boolean, finishes: boolean }} Reading
 */
/** @typedef {{ kind: 'draws', steps: Step[], opsAfresh: string[], warnings: { code: string, message: string, ids?: string[] }[], corrections: 'kept' | 'drawnOver' | null, small: ByMaster, slight: ByMaster, copied: string[] }} Draws */
/** @typedef {{ kind: 'leftOut', reason: 'edited' | 'treatments' | 'layers', layers: string[] } | { kind: 'leftOut', reason: 'stops', layers: string[], lost: string, treatments: ByMaster }} LeavesOut */
/** @typedef {Draws | LeavesOut | { kind: 'unchanged' } | { kind: 'cannot', why: string, would?: Record<string, number> } | { kind: 'refused', error: string }} Outcome */

/**
 * @param {Font} font @param {string} name a glyph with a stored skeleton
 * @param {{ named: boolean, read: RedrawRead, fresh: boolean, blending: RunBlend }} asked named: it was asked for by its name. fresh: --fresh, over all hand work. blending: how the act blends (blendWay.js)
 * @returns {Outcome & Reading}
 */
export function workOutLetter(font, name, { named, read, fresh: over, blending }) {
  const now = /** @type {Glyph} */ (glyphNamed(font, name)), g = read.older ? { ...now, skeleton: olderRecord(now.skeleton) } : now;
  const rec = /** @type {NonNullable<Glyph['skeleton']>} */ (g.skeleton);
  // Live treatments target this outline's nodes and junctions, which stay only where the letter's points move in place.
  const treated = everyLayer(g).filter(([, l]) => l.treatments?.length).map(([target]) => target);
  // By id: a project with two masters of one name opens.
  const edited = editedSinceDrawn(g, { ...font, masters: font.masters.map((m) => ({ ...m, name: m.id })) }) ?? [];
  const keeps = edited.length > 0 && named && !over && !read.overHand, finishes = layersOfItsOwn(g) && read.between;
  const reading = { keeps: false, finishes: false };
  /** @type {LeavesOut & Reading} */
  const treatments = { kind: 'leftOut', reason: 'treatments', layers: treated, ...reading };
  if (edited.length && treated.length && !keeps) return treatments;
  // A glyph edited by hand keeps the edit unless the person names it.
  if (edited.length && !named) return { kind: 'leftOut', reason: 'edited', layers: edited, ...reading };
  // A fresh drawing clears every layer, and what a hand did in one that is no master's shows in no hash.
  if (!read.older && !over && layersOfItsOwn(g)) {
    if (treated.length && !keeps) return treatments;
    if (named) return { kind: 'cannot', why: LAYERS_OF_ITS_OWN, ...reading, keeps };
    return { kind: 'leftOut', reason: 'layers', layers: everyLayer(g).map(([target]) => target).filter((target) => !(target in g.layers)), ...reading };
  }
  // The values it was drawn with are kept; only what the spec sets now replaces them. So the order
  // glyphs are redrawn in does not matter, and a redraw with no spec change changes nothing.
  // A letter drawn from a recipe is compiled from the recipe as it is now, so a change to the letter
  // it is like, or to its own recipe, reaches it here.
  const recipes = recipesOf(font), from = rec.skeleton.recipe;
  let sk = rec.skeleton;
  if (from && recipes[from]) {
    try { sk = compileRecipe(from, recipes, font.settings?.font?.system?.names ?? {}); } catch (err) { throw new Error(`system redraw: ${name}: ${/** @type {Error} */ (err).message}`); }
  }
  try {
    const fresh = drawSteps(font, name, sk, { held: rec.values, between: finishes, blending });
    /** @type {{ steps: Step[], warnings: Draws['warnings'], small?: ByMaster, straight?: ByMaster } | null} */
    let inPlace = null;
    if (keeps) {
      const r = redrawKeepingHand(font, g, sk, fresh, blending);
      if ('cannot' in r) return { kind: 'cannot', why: r.cannot, would: r.would, keeps, finishes };
      inPlace = r;
    } else if (!edited.length) {
      const r = redrawInPlace(font, g, sk, fresh, blending);
      if (!r) inPlace = null;
      else if ('lost' in r) return { kind: 'leftOut', reason: 'stops', layers: treated, lost: r.lost, treatments: r.treatments, keeps, finishes };
      else inPlace = r;
    }
    if (!inPlace && treated.length) return { ...treatments, keeps, finishes };
    if (inPlace && !inPlace.steps.length) return { kind: 'unchanged', keeps, finishes };
    return {
      kind: 'draws', steps: inPlace ? inPlace.steps : fresh.steps,
      // What it would run if it were drawn afresh: a font that asks for review of such an operation asks for it where points move in place too.
      opsAfresh: inPlace ? fresh.steps.map((st) => st.op).filter((op) => op !== 'detachTreatment') : [],
      warnings: inPlace?.warnings ?? [],
      corrections: edited.length ? (keeps ? 'kept' : 'drawnOver') : null, small: inPlace?.small ?? {}, slight: inPlace?.straight ?? {},
      copied: copiedMasters(rec), keeps, finishes,
    };
  } catch (err) { return { kind: 'refused', error: /** @type {Error} */ (err).message, keeps, finishes }; }
}
