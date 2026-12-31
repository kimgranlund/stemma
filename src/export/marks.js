// Mark attachment for the static writer (issue #82): GPOS mark-to-base and
// mark-to-mark lookups and GDEF glyph classes, built from the anchors of the
// layers being exported, the same anchors the editor's live composites follow.
//
// A glyph with an incoming anchor (_top, _bottom ...) is a mark, unless it
// takes room of its own (takesRoom). For each
// anchor name X that some mark takes as _X:
//   mark  (MarkBasePos)  marks with _X onto non-mark glyphs with X
//   mkmk  (MarkMarkPos)  marks with _X onto marks with X, so stacks build up
// Names that are not attachment chains are left out with a note: ligature
// anchors (top_1), carets (caret_1) and cursive entry/exit; anchorsLeftOut
// names the glyphs that have one.

import { attaches, calledMark, formKind } from './markNames.js';
import { otRound } from './tables.js';

const UNSUPPORTED = /^(caret_|vcaret_|entry$|exit$)|_\d+$/;

/** The glyphs that a font's own feature code places by such an anchor, by kind. @typedef {Record<'cursive' | 'ligature' | 'caret', Set<string>>} Positioned */
/** @type {[keyof Positioned, RegExp][]} */
const KINDS = [['cursive', /^(entry|exit)$/], ['caret', /^v?caret_/], ['ligature', /^[^_].*_\d+$/]];

/**
 * What to say of the cursive, caret and ligature anchors that the font is built without (#1304), or null. A glyph whose
 * own feature code (features.fea) has the same kind of position loses nothing, so it is not named.
 * @param {string[]} names the glyphs in the font @param {Record<string, { anchors?: { name: string }[] }>} layers @param {Positioned} positioned
 */
export function anchorsLeftOut(names, layers, positioned) {
  const kinds = KINDS.map(([kind], i) => {
    const glyphs = [], found = new Set();
    for (const n of names) {
      const said = (layers[n]?.anchors ?? []).map((a) => a.name).filter((a) => KINDS.findIndex(([, is]) => is.test(a)) === i);
      if (!said.length || positioned[kind].has(n)) continue;
      glyphs.push(n);
      for (const a of said) found.add(a);
    }
    if (!glyphs.length) return null;
    const list = (/** @type {string[]} */ of) => `${of.slice(0, 5).join(', ')}${of.length > 5 ? ` and ${of.length - 5} more` : ''}`;
    return `${kind} anchors (${list([...found].sort())}) on ${list(glyphs)}`;
  }).filter((k) => k !== null);
  return kinds.length ? `The font is built without its ${kinds.join('; ')}. Stemma does not build these yet: feature code can position them.` : null;
}

/** A row [gid, x, y], carrying the glyph and anchor it came from for the variable writer. */
function anchorRow(gid, glyph, a) {
  return Object.assign([gid, otRound(a.x), otRound(a.y)], { glyph, anchor: a.name });
}

/** A character no font maps to one meaning: private use. */
const PRIVATE = /\p{Co}/u;
const MARK = /\p{M}/u;

/** A font's own word on its glyphs (UFO 3, lib.plist, public.openTypeCategories, https://unifiedfontobject.org/versions/ufo3/lib.plist/, checked 28 December 2026): mark, base, ligature, component or unassigned; it need not name them all. @typedef {Record<string, string>} Categories */
const CATEGORIES = 'public.openTypeCategories', VALUES = ['unassigned', 'base', 'mark', 'ligature', 'component'];
/** @param {Record<string, unknown> | undefined} lib a UFO's lib @returns {Categories} */
export function categoriesOf(lib) {
  const said = lib?.[CATEGORIES];
  return said && typeof said === 'object' ? /** @type {Categories} */ (Object.fromEntries(Object.entries(said).filter(([, v]) => VALUES.includes(v)))) : {};
}
/** What a glyph's own subcategory says of a mark. @type {Record<string, import('./markNames.js').MarkKind>} */
const SUBCATEGORIES = { Nonspacing: 'nonspacing', 'Spacing Combining': 'combining' };

