// What a line does with a name every JavaScript object has (constructor, __proto__), a glyph's, a kerning side's or an entry's. Until 29 December
// 2026 the tables a line gathers its values in wrote such a glyph's on what all objects share, where a later line could read them, so no replay
// can give what that made (#1276), and an operation on the font could leave its kerning out (#1277, docs/design/foundation-gaps.md).
//
//   keepApart(act, names)          before the values of those glyphs are gathered (APART_MARK)
//   keepNames(act, steps, font)    before steps run on a font that holds such a name, or that hold one themselves (KERN_MARK); asks readsQuadratics (quadraticReading.js) first
//   actOf(shared)                  the act that runs, or the one a scratch session was made for
//   stopsReplay(err)               throws such a stop, or one over quadratic curves, on, where an error is otherwise taken for an answer
//
// The stop has the name as sharedName. A replayed line that failed when it was saved, and has APART_MARK before it, fails by it again (scriptFile.js).

import { registry } from '../kernel/index.js';
import { readsQuadratics } from './quadraticReading.js';

/** @import { Font } from '../core/types.js' */
/** @typedef {{ replay?: boolean, script: { keepsApart: () => boolean, noteApart: () => void, keepsKern: () => boolean, noteKern: (quiet?: boolean) => void } & import('./quadraticReading.js').QuadraticAct['script'] }} ApartNames */

/** The names, __proto__ among them. */
const SHARED = Object.getOwnPropertyNames(Object.prototype);
/** @param {unknown} name @returns {name is string} */
const isShared = (name) => typeof name === 'string' && name in Object.prototype;

/** @param {string} name @param {string} why @param {string} mark @returns {Error} */
const stop = (name, why, mark) => Object.assign(new Error(`${why}, so the lines after it may not give the font they gave. To run them all the same, put the line "${mark}" before this one`), { sharedName: name });

/**
 * The act a call runs in: for a session made to try something in (explain, a tried accept), the one it was made for, whose script takes the mark.
 * @param {{ actFrom?: ApartNames | null, whoNow: () => { replay?: boolean }, script: ApartNames['script'] }} shared @param {boolean} [replay] where the caller has it @returns {ApartNames}
 */
export const actOf = (shared, replay = !!shared.whoNow().replay) => shared.actFrom ?? { replay, script: shared.script };

/**
 * Notes an act that gathers values for such a glyph, so that its script says so (APART_MARK), and stops a replayed one without the mark.
 * @param {ApartNames} act replay: the act is a replayed line's @param {Iterable<string | null | undefined>} names
 */
export function keepApart({ replay, script }, names) {
  const name = [...names].find(isShared);
  if (name === undefined) return;
  if (replay && !script.keepsApart()) throw stop(name, `this line works on ${name}, and the Stemma that saved this script changed other values with it`, '# values are kept apart by glyph');
  script.noteApart();
}

/** What each step's arguments hold, by the arguments: an accept tries the same steps again and again. @type {WeakMap<object, { name?: string, entry?: boolean }>} */
const held = new WeakMap();

/**
 * The first such name in a step's arguments, however deep, as a key or as a whole word, and whether an entry is called __proto__.
 * @param {unknown} v @returns {{ name?: string, entry?: boolean }}
 */
function namesIn(v) {
  if (typeof v === 'string') return isShared(v) ? { name: v } : {};
  if (v === null || typeof v !== 'object') return {};
  /** @type {{ name?: string, entry?: boolean }} */
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    const { name, entry } = namesIn(x);
    out.name ??= isShared(k) ? k : name;
    if (entry || k === '__proto__') out.entry = true;
  }
  return out;
}
/** Arguments that are no object hold nothing: whether the step may run is for its own check. @param {unknown} args @returns {{ name?: string, entry?: boolean }} */
function heldBy(args) {
  if (args === null || typeof args !== 'object') return {};
  let is = held.get(args);
  if (!is) held.set(args, is = namesIn(args));
  return is;
}

/** What a kerning table or its groups hold, by the table, which no edit changes in place: one with 60,000 pairs is looked at once. @type {WeakMap<object, string | null>} */
const tabled = new WeakMap();
/** @template {object} T @param {T | null | undefined} table @param {(table: T) => string | undefined} find */
function nameOf(table, find) {
  if (!table) return undefined;
  let name = tabled.get(table);
  if (name === undefined) tabled.set(table, name = find(table) ?? null);
  return name ?? undefined;
}

/** Such a name in the font: a glyph's, a side of a pair, the key or a member of a group, a master's or its id, an axis's or the id of an intermediate layer. @param {Font} font @returns {string | undefined} */
function nameInFont({ glyphs, masters, designspace }) {
  for (const m of masters) {
    const name = nameOf(m.kerning, (rows) => SHARED.find((n) => Object.hasOwn(rows, n) || Object.values(rows).some((row) => row && Object.hasOwn(row, n))))
      ?? nameOf(m.groups, (groups) => Object.entries(groups).flatMap(([key, list]) => [key, ...(list ?? [])]).find(isShared)) ?? [m.name, m.id].find(isShared);
    if (name !== undefined) return name;
  }
  return SHARED.find((n) => Object.hasOwn(glyphs, n)) ?? (designspace?.axes ?? []).flatMap((/** @type {{ name?: string, tag?: string }} */ a) => [a.name, a.tag]).find(isShared)
    ?? (designspace?.intermediates ?? []).map((/** @type {{ id: string }} */ im) => im.id).find(isShared);
}

/** Such a name of a smart part's axis: the part was drawn as its master layer alone, for any operation that reads its shape. @param {Font} font @returns {string | undefined} */
function nameInParts({ glyphs }) {
  for (const k in glyphs) {
    const name = glyphs[k].axes?.map((a) => a.name).find(isShared);
    if (name !== undefined) return name;
  }
  return undefined;
}

/**
 * Notes an act that works on the font where the font or the steps hold such a name, and one whose steps hold an entry called
 * __proto__ or run on a font with a smart part whose axis has such a name, whatever they work on; stops a replayed one without the mark. A mark too many only asks more of an older Stemma.
 * @param {ApartNames} act @param {readonly { op: string, glyph?: string, args?: unknown }[]} steps @param {Font} font the font they run on
 * @param {{ quiet?: boolean }} [opts] quiet: a plan, which writes no line but where it failed, and a replay must fail there too
 */
export function keepNames({ replay, script }, steps, font, { quiet = false } = {}) {
  readsQuadratics({ replay, script }, steps, font);
  const onFont = steps.some((st) => registry.has(st?.op) && registry.get(st.op).scope === 'font'), args = steps.map((st) => heldBy(st?.args));
  const name = onFont ? args.find((a) => a.name)?.name ?? nameInFont(font) ?? nameInParts(font) : args.some((a) => a.entry) ? '__proto__' : nameInParts(font);
  if (name === undefined) return;
  if (replay && !script.keepsKern()) throw stop(name, `this line works on a font or holds steps with the name ${name}, and the Stemma that saved this script could lose what the font has under it`, '# kerning is kept under every name');
  script.noteKern(quiet);
}

/** Throws a stop of a replay on; any other error is left to the caller. @param {unknown} err */
export function stopsReplay(err) {
  if (err instanceof Error && ('sharedName' in err || 'oldReading' in err)) throw err;
}
