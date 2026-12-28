// What a proposal of a redraw keeps, in memory and in its saved record (heldRedraw.js has the rule an accept holds it to).
//
//   redrawSteps(held)                 its steps, in order: kept by letter alone, so there is no second copy to disagree
//   spacingAsLands(font, after, land) what the letters an edit writes do to widths and sidebearings, as they land
//   spacingOfShown(font, changes, p)  the same of the glyphs the proposal shows alone, from what an accept would write
//   outlinesAsLand(after, land)       where the points of each letter come to lie, in every layer, as the proposal shows them
//   checkSteps(font, held)            throws where a letter's steps are another glyph's, or none that a redraw makes
//   redrawFromRecord(value)           a held redraw read from a saved record, or an error that says what is wrong with it

import { respacedIn } from '../core/redrawShown.js';
import { glyphNamed } from '../core/model.js';
/** @import { Font, Glyph, Layer } from '../core/types.js' */
/** @import { ByMaster, RedrawShown, Respaced } from '../core/redrawShown.js' */
/** @import { RedrawRead } from './redrawLetter.js' */
/** @import { Step } from '../core/compose.js' */

/** What was asked for: the letters by id, or null for all of them; the case; --fresh. @typedef {{ letters: string[] | null, case: string | null, fresh: boolean }} RedrawAsked */
/** A letter it draws, by id, with the name it had. warnings: what drawing it said, by code and the ids in it. @typedef {{ glyph: string, name: string, steps: Step[], warnings: { code: string, ids: string[] }[] }} HeldLetter */
/** @typedef {{ asked: RedrawAsked, read: RedrawRead, letters: HeldLetter[], shown: Omit<RedrawShown, 'respaced'> & { respaced?: Respaced[] }, outlines?: Outlines }} HeldRedraw */
/** By glyph id and layer: the advance width, then each path's points as [x, y]; of a layer between masters also where its anchors are. @typedef {Record<string, Record<string, { width: number, paths: number[][][], anchors?: [string, number, number][] }>>} Outlines */

/** The steps of a held redraw, in order. @param {HeldRedraw} held @returns {Step[]} */
export const redrawSteps = (held) => held.letters.flatMap((l) => l.steps);

/**
 * The spacing an accept would change, of the glyphs the proposal shows: one made since, such as a composite, is not among them.
 * @param {Font} font the font now @param {Record<string, Glyph | null>} changes what would be written @param {{ before: Record<string, Glyph | undefined>, after: Record<string, Glyph | null> }} p @returns {Respaced[]}
 */
export function spacingOfShown(font, changes, p) {
  const shown = new Set([...Object.values(p.before), ...Object.values(p.after)].map((g) => g?.id));
  return spacingAsLands(font, Object.fromEntries(Object.entries(changes).filter(([, g]) => g && shown.has(g.id))), (_was, g) => g);
}

/**
 * The spacing an edit changes, told from the glyphs as they land, since the font's grid can round a width once more then.
 * @param {Font} font @param {Record<string, Glyph | null>} after @param {(was: Glyph, next: Glyph) => Glyph} land @returns {Respaced[]}
 */
export function spacingAsLands(font, after, land) {
  const glyphs = { ...font.glyphs };
  for (const [name, g] of Object.entries(after)) if (g) glyphs[name] = land(font.glyphs[name], g);
  return respacedIn(font, { ...font, glyphs }, Object.keys(after));
}

/** Every layer of a glyph with a key of its own: a master's id, an intermediate layer's id, or a master's and a smart layer's. @param {Glyph} g @returns {[string, Layer][]} */
const layersOf = (g) => [...Object.entries(g.layers), ...Object.entries(g.intermediates ?? {}), ...Object.entries(g.smartLayers ?? {}).flatMap(([mid, ls]) => ls.map((l) => /** @type {[string, Layer]} */ ([`${mid}~${l.smartId}`, l])))];

/**
 * Where the points of a glyph lie, by layer. A redraw blends a layer between masters with its anchors. In a master they are the
 * designer's to change meanwhile, where the redraw does not set them.
 * @param {Glyph} g @returns {Outlines[string]}
 */
export const layerOutlines = (g) => Object.fromEntries(layersOf(g).map(([at, l]) => [at, {
  width: l.width, paths: l.paths.map((p) => p.points.map((q) => [q.x, q.y])),
  ...(g.intermediates?.[at] ? { anchors: (l.anchors ?? []).map((a) => [a.name, a.x, a.y]) } : {}),
}]));