/**
 * Whether a glyph takes room of its own, so it is no mark whatever anchors it carries: a text engine gives a mark no width
 * (issue #1227). What the font itself says comes first: public.openTypeCategories, then a subcategory on a glyph
 * that it, or Glyphs' glyph data (markNames.js), calls a mark. Then its character: ï and the spacing ring take room. A form with no
 * character of its own (Idieresis.ss02) is a mark with a width of 0, else what its category says, else what the data calls the form, else what the glyph is that it is a form of. A private-use character says nothing, nor does a glyph with none.
 * @param {string} name @param {Record<string, { unicodes?: number[], category?: string | null, subCategory?: string | null }>} glyphs @param {number} [width] @param {Categories} [categories]
 */
export function takesRoom(name, glyphs, width, categories = {}) {
  const glyph = glyphs[name], at = name.indexOf('.', 1), own = glyph?.unicodes ?? [];
  if (Object.hasOwn(categories, name)) return categories[name] !== 'mark';
  if (glyph?.subCategory && (glyph.category == null ? calledMark(name, (n) => glyphs[n]?.unicodes) : glyph.category === 'Mark')) return !attaches(SUBCATEGORIES[glyph.subCategory] ?? null);
  if (!own.length) {
    if (at < 0 || width === 0 || glyph?.category === 'Mark') return false;
    if (glyph?.category != null) return true;
    const form = formKind(name);
    if (form) return !attaches(form);
  }
  const chars = (own.length ? own : glyphs[name.slice(0, at)]?.unicodes ?? []).map((u) => String.fromCodePoint(u)).filter((c) => !PRIVATE.test(c));
  return chars.length > 0 && !chars.some((c) => MARK.test(c));
}

/**
 * marks: { base: [{ name, marks, bases }], mark: [{ name, marks, bases }] } with
 * rows [gid, x, y]; classes: Map(gid -> 1 base | 3 mark); notes: strings.
 * glyphs is the font's glyphs, for each one's characters and category; categories is what the font says itself.
 * @param {string[]} names @param {Record<string, { width?: number, anchors?: { name: string, x: number, y: number }[] }>} layers @param {Map<string, number>} gidOf @param {Record<string, { unicodes?: number[], category?: string | null, subCategory?: string | null }>} glyphs @param {Categories} [categories]
 */
export function markAttachment(names, layers, gidOf, glyphs, categories) {
  const notes = new Set();
  /** @param {string} n */
  const anchorsOf = (n) => layers[n]?.anchors ?? [];
  const incomingOn = names.filter((n) => anchorsOf(n).some((a) => a.name.startsWith('_')));
  const isMark = new Set(incomingOn.filter((n) => !takesRoom(n, glyphs, layers[n]?.width, categories))), letters = incomingOn.filter((n) => !isMark.has(n));
  if (letters.length) {
    const list = `${letters.slice(0, 5).join(', ')}${letters.length > 5 ? ` and ${letters.length - 5} more` : ''}`;
    notes.add(letters.length === 1
      ? `${list} has an incoming anchor, but takes room of its own, so its anchor does not make it a combining mark.`
      : `${list} have an incoming anchor, but take room of their own, so their anchors do not make them combining marks.`);
  }
  const chains = new Set();
  const skipped = new Set();
  for (const n of isMark) {
    for (const a of anchorsOf(n)) {
      if (!a.name.startsWith('_')) continue;
      const x = a.name.slice(1);
      if (UNSUPPORTED.test(x) || !x) skipped.add(a.name); else chains.add(x);
    }
  }
  const base = [], mark = [];
  for (const x of [...chains].sort()) {
    const b = { name: x, marks: [], bases: [] }, m = { name: x, marks: [], bases: [] };
    for (const n of names) {
      const gid = gidOf.get(n);
      if (gid == null) continue;
      const one = (name) => {
        const found = anchorsOf(n).filter((a) => a.name === name);
        if (found.length > 1) notes.add(`${n} has two ${name} anchors; the first is used.`);
        return found[0];
      };
      const incoming = isMark.has(n) ? one('_' + x) : null, outgoing = one(x);
      if (incoming) { const row = anchorRow(gid, n, incoming); b.marks.push(row); m.marks.push(row); }
      if (outgoing) (isMark.has(n) ? m.bases : b.bases).push(anchorRow(gid, n, outgoing));
    }
    if (!b.bases.length && !m.bases.length) notes.add(`Marks with _${x} have nothing to attach to: no glyph has a ${x} anchor.`);
    base.push(b);
    mark.push(m);
  }
  if (skipped.size) notes.add(`Anchors ${[...skipped].sort().join(', ')} are not attachment chains Stemma builds yet (ligature, caret or cursive anchors); they are left out of mark positioning.`);
  // Glyph classes for the glyphs the lookups attach, as feaLib infers them from mark lookups (and so
  // fontmake writes them): bases 1, marks 3, marks that take marks 3. Glyphs in no lookup stay unclassified.
  const classes = new Map();
  for (const [list, baseClass] of /** @type {[any[], number][]} */ ([[base, 1], [mark, 3]])) {
    for (const c of list) {
      if (!c.marks.length || !c.bases.length) continue;
      for (const [g] of c.bases) if (g) classes.set(g, Math.max(classes.get(g) ?? 0, baseClass));
      for (const [g] of c.marks) if (g) classes.set(g, 3);
    }
  }
  return { marks: { base, mark }, classes, notes: [...notes], count: chains.size };
}

