// A redraw that waits for the designer (docs/design/chat-commands.md, "An MCP client proposes a redraw"): what the proposal keeps, and
// what an accept holds it to. A redraw is worked out from much that is not in its steps (the system, the parts, the heights, what a hand
// changed on the letter), so the accept works it out again and lands it only where every letter comes out as the designer was shown it.
//
//   keepRedraw(font, asked, read, drawn, leftOut)   what the proposal keeps (redrawRecord.js)
//   otherwise(font, held, run, landed, blending)              why the same redraw would come out otherwise now, a clause each; none when it would not
//
// Glyphs and masters are kept by id, so a rename in between stops nothing. What was left out is shown, and not compared: a letter that the
// proposal does not draw may change meanwhile.

import { glyphNameOf } from '../core/ids.js';
import { glyphNamed, resolveTarget } from '../core/model.js';
import { sameValues } from './redrawInPlace.js';
import { workOutLetter } from './redrawLetter.js';
import { layerOutlines } from './redrawRecord.js';
/** @import { Font, Glyph } from '../core/types.js' */
/** @import { ByMaster, LeftOut, Respaced } from '../core/redrawShown.js' */
/** @import { Draws, LeavesOut, Outcome, RedrawRead } from './redrawLetter.js' */
/** @import { RunBlend, Step } from '../core/compose.js' */
/** @import { HeldLetter, HeldRedraw } from './redrawRecord.js' */

/** A step with the masters it names by id, since a master can get another name while it waits: a stroke has a value for each by name. @param {Font} font @param {Step} step @returns {Step} */
function byId(font, step) {
  const st = step.master ? { ...step, master: resolveTarget(font, step.master) ?? step.master } : step;
  if (st.op !== 'addStroke') return st;
  const ids = new Map(font.masters.map((m) => [m.name, m.id]));
  /** @param {unknown} v @returns {unknown} */
  const map = (v) => {
    if (Array.isArray(v)) return v.map(map);
    if (!v || typeof v !== 'object') return v;
    const own = Object.entries(v), named = own.every(([n]) => ids.has(n));
    return Object.fromEntries(own.map(([k, x]) => [(named && ids.get(k)) || k, map(x)]));
  };
  return { ...st, args: /** @type {Record<string, unknown>} */ (map(st.args)) };
}

const idOf = (/** @type {Font} */ font, /** @type {string} */ name) => /** @type {string} */ (glyphNamed(font, name)?.id);
const saidOf = (/** @type {Draws} */ r) => r.warnings.map(({ code, ids }) => ({ code, ids: [...ids ?? []].sort() }));
/** What becomes of the corrections on a letter. @param {{ corrections: Draws['corrections'], small?: ByMaster, slight?: ByMaster }} r */
const handOf = ({ corrections, small, slight }) => (corrections ? { corrections, small: small ?? {}, slight: slight ?? {} } : null);

/**
 * @param {Font} font @param {{ named: readonly string[], kase?: string, fresh: boolean }} asked @param {RedrawRead} read
 * @param {readonly { name: string, outcome: Draws }[]} drawn @param {readonly { name: string, outcome: LeavesOut }[]} leftOut
 * @returns {HeldRedraw}
 */
export function keepRedraw(font, { named, kase, fresh }, read, drawn, leftOut) {
  return {
    asked: { letters: named.length ? named.map((n) => idOf(font, n)) : null, case: kase ?? null, fresh }, read,
    letters: drawn.map(({ name, outcome }) => ({ glyph: idOf(font, name), name, steps: outcome.steps.map((st) => byId(font, st)), warnings: saidOf(outcome) })),
    shown: {
      corrected: drawn.flatMap(({ name, outcome }) => { const hand = handOf(outcome); return hand ? [{ glyph: idOf(font, name), name, ...hand }] : []; }),
      leftOut: leftOut.map(({ name, outcome: r }) => /** @type {LeftOut} */ ({ glyph: idOf(font, name), name, reason: r.reason, layers: r.layers, ...(r.reason === 'stops' ? { treatments: r.treatments } : {}) })),
    },
  };
}

