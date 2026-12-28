// The CFF2 table of a variable .otf: every glyph's cubics as the designer drew them, each number with what the other
// masters add to it (#1198, "A variable font with cubic curves" in docs/design/stemma-project-folder.md).
//
//   cff2FromGlyphs(glyphs, { upm }) -> bytes
//
// One Font DICT, no FDSelect, subroutines or hints. The changes stand in the charstrings, so the variation store holds
// only regions, and lists of them: a blend's changes go in the order of the list its glyph names (vsindex).
//
// Sources: OpenType's CFF2 chapter, and the text of OpenType 1.8 on CFF2 charstrings, both read 28 December 2026.
// The layout is that of the font fontmake 3.12.2 builds of test/fixtures/export, read the same day.

import { writeIndex, dictEntry, encodeCharString, concat, fitsCharString, CHARSTRING_RANGE } from './cff.js';
import { fontMatrix } from './cffWrite.js';
import { BinWriter } from './sfnt.js';

/** @typedef {[number, number, number][]} Region a start, peak and end on every axis */
/**
 * A glyph: `shape` has the kinds of the segments of each contour. `dx` and `dy` have a row for every point, a contour's start
 * first and then the points each segment adds: the number at the default, then its change in each of `regions`.
 * @typedef {{ name: string, shape: ('line' | 'cubic')[][], dx: number[][], dy: number[][], regions: Region[] }} Cff2Glyph
 */

const TOP = { CharStrings: 17, VarStore: 24, FDArray: 1236 };
const PRIVATE = 18, PRIVATE_VSINDEX = 22;
/** Charstring operators; vsindex and blend have other numbers in a DICT. */
const OP = { rlineto: 5, rrcurveto: 8, vsindex: 15, blend: 16, rmoveto: 21 };
/** How many numbers the stack of a CFF2 charstring holds. */
const STACK = 513;

/**
 * One glyph's charstring. Each number is the step from the point before, at the default and in every region: the differences of
 * numbers that were rounded for the points' places, so that the rounding of one step is not added to the next.
 * @param {Cff2Glyph} glyph @param {number} list the index of its list of regions
 */
function charString({ name, shape, dx, dy, regions }, list) {
  /** @type {(number | { op: number })[]} */
  const out = [];
  const varies = (/** @type {number[]} */ row) => row.some((v, k) => k > 0 && v !== 0);
  const put = (/** @type {number} */ v) => {
    if (!fitsCharString(v)) throw new Error(`${name} has a step of ${v} units from one point to the next, or a change of one between the masters, and a CFF2 font holds ${CHARSTRING_RANGE}. Move its points closer to each other`);
    out.push(v);
  };
  /** @param {number[][]} rows @param {number} op */
  const write = (rows, op) => {
    for (let i = 0, depth = 0; i < rows.length;) {
      if (!varies(rows[i])) { put(rows[i][0]); i += 1; depth += 1; continue; }
      const room = (/** @type {number} */ n) => depth + n * rows[i].length + 1 <= STACK;
      let n = 1;
      while (i + n < rows.length && varies(rows[i + n]) && room(n + 1)) n += 1;
      if (!room(n)) throw new Error(`${name} varies over ${regions.length} regions, more than one number of a CFF2 font can. Draw it in fewer masters and intermediate layers`);
      const some = rows.slice(i, i + n);
      some.forEach((r) => put(r[0]));
      some.forEach((r) => r.slice(1).forEach(put));
      out.push(n, { op: OP.blend });
      i += n; depth += n;
    }
    out.push({ op });
  };
  // It clears the stack, so it stands before everything else. The Private DICT gives list 0.
  if (list && [...dx, ...dy].some(varies)) out.push(list, { op: OP.vsindex });
  let at = 0;
  const from = { x: regions.map(() => 0).concat(0), y: regions.map(() => 0).concat(0) };
  const steps = (/** @type {number} */ count) => {
    const rows = [];
    for (const end = at + count; at < end; at++) {
      rows.push(dx[at].map((v, k) => v - from.x[k]), dy[at].map((v, k) => v - from.y[k]));
      from.x = dx[at]; from.y = dy[at];
    }
    return rows;
  };
  for (const contour of shape) {
    write(steps(1), OP.rmoveto);
    for (const kind of contour) if (kind === 'line') write(steps(1), OP.rlineto); else write(steps(3), OP.rrcurveto);
  }
  return encodeCharString(out);
}

/** The variation store as CFF2 holds it: its length, then the regions and, for each list, variation data with no items. @param {Region[]} regions @param {number[][]} lists */
function regionStore(regions, lists) {
  const all = new BinWriter();
  all.u16(regions[0]?.length ?? 0).u16(regions.length);
  for (const region of regions) for (const [start, peak, end] of region) all.f2dot14(start).f2dot14(peak).f2dot14(end);
  const regionList = all.toBytes();
  const w = new BinWriter(), head = 8 + 4 * lists.length;
  w.u16(1).u32(head).u16(lists.length);
  let at = head + regionList.length;
  for (const l of lists) { w.u32(at); at += 6 + 2 * l.length; }
  w.bytes(regionList);
  for (const l of lists) { w.u16(0).u16(0).u16(l.length); l.forEach((r) => w.u16(r)); }
  if (at > 0xffff) throw new Error(`the regions the glyphs vary over take ${at} bytes, and a CFF2 font holds 65535. Draw fewer intermediate layers`);
  return concat([new BinWriter().u16(at).toBytes(), w.toBytes()]);
}

/** The CFF2 table. The first glyph's list of regions is the first of the store. @param {Cff2Glyph[]} glyphs @param {{ upm: number }} options */
export function cff2FromGlyphs(glyphs, { upm }) {
  /** @type {Region[]} */
  const all = [];
  /** @type {Map<string, number>} */
  const regionAt = new Map(), listAt = new Map();
  /** @type {number[][]} */
  const lists = [];
  const listOf = (/** @type {Region[]} */ of) => {
    const list = of.map((r) => {
      const key = r.join('|');
      const at = regionAt.get(key) ?? all.push(r) - 1;
      regionAt.set(key, at);
      return at;
    });
    const key = list.join(' ');
    const at = listAt.get(key) ?? lists.push(list) - 1;
    listAt.set(key, at);
    return at;
  };
  const strings = writeIndex(glyphs.map((g) => charString(g, listOf(g.regions))), { countBytes: 4 });
  const store = regionStore(all, lists);
  const subrs = writeIndex([], { countBytes: 4 });
  // Its default, written out: the vendored opentype.js reads no glyph of a font whose Private DICT is empty.
  const priv = dictEntry(PRIVATE_VSINDEX, [0]);
  const fonts = (/** @type {number} */ at) => writeIndex([dictEntry(PRIVATE, [priv.length, at], { long: [false, true] })], { countBytes: 4 });
  const top = (/** @type {{ store: number, strings: number, fonts: number }} */ at) => concat([
    ...fontMatrix({ upm }),
    dictEntry(TOP.FDArray, [at.fonts], { long: [true] }), dictEntry(TOP.CharStrings, [at.strings], { long: [true] }), dictEntry(TOP.VarStore, [at.store], { long: [true] }),
  ]);
  const topLength = top({ store: 0, strings: 0, fonts: 0 }).length;
  const at = { store: 5 + topLength + subrs.length, strings: 0, fonts: 0 };
  at.strings = at.store + store.length;
  at.fonts = at.strings + strings.length;
  const header = Uint8Array.of(2, 0, 5, topLength >> 8, topLength & 255);
  return concat([header, top(at), subrs, store, strings, fonts(at.fonts + fonts(0).length), priv]);
}