/**
 * Mark attachment for a variable font: the default master's lookups, with each
 * anchor's x and y varying as the masters' anchors do. deltas(values, has)
 * returns a row of deltas over the font's regions for one value per master
 * (has[i] false where master i lacks it), or null when it does not vary. A
 * varying coordinate gets row[3] (x) or row[4] (y) = { row }, which the caller
 * fills with a device { outer, inner } once the item variation store is built.
 * Returns markAttachment's result plus refs: [{ row, device? }] in store order.
 */
export function variableMarkAttachment(names, masterLayers, defIdx, gidOf, glyphs, deltas, categories = {}) {
  const attach = markAttachment(names, masterLayers[defIdx], gidOf, glyphs, categories);
  const refs = [];
  const missing = new Set();
  const seen = new Set();
  for (const list of [...attach.marks.base, ...attach.marks.mark]) {
    for (const row of [...list.marks, ...list.bases]) {
      if (seen.has(row)) continue;
      seen.add(row);
      const found = masterLayers.map((layers) => layers[row.glyph]?.anchors?.find((a) => a.name === row.anchor));
      const has = found.map(Boolean);
      if (masterLayers.some((layers, i) => layers[row.glyph] && !found[i])) missing.add(`${row.glyph} ${row.anchor}`);
      for (const [k, axis] of [[3, 'x'], [4, 'y']]) {
        const d = deltas(found.map((a) => (a ? otRound(a[axis]) : 0)), has);
        if (!d) continue;
        row[k] = { row: d };
        refs.push(row[k]);
      }
    }
  }
  // Lookups and classes come from the default master, as fontmake takes them; say what other masters add.
  const known = new Set([...seen].map((r) => `${r.glyph} ${r.anchor}`));
  const extra = new Set();
  masterLayers.forEach((layers, i) => {
    if (i === defIdx) return;
    for (const n of names) for (const a of layers[n]?.anchors ?? []) if (!known.has(`${n} ${a.name}`) && !masterLayers[defIdx][n]?.anchors?.some((d) => d.name === a.name)) extra.add(`${n} ${a.name}`);
  });
  if (extra.size) attach.notes.push(`Mark positioning follows the default master's anchors; ${[...extra].slice(0, 5).join(', ')}${extra.size > 5 ? ' ...' : ''} ${extra.size === 1 ? 'is' : 'are'} only in other masters and left out.`);
  if (missing.size) attach.notes.push(`Some masters lack an anchor the default master has (${[...missing].slice(0, 5).join(', ')}${missing.size > 5 ? ' ...' : ''}); it is interpolated from the masters that have it.`);
  return { ...attach, refs };
}
