// How a saved script says that it reads quadratic curves as they are (#1335, docs/design/bezier-editor-spec.md). Until 31 December 2026
// bounds, sidebearings and more read such a curve by its handles, so a line on a font with one gave other places than it gives now.
//
//   readsQuadratics(act, steps, font)  before steps run: notes curves that they bring in, and stops a replayed act on a font with such a curve where the script has no QUADRATIC_MARK
//   fontHasQuadratic(font)             whether any layer of any glyph has one, looked at once for each glyph
//
// A saved file gets the mark once, under its header (script.js file()), from the font it starts at, the one it ends at and what the steps brought.

import { firstQuadratic } from '../core/quadratic.js';
import { QUADRATIC_MARK } from './scriptFile.js';

/** @import { Font, Layer } from '../core/types.js' */
/** @typedef {{ replay?: boolean, script: { knowsQuadratics: () => boolean, noteQuadratic: () => void } }} QuadraticAct */

/** Whether a glyph has such a curve, by the glyph, which no edit changes in place. @type {WeakMap<object, boolean>} */
const looked = new WeakMap();

/** What a table holds, or nothing where it is no table. @param {unknown} v @returns {unknown[]} */
const within = (v) => (v !== null && typeof v === 'object' ? Object.values(v) : []);

/** In a layer of any kind, a master's, an intermediate or a smart one. @param {unknown} glyph a glyph of the font, or one that a step gives, which may be of any shape */
function glyphHas(glyph) {
  if (glyph === null || typeof glyph !== 'object') return false;
  let has = looked.get(glyph);
  if (has === undefined) {
    const { layers, intermediates, smartLayers } = /** @type {{ layers?: unknown, intermediates?: unknown, smartLayers?: unknown }} */ (glyph);
    has = [...within(layers), ...within(intermediates), ...within(smartLayers).flatMap(within)].some((l) => isDrawn(l) && firstQuadratic(l) !== null);
    looked.set(glyph, has);
  }
  return has;
}
/** Whether this is a layer whose paths can be read: what a step gives is checked only when it runs. @param {unknown} l @returns {l is Layer} */
const isDrawn = (l) => Array.isArray(/** @type {Partial<Layer> | null} */ (l)?.paths) && /** @type {Layer} */ (l).paths.every((p) => Array.isArray(p?.points) && p.points.every((q) => q !== null && typeof q === 'object'));

/** @param {Pick<Font, 'glyphs'>} font */
export function fontHasQuadratic({ glyphs }) {
  for (const k in glyphs) if (glyphHas(glyphs[k])) return true;
  return false;
}

/** Whether a list of points as a step gives them, [x, y, "o"] for a handle, draws a curve of one handle, or a path of handles only. A handle at the end of an open path belongs to no curve.
 * @param {unknown} points @param {boolean} closed */
function listHas(points, closed) {
  if (!Array.isArray(points) || !points.length) return false;
  const isHandle = points.map((p) => Array.isArray(p) && p[2] === 'o'), n = points.length;
  return isHandle.every(Boolean) || isHandle.some((h, i) => h && (closed || (i > 0 && i < n - 1)) && !isHandle[(i + n - 1) % n] && !isHandle[(i + 1) % n]);
}

/**
 * Whether a step brings such a curve in: whole glyphs, or a path point by point. The other operations that take points refuse a lone handle
 * (addPathPoints) or draw cubics from it, as they did before (addStroke).
 * @param {{ op?: string, args?: unknown }} step
 */
function bringsQuadratic({ op, args }) {
  if (args === null || typeof args !== 'object') return false;
  const { glyphs, points, closed } = /** @type {{ glyphs?: unknown, points?: unknown, closed?: unknown }} */ (args);
  if (op === 'addPath') return listHas(points, closed !== false);
  return op === 'restoreGlyphs' && glyphs !== null && typeof glyphs === 'object' && Object.values(glyphs).some(glyphHas);
}

/** @param {QuadraticAct} act @param {readonly { op?: string, args?: unknown }[]} steps @param {Font} font the font they run on */
export function readsQuadratics({ replay, script }, steps, font) {
  const brought = steps.some((st) => !!st && bringsQuadratic(st));
  if (replay && !script.knowsQuadratics() && (brought || fontHasQuadratic(font))) {
    throw Object.assign(new Error(`this line works on a font with a quadratic curve, and the Stemma that saved this script may have read such curves otherwise, so this line and those after it may not give the font they gave. The line changed nothing. To run the rest as Stemma reads these curves now, put the line "${QUADRATIC_MARK}" before this one`), { oldReading: true });
  }
  if (brought) script.noteQuadratic();
}