/**
 * The outlines an edit gives, as they land. The steps alone do not tell them: a layer between masters is drawn as they blend when the step runs.
 * @param {Font} font @param {Record<string, Glyph | null>} after @param {(was: Glyph, next: Glyph) => Glyph} land @param {HeldRedraw} held @returns {Outlines}
 */
export const outlinesAsLand = (font, after, land, held) => Object.fromEntries(held.letters.flatMap(({ name, glyph }) => { const g = after[name]; return g ? [[glyph, layerOutlines(land(font.glyphs[name], g))]] : []; }));

/** What a redraw draws a letter with. */
const DRAWS = new Set(['detachTreatment', 'deletePath', 'deleteComponent', 'addStroke', 'addEllipse', 'setSidebearings', 'setAnchor', 'setIntermediate', 'setDrawnOutline', 'setSkeleton']);

/** What it gives setIntermediate: its place and name are every glyph's. */
const BLENDS = new Set(['id', 'blend', 'orMaster']);

/** Refuses a record whose letter is not the glyph its steps draw, or that does more than draw it. @param {Font} font the font it was made on @param {HeldRedraw} held */
export function checkSteps(font, held) {
  for (const { glyph, name, steps } of held.letters) {
    if (glyphNamed(font, name)?.id !== glyph) throw new Error(`its record of the redraw calls another glyph ${name}`);
    // Each place where a step can name a glyph names this one, since which of them counts is the operation's to say.
    const odd = steps.find((st) => {
      const named = [st.glyph, st.args?.glyph, st.args?.blend].filter((n) => n !== undefined);
      return !DRAWS.has(st.op) || !named.length || named.some((n) => n !== name) || (st.op === 'setIntermediate' && !Object.keys(st.args ?? {}).every((k) => BLENDS.has(k)));
    });
    if (odd) throw new Error(`its record of the redraw has a step that does not draw ${name} (${odd.op})`);
  }
}

/**
 * A held redraw read from a saved record, or an error that says what is wrong with it. An older Stemma, which has no rule for it, finds no steps in the record.
 * @param {unknown} v @returns {HeldRedraw}
 */
export function redrawFromRecord(v) {
  const bad = (/** @type {string} */ what) => new Error(`its record of the redraw ${what}`);
  const is = (/** @type {unknown} */ x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const held = /** @type {HeldRedraw} */ (v);
  if (!is(held) || !is(held.asked) || !is(held.read) || !is(held.shown)) throw bad('is not whole');
  const texts = (/** @type {unknown} */ x) => Array.isArray(x) && x.every((n) => typeof n === 'string');
  if (held.asked.letters !== null && !texts(held.asked.letters)) throw bad('does not say which letters were asked for');
  if (![held.asked.fresh, held.read.older, held.read.overHand, held.read.between].every((x) => typeof x === 'boolean')) throw bad('does not say how the letters are read');
  if (!Array.isArray(held.letters) || !held.letters.length || !held.letters.every((l) => is(l) && typeof l.glyph === 'string' && typeof l.name === 'string' && Array.isArray(l.steps) && l.steps.length && l.steps.every(is) && Array.isArray(l.warnings))) throw bad('does not hold the letters it draws');
  const { corrected, leftOut, respaced } = held.shown;
  const ids = (/** @type {ByMaster | undefined} */ x) => x === undefined || (is(x) && Object.values(x).every(texts));
  const spacing = (/** @type {Respaced['before']} */ x) => is(x) && [x.width, x.left, x.right].every((n) => n === null || typeof n === 'number');
  const named = (/** @type {{ glyph: string, name: string }} */ x) => is(x) && typeof x.glyph === 'string' && typeof x.name === 'string';
  if (![corrected, leftOut, respaced].every((list) => Array.isArray(list) && list.every(named)) || !corrected.every((c) => ids(c.small) && ids(c.slight)) || !leftOut.every((l) => texts(l.layers) && (l.reason !== 'stops' || (is(l.treatments) && ids(l.treatments))))
    || !(respaced ?? []).every((r) => typeof r.layer === 'string' && spacing(r.before) && spacing(r.after))) throw bad('does not hold what the designer was shown');
  const outlined = (/** @type {Outlines[string]} */ g) => is(g) && Object.values(g).every((l) => is(l) && typeof l.width === 'number' && Array.isArray(l.paths));
  if (!is(held.outlines) || !held.letters.every((l) => outlined(/** @type {Outlines} */ (held.outlines)[l.glyph]))) throw bad('does not hold the outlines the designer was shown');
  return held;
}
