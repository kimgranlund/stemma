// What a line does with a glyph named like a word every JavaScript object has (constructor, __proto__). Until 29 December 2026 the tables a
// line gathers its values in wrote such a glyph's on what all objects share, where a later line could read them, so no replay can give what
// that made (#1276, docs/design/foundation-gaps.md).
//
//   keepApart(act, names)   before the values of those glyphs are gathered, or where an accept's own run of the steps failed over one
//   keepEntry(act, steps)   before steps run whose arguments hold an entry called __proto__: until 29 December 2026 a later line lost it (#1277)
//   stopsReplay(err)        throws such a stop on, where an error is otherwise taken for an answer
//
// An error that such a name made has it as sharedName: also where the line failed when it was saved, a replay without the mark stops there
// (scriptFile.js), since the line could have written elsewhere before it failed.

/** @typedef {{ replay?: boolean, script: { keepsApart: () => boolean, noteApart: () => void } }} ApartNames */

/**
 * Notes an act that gathers values for such a glyph, so that its script says so (APART_MARK), and stops a replayed one without the mark.
 * @param {ApartNames} act replay: the act is a replayed line's @param {Iterable<string | null | undefined>} names
 */
export function keepApart(act, names) {
  const name = [...names].find((n) => n != null && n in Object.prototype);
  if (name != null) mark(act, name, `this line works on ${name}, and the Stemma that saved this script changed other values with it`);
}

/** @param {ApartNames} act @param {string} name @param {string} why */
function mark({ replay, script }, name, why) {
  if (replay && !script.keepsApart()) throw Object.assign(new Error(`${why}, so the lines after it may not give the font they gave. To run them all the same, put the line "# values are kept apart by glyph" before this one`), { sharedName: name });
  script.noteApart();
}

/** Whether a value holds an entry called __proto__, however deep; only JSON can give one. @param {unknown} v @returns {boolean} */
const holdsProto = (v) => v !== null && typeof v === 'object' && (Object.hasOwn(v, '__proto__') || Object.values(v).some(holdsProto));

/** The same for an act whose steps hold such an entry in their arguments. @param {ApartNames} act @param {readonly { args?: unknown }[]} steps */
export function keepEntry(act, steps) {
  if (steps.some((st) => holdsProto(st?.args))) mark(act, '__proto__', 'this line holds an entry called __proto__, and the Stemma that saved this script lost such an entry in the lines after it');
}

/** Throws a stop of a replay on; any other error is left to the caller. @param {unknown} err */
export function stopsReplay(err) {
  if (err instanceof Error && 'sharedName' in err) throw err;
}