/**
 * A letter without the record of what it was drawn with. Its outline, and the hash of the drawing it was corrected from, tell of each value
 * that it uses, and a change of one that it does not use is no reason to refuse it.
 * @param {Glyph} g
 */
const drawing = (g) => ({ ...g, skeleton: { ...g.skeleton, values: null } });

/** Why a letter is not drawn as it was shown, where it is not drawn at all. @param {Exclude<Outcome, Draws>} r */
function notDrawn(r) {
  if (r.kind === 'unchanged') return 'is as the system draws it already';
  if (r.kind === 'refused') return `does not draw any more (${r.error})`;
  if (r.kind === 'cannot') return `cannot be drawn again as shown (${r.why})`;
  return { edited: 'was edited by hand', treatments: 'has live treatments that would lose their targets', stops: 'has live treatments that would stop drawing', layers: 'has intermediate or smart layers' }[r.reason];
}

/**
 * Works the letters a held redraw draws out again on the font as it is, as they were asked for and read then, and compares: what each would
 * land as, what becomes of the corrections on it, what drawing it says, and the spacing of everything the accept would write.
 * @param {Font} font the font now @param {HeldRedraw} held
 * @param {(steps: Step[]) => Record<string, Glyph>} run the glyphs as steps leave them, each as it would land
 * @param {{ glyphs: Record<string, Glyph | null | undefined>, respaced: Respaced[] }} landed what the accept would write, by the names glyphs have now
 * @param {RunBlend} blending how the accept blends (blendWay.js)
 * @returns {string[]}
 */
export function otherwise(font, held, run, landed, blending) {
  /** @type {string[]} */
  const out = [];
  /** @type {{ name: string, letter: HeldLetter, outcome: Draws }[]} */
  const drawn = [];
  for (const letter of held.letters) {
    const name = glyphNameOf(font, letter.glyph, letter.name);
    if (name === null || !font.glyphs[name]) { out.push(`${letter.name} is not in the font any more`); continue; }
    /** @type {Outcome} */
    let outcome;
    try { outcome = workOutLetter(font, name, { named: !!held.asked.letters?.includes(letter.glyph), read: held.read, fresh: held.asked.fresh, blending }); } catch (err) { outcome = { kind: 'refused', error: /** @type {Error} */ (err).message }; }
    if (outcome.kind !== 'draws') { out.push(`${name} ${notDrawn(outcome)}`); continue; }
    drawn.push({ name, letter, outcome });
  }
  if (out.length) return out;
  const again = run(drawn.flatMap(({ outcome }) => outcome.steps));
  for (const { name, letter, outcome } of drawn) {
    const next = landed.glyphs[name] ?? font.glyphs[name], shown = held.shown.corrected.find((c) => c.glyph === letter.glyph);
    // Every layer lies where it was shown. The two workings do not tell: both blend a layer between masters where these are now.
    const moved = !sameValues(held.outlines?.[letter.glyph], layerOutlines(next));
    if (moved || !sameValues(drawing(next), drawing(again[name]))) { out.push(`${name} would be drawn otherwise now`); continue; }
    if (!sameValues(shown ? handOf(shown) : null, handOf(outcome))) out.push(`other corrections made by hand on ${name} would be kept or lost`);
    else if (!sameValues(letter.warnings, saidOf(outcome))) out.push(`drawing ${name} warns of something else now`);
  }
  if (out.length) return out;
  const at = (/** @type {Respaced} */ r) => `${r.glyph} ${r.layer}`, was = new Map((held.shown.respaced ?? []).map((r) => [at(r), r])), is = new Map(landed.respaced.map((r) => [at(r), r]));
  const other = [...new Set([...was.keys(), ...is.keys()])].filter((k) => { const [a, b] = [was.get(k), is.get(k)]; return !a || !b || !sameValues([a.before, a.after], [b.before, b.after]); }).map((k) => /** @type {Respaced} */ (is.get(k) ?? was.get(k)));
  return [...new Set(other.map((r) => glyphNameOf(font, r.glyph, r.name) ?? r.name))].map((name) => `the width or sidebearings of ${name} would change otherwise`);
}
