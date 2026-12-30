// Where a problem's place is in the font as it is now, and what its value has become (docs/design/triage.md, the
// decision of 26 December 2026): open, mended, or not known when what it was on is no longer as it was read.
//
// Everything here is worked out from what it is given; triage.js finds the places and what to compare them with.
//
// Exports: stateOfPlace, heldAt, isOnDrawing, asNamedNow, layerInFont, layerOfRecord, placeWords, readAs, valuesElsewhere, repairOf.

import { glyphNameOf } from '../core/ids.js';
import { pairValue } from '../core/kerning.js';
import { ownIn, putOwn } from '../core/model.js';
import { basename, dirname } from '../formats/filePaths.js';
import { TRANSFORM_KEYS, TRANSFORM_DEFAULTS } from './glif.js';

/** @import { Font, Glyph, Layer, Master, Path } from '../core/types.js' */
/** @typedef {import('./openingReport.js').ReadPlace} ReadPlace */
/** @typedef {'open' | 'mended' | 'not known'} PlaceState */

/**
 * What a place was read as: its layer, the rest of its glyph and of the font when they are held too, and the values on
 * that layer that have a place of their own, as valueKey writes them.
 * @typedef {{ layer?: Layer, glyph?: Glyph, font?: Font, taken: Set<string> }} AsRead
 */

/**
 * The layer a place is on, in the font as it is now. sure: found by a name that is its own, so a value that changed there
 * is this place's; without it another layer can have come there. id: what comes after the master's name, for a layer
 * that is not the master's own, such as s1.
 * @typedef {{ layer?: Layer, sure: boolean, id?: string }} Found
 */

/** The folder of a master's own drawings in its UFO. */
const OWN = 'glyphs';
/** The folder a save gives the k-th smart layer of each glyph (ufo.js). */
const SMART_FOLDER = /^glyphs\.com\.stemma\.smart\.(\d+)_*$/;

/** @param {ReadPlace} place */
const folderOf = (place) => basename(dirname(place.file));
/** Whether a place is on the master's own layer of its glyph. @param {ReadPlace} place */
const isOwn = (place) => folderOf(place) === OWN;

/** A value of a point, an anchor or a component, as AsRead.taken names it. @param {ReadPlace} place */
export const valueKey = (place) => `${place.point ?? place.anchor ?? place.component ?? ''} ${place.at.at(-1)}`;

/** @template {{ id?: string }} T @param {T[] | undefined} list @param {string | undefined} id */
const only = (list, id) => { const held = (list ?? []).filter((x) => x.id === id); return held.length === 1 ? held[0] : undefined; };

/**
 * The layer that a place this open found is on, by the id its reader gave it, in this font or in the font as read.
 * @param {ReadPlace} place @param {Glyph | undefined} glyph @returns {Found}
 */
export function layerInFont(place, glyph) {
  const master = place.master ?? '';
  if (isOwn(place)) return { layer: glyph?.layers[master], sure: true };
  const id = place.layer;
  if (id === undefined) return { sure: false };
  const smart = (glyph?.smartLayers?.[master] ?? []).filter((l) => l.smartId === id);
  return { layer: smart.length ? (smart.length === 1 ? smart[0] : undefined) : glyph?.intermediates?.[id], sure: true, id };
}

/**
 * The layer that a record's place is on. original: the layer as the kept file has it. A smart layer goes by the id in
 * that file, as a save numbers their folders again. Any other goes by its folder, which another layer can have by now.
 * @param {ReadPlace} place @param {Font} font @param {Glyph | undefined} glyph @param {Layer | undefined} original @returns {Found}
 */
export function layerOfRecord(place, font, glyph, original) {
  const master = place.master ?? '', folder = folderOf(place);
  if (isOwn(place)) return { layer: glyph?.layers[master], sure: true };
  if (!original) return { sure: false };
  const smart = glyph?.smartLayers?.[master] ?? [];
  if (original.smartId !== undefined) {
    const named = smart.filter((l) => l.smartId === original.smartId);
    return { layer: named.length === 1 ? named[0] : undefined, sure: true, id: original.smartId };
  }
  const held = /** @type {{ id: string, master: string, layer?: string }[]} */ (font.designspace?.intermediates ?? []).filter((im) => im.master === master && im.layer === folder);
  if (held.length === 1) return { layer: glyph?.intermediates?.[held[0].id], sure: false, id: held[0].id };
  const layer = smart[Number(SMART_FOLDER.exec(folder)?.[1] ?? 0) - 1];
  return { layer, sure: false, id: layer?.smartId };
}

/** @param {Layer | undefined} layer @param {string | undefined} id @returns {Path | undefined} the path with that point, when one point has the id */
function pathOf(layer, id) {
  const held = (layer?.paths ?? []).filter((p) => p.points.some((q) => q.id === id));
  return held.length === 1 && held[0].points.filter((q) => q.id === id).length === 1 ? held[0] : undefined;
}

/** Whether two contours have the same points in the same order: ids and types. @param {Path} a @param {Path} b */
const samePoints = (a, b) => a.closed === b.closed && a.points.length === b.points.length
  && a.points.every((p, i) => { const q = b.points[i]; return p.id === q.id && p.kind === q.kind && p.nodeType === q.nodeType && p.ufoType === q.ufoType; });

/** @param {unknown} a @param {unknown} b */
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether what a place is on is as it was read, but for the values that have a place of their own.
 * @param {ReadPlace} place @param {AsRead} read @param {Layer} now
 */
function stillAsRead(place, { layer, taken }, now) {
  const free = (/** @type {string | undefined} */ id, /** @type {string} */ key) => taken.has(`${id} ${key}`);
  if (place.point !== undefined) {
    const a = pathOf(layer, place.point), b = pathOf(now, place.point);
    return !!a && !!b && samePoints(a, b) && a.points.every((p, i) => (free(p.id, 'x') || p.x === b.points[i].x) && (free(p.id, 'y') || p.y === b.points[i].y));
  }
  if (place.anchor !== undefined) {
    const a = only(layer?.anchors, place.anchor), b = only(now.anchors, place.anchor);
    return !!a && !!b && a.name === b.name && (free(a.id, 'x') || a.x === b.x) && (free(a.id, 'y') || a.y === b.y);
  }
  const a = only(layer?.components, place.component), b = only(now.components, place.component);
  return !!a && !!b && a.base === b.base && same(a.values, b.values) && a.transform.every((v, i) => free(a.id, TRANSFORM_KEYS[i]) || v === b.transform[i]);
}

/** The number at a place of a layer, or undefined. @param {ReadPlace} place @param {Layer | undefined} layer @returns {number | undefined} */
function numberOn(place, layer) {
  const key = place.at.at(-1) ?? '';
  if (place.point !== undefined) { const p = pathOf(layer, place.point)?.points.find((q) => q.id === place.point); return key === 'x' ? p?.x : p?.y; }
  if (place.anchor !== undefined) { const a = only(layer?.anchors, place.anchor); return key === 'x' ? a?.x : a?.y; }
  if (place.component !== undefined) return only(layer?.components, place.component)?.transform[TRANSFORM_KEYS.indexOf(key)];
  return place.at[0] === 'advance' ? (key === 'width' ? layer?.width : layer?.height) : undefined;
}

/** @param {boolean} unchanged @param {boolean} [sure] @returns {PlaceState} */
const openOr = (unchanged, sure = true) => (unchanged ? 'open' : sure ? 'mended' : 'not known');

/** What of a glyph its other layers and its name have no part in. @param {Glyph | undefined} g */
const fieldsOf = (g) => { if (!g) return g; const { name, layers, smartLayers, intermediates, ...rest } = g; return rest; };
/** What of a layer the outline, the anchors, the components and the width have no part in. @param {Layer | undefined} l */
const settingsOf = (l) => { if (!l) return l; const { glyph, width, height, paths, components, anchors, seq, idEpoch, ...rest } = l; return rest; };

/** @param {ReadPlace} place @param {AsRead | null} read @param {Font} font @param {Glyph | undefined} glyph @param {Found} found @returns {PlaceState} */
function stateInGlyph(place, read, font, glyph, { layer, sure }) {
  if (!glyph || !layer) return 'not known';
  const [what, key = ''] = place.at;
  if (what === 'point' || what === 'anchor' || what === 'component') return read && stillAsRead(place, read, layer) ? openOr(numberOn(place, layer) === place.used, sure) : 'not known';
  if (what === 'advance') return openOr(numberOn(place, layer) === place.used, sure);
  // A code point was left out of the glyph's list, which its source at the default place gives (ufo.js).
  if (what === 'unicode') return read?.glyph ? openOr(same(read.glyph.unicodes ?? [], glyph.unicodes ?? []), !!read.font || place.master === font.defaultMaster) : 'not known';
  // The next treatment attached gets the id of one that was left out, so only a layer whose treatments are as read tells.
  if (what === 'lib' && key === 'com.stemma.treatments') return read && same(read.layer?.treatments, layer.treatments) ? 'open' : 'not known';
  if (what === 'lib' && !key.startsWith('com.stemma.')) return openOr(layer.lib?.[key] === undefined, sure);
  // The rest are settings with no one value to look at, so they are open as long as none of them changed.
  return read?.font && same(settingsOf(read.layer), settingsOf(layer)) && same(fieldsOf(read.glyph), fieldsOf(glyph)) ? 'open' : 'not known';
}

/** A glyph's file is missing. @param {ReadPlace} place @param {AsRead | null} read @param {Font} font @param {Glyph | undefined} glyph @returns {PlaceState} */
function stateOfMissing(place, read, font, glyph) {
  if (isOwn(place)) {
    // A glyph that no master had has no id: only the name that the list gives it.
    if (place.glyph === undefined) {
      const name = place.at[0] ?? '', now = Object.hasOwn(font.glyphs, name) ? font.glyphs[name] : undefined;
      // One that was read under another name is not the one that is missing. A record does not say which there were.
      return openOr(!now, !!read?.font && glyphNameOf(read.font, now?.id) === null);
    }
    return glyph ? openOr(!glyph.layers[place.master ?? '']) : 'not known';
  }
  if (!glyph || !read?.glyph) return 'not known';
  if (place.layer !== undefined) return openOr(!glyph.intermediates?.[place.layer]);
  // Nothing names a smart layer that was never read.
  const ids = (/** @type {Glyph} */ g) => (g.smartLayers?.[place.master ?? ''] ?? []).map((l) => l.smartId);
  return same(ids(read.glyph), ids(glyph)) ? 'open' : 'not known';
}

/** The master's font info that a save writes from somewhere else than ufo.fontinfo, or not at all as it was read. */
const NOT_IN_INFO = ['familyName', 'styleName', 'postscriptBlueValues', 'postscriptOtherBlues'];
const METRICS = ['ascender', 'descender', 'xHeight', 'capHeight'];

/** What a plist of a master holds at a place, in a list, or null when there is no one value to look at. @param {ReadPlace} place @param {Font} font @param {Master} m @returns {unknown[] | null} */
function heldInMaster({ file, at }, font, m) {
  const [key, second] = at, name = basename(file);
  if (name === 'kerning.plist' && at.length === 2) return [pairValue(m.kerning, key, second)];
  if (at.length !== 1) return null;
  if (name === 'kerning.plist') return [m.kerning?.[key]];
  if (name === 'groups.plist') return [m.groups?.[key]];
  if (name === 'lib.plist') return [m.ufo?.lib?.[key]];
  if (name !== 'fontinfo.plist' || NOT_IN_INFO.includes(key)) return null;
  if (key === 'unitsPerEm') return [font.unitsPerEm];
  return [METRICS.includes(key) ? m.metrics?.[key] : m.ufo?.fontinfo?.[key]];
}

/** Whether a place is the kerning of a pair. @param {ReadPlace} place */
const isPair = ({ file, at }) => basename(file) === 'kerning.plist' && at.length === 2;

/** Whether a place is all the kerning of one glyph or group. @param {ReadPlace} place */
const isRow = ({ file, at }) => basename(file) === 'kerning.plist' && at.length === 1;

/** Whether a place goes by names: the kerning of a pair, or all of one glyph's. @param {ReadPlace} place */
const goesByName = ({ file, at }) => basename(file) === 'kerning.plist' && at.length > 0;

/**
 * A place by the names the font has now, or null when a glyph or a group it names is gone. The kerning file names its glyphs,
 * and a glyph can have another name since. A name nothing had is not that of a glyph read under another. named: whether the font as read says which glyphs those were; a record does not.
 * @param {ReadPlace} place @param {AsRead | null} read @param {Font} font @returns {{ place: ReadPlace | null, named: boolean }}
 */
export function asNamedNow(place, read, font) {
  if (!goesByName(place) || !read?.font) return { place, named: !goesByName(place) };
  const { font: was } = read, groups = (/** @type {Font} */ f) => f.masters.find((m) => m.id === place.master)?.groups ?? {};
  const at = place.at.map((name) => {
    if (Object.hasOwn(was.glyphs, name)) return glyphNameOf(font, was.glyphs[name].id, name);
    if (Object.hasOwn(groups(was), name)) return Object.hasOwn(groups(font), name) ? name : null;
    return Object.hasOwn(font.glyphs, name) && glyphNameOf(was, font.glyphs[name].id) !== null ? null : name;
  });
  return { place: at.every((x) => x !== null) ? { ...place, at } : null, named: true };
}

/** The axis that a way through the designspace leads to, in the font it was read into. @param {string[]} at @param {Font} font */
function axisOf(at, font) {
  if (at[0] !== 'axes' || at[1] !== 'axis') return null;
  const nth = at[2] === 'place' ? Number(at[3]) : 1, key = at.at(-1);
  const axis = /** @type {{ tag: string }[]} */ (font.designspace?.axes ?? [])[nth - 1];
  return axis && at.length === (at[2] === 'place' ? 5 : 3) ? { tag: axis.tag, key: key ?? '' } : null;
}

/** @param {ReadPlace} place @param {AsRead | null} read @param {Font} font @param {boolean} sure @returns {PlaceState} */
function stateInFont(place, read, font, sure) {
  if (place.master !== undefined && place.file.endsWith('.plist')) {
    const m = font.masters.find((x) => x.id === place.master);
    if (!m) return 'not known';
    // A row that held something else than pairs left nothing to compare: pairs that are there now may be others'.
    if (isRow(place)) return Object.keys(m.kerning?.[place.at[0]] ?? {}).length ? 'not known' : 'open';
    const held = heldInMaster(place, font, m);
    if (held) return openOr(held[0] === place.used, sure);
    return read?.font && same(read.font.masters.find((x) => x.id === m.id), m) ? 'open' : 'not known';
  }
  if (!read?.font || !place.file.endsWith('.designspace')) return 'not known';
  const axis = axisOf(place.at, read.font);
  if (axis) {
    const held = /** @type {Record<string, unknown>[]} */ (font.designspace?.axes ?? []).filter((a) => a.tag === axis.tag);
    if (['minimum', 'maximum', 'default'].includes(axis.key)) return held.length === 1 ? openOr(held[0][axis.key] === place.used) : 'not known';
  }
  const places = (/** @type {Font} */ f) => f.masters.map((m) => [m.id, m.location]);
  return same(read.font.designspace, font.designspace) && same(places(read.font), places(font)) ? 'open' : 'not known';
}

/**
 * How a place that has a value to mend is now.
 * @param {ReadPlace} place of kind unread or missing
 * @param {{ font: Font, glyph?: Glyph, found: Found, read: AsRead | null }} now found.sure: whether its names are its own; glyph: the one the place names, by its id; read: null when there is nothing to compare with
 * @returns {PlaceState}
 */
export function stateOfPlace(place, { font, glyph, found, read }) {
  if (place.kind === 'missing') return stateOfMissing(place, read, font, glyph);
  return place.file.endsWith('.glif') ? stateInGlyph(place, read, font, glyph, found) : stateInFont(place, read, font, found.sure);
}

/** Whether a place is a number of a point, an anchor or a component, which drawing can leave not known. @param {ReadPlace} place */
export const isOnDrawing = (place) => place.kind === 'unread' && (place.point !== undefined || place.anchor !== undefined || place.component !== undefined);

/** @param {ReadPlace} place @param {Font} font @param {Master} m */
function heldOfMaster(place, font, m) {
  const [key] = place.at, info = m.ufo?.fontinfo;
  if (!place.at.length) return [m];
  if (basename(place.file) === 'fontinfo.plist' && NOT_IN_INFO.includes(key)) {
    // What a save writes there: the blues from the zones, where it has them, and the names from the font's.
    return key.startsWith('postscript') ? [m.zones, info?.postscriptBlueValues, info?.postscriptOtherBlues] : [font.familyName, m.name, info?.[key]];
  }
  return heldInMaster(place, font, m) ?? heldInMaster({ ...place, at: [key] }, font, m) ?? [m];
}

/**
 * What a place holds now, for a word on it (triageWords.js): its number, null when what it was on is gone, or the smallest part
 * of the font that it is about: a glyph's settings, one key of a master's file, the places in the designspace.
 * @param {ReadPlace} place @param {{ font: Font, glyph?: Glyph, found: Found }} now @returns {number | null | { of: unknown[] }}
 */
export function heldAt(place, { font, glyph, found: { layer } }) {
  const { at, file, master = '' } = place, [what, key = ''] = at;
  if (place.kind === 'missing') {
    if (place.glyph === undefined) return { of: [Object.hasOwn(font.glyphs, what ?? '')] };
    if (!glyph) return null;
    return { of: isOwn(place) ? [!!glyph.layers[master]] : [(glyph.smartLayers?.[master] ?? []).map((l) => l.smartId), Object.keys(glyph.intermediates ?? {}).length] };
  }
  if (file.endsWith('.glif')) {
    if (!glyph || !layer) return null;
    if (isOnDrawing(place) || what === 'advance') return numberOn(place, layer) ?? null;
    if (what === 'unicode') return { of: [glyph.unicodes ?? []] };
    if (what === 'lib' && key === 'com.stemma.treatments') return { of: [layer.treatments ?? []] };
    if (what === 'lib' && !key.startsWith('com.stemma.')) return { of: [layer.lib?.[key]] };
    return { of: [settingsOf(layer), fieldsOf(glyph)] };
  }
  if (place.master !== undefined && file.endsWith('.plist')) {
    const m = font.masters.find((x) => x.id === master);
    return m ? { of: heldOfMaster(place, font, m) } : null;
  }
  const layers = /** @type {{ master: string, location: unknown }[]} */ (font.designspace?.intermediates ?? []), m = font.masters.find((x) => x.id === master);
  // A layer's place names its master too, and a record does not say which layer it is.
  if (what === 'sources' && m) return { of: [m.location, layers.filter((im) => im.master === m.id).map((im) => im.location)] };
  if (what === 'sources' && master) return null;
  return { of: what === 'axes' ? [font.designspace?.axes] : [font.designspace, font.masters.map((x) => [x.id, x.location]), layers.map((im) => [im.master, im.location])] };
}

/** A place in words: what it is of, by the names the font has now. @param {ReadPlace} place @param {{ font: Font, glyph?: Glyph, id?: string }} now @returns {string} */
export function placeWords(place, { font, glyph, id }) {
  const master = font.masters.find((m) => m.id === place.master)?.name, at = place.at;
  const named = id ?? place.layer, other = place.file.endsWith('.glif') && !isOwn(place) && named === undefined;
  const where = master && (named !== undefined ? `${master}~${named}` : other ? `a layer of ${master}` : master);
  const layer = [glyph?.name ?? (place.glyph === undefined ? undefined : 'a glyph that is gone'), where].filter(Boolean).join(' in ');
  const of = layer ? ` of ${layer}` : '', on = glyph && where && !other ? `${glyph.name}/${where}/${place.point}` : '';
  if (place.kind === 'missing') return `the file of ${glyph?.name ?? at[0]}${master ? ` in ${master}` : ''}`;
  if (place.point !== undefined) return `the ${at.at(-1)} of ${on || `${place.point}${of}`}`;
  if (place.anchor !== undefined) return `the ${at.at(-1)} of anchor ${only(glyph?.layers[place.master ?? '']?.anchors, place.anchor)?.name || place.anchor}${of}`;
  if (place.component !== undefined) return `the ${at.at(-1)} of component ${place.component}${of}`;
  if (at[0] === 'advance') return `the ${at[1]}${of}`;
  if (at[0] === 'unicode') return `a code point${of}`;
  if (isPair(place)) return `the kerning of ${at[0]} and ${at[1]}${master ? ` in ${master}` : ''}`;
  return at.length ? `${at.filter((x) => x !== 'place').join(' ')}${of || ` in ${basename(place.file)}`}` : `${basename(place.file)}${of}`;
}

/** Digits past this are no design of a glyph: a coordinate in a font's own tables is a 16-bit number. */
const FAR = 32767;

/**
 * The number that a text most likely meant, when only letters that look like digits, or a decimal comma, keep it from being
 * one; null for any other text. A comma before three digits can be either kind, so it is no answer.
 * @param {string | undefined} was @returns {{ value: number, how: string } | null}
 */
export function readAs(was) {
  if (was === undefined || !/\d/.test(was)) return null;
  const text = was.trim(), /** @type {string[]} */ how = [];
  let t = text;
  if (/[oO]/.test(t)) { t = t.replace(/[oO]/g, '0'); how.push('the letter O as zero'); }
  if (/[lI]/.test(t)) { t = t.replace(/[lI]/g, '1'); how.push(`the letter ${/l/.test(text) ? 'l' : 'I'} as one`); }
  if (/^[\u2212\u2013]/.test(t)) { t = `-${t.slice(1)}`; how.push('the dash as a minus'); }
  if (/^[-+]?\d+,\d+$/.test(t) && !/,\d{3}$/.test(t)) { t = t.replace(',', '.'); how.push('the comma as a decimal point'); }
  const value = /^[-+]?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
  return how.length && Math.abs(value) <= FAR ? { value, how: `reading ${how.join(' and ')}` } : null;
}

/**
 * The value the other masters have at the same place, by master name, for whoever has to choose one. Of a point, only
 * where the contour has the same points in the same order.
 * @param {ReadPlace} place @param {{ font: Font, glyph?: Glyph, layer?: Layer }} now @returns {Record<string, number>}
 */
export function valuesElsewhere(place, { font, glyph, layer }) {
  /** @type {Record<string, number>} */
  const out = {};
  const mine = pathOf(layer, place.point), anchor = only(layer?.anchors, place.anchor), component = only(layer?.components, place.component);
  for (const m of font.masters) {
    if (m.id === place.master) continue;
    const other = glyph?.layers[m.id];
    /** @type {unknown} */
    let v;
    if (isPair(place)) v = ownIn(ownIn(m.kerning, place.at[0]), place.at[1]);
    else if (place.point !== undefined) { const path = pathOf(other, place.point); v = mine && path && samePoints(mine, path) ? numberOn(place, other) : undefined; }
    else if (place.anchor !== undefined) v = only(other?.anchors, place.anchor)?.name === anchor?.name ? numberOn(place, other) : undefined;
    else if (place.component !== undefined) v = only(other?.components, place.component)?.base === component?.base ? numberOn(place, other) : undefined;
    else v = numberOn(place, other);
    if (typeof v === 'number') putOwn(out, m.name, v);
  }
  return out;
}

/** @typedef {{ op: string, glyph?: string, master?: string, args: Record<string, unknown> }} RepairStep */

/**
 * The step that puts a value at an open place, or null when no operation of a font's drawing or kerning does.
 * @param {ReadPlace} place @param {number} value @param {{ font: Font, glyph?: Glyph, layer?: Layer, id?: string }} now @returns {RepairStep | null}
 */
export function repairOf(place, value, { font, glyph, layer, id }) {
  const m = font.masters.find((x) => x.id === place.master), key = place.at.at(-1) ?? '';
  if (!m) return null;
  const called = font.masters.filter((x) => x.name === m.name).length > 1 ? m.id : m.name;
  if (isPair(place)) {
    const there = place.at.every((name) => Object.hasOwn(font.glyphs, name) || Object.hasOwn(m.groups ?? {}, name));
    return there ? { op: 'setKerningPair', args: { first: place.at[0], second: place.at[1], value, masters: [called] } } : null;
  }
  if (!glyph || !layer) return null;
  const on = { glyph: glyph.name, master: id === undefined ? called : `${called}~${id}` };
  if (place.at[0] === 'advance') return key === 'width' && value >= 0 ? { op: 'setWidth', ...on, args: { width: value } } : null;
  const was = numberOn(place, layer);
  if (was === undefined) return null;
  if (place.point !== undefined) return { op: 'moveNodes', ...on, args: { ids: [place.point], dx: key === 'x' ? value - was : 0, dy: key === 'y' ? value - was : 0, keepHandles: false } };
  if (place.anchor !== undefined) return { op: 'setAnchor', ...on, args: { id: place.anchor, [key]: value } };
  const c = only(layer.components, place.component);
  // One that follows an anchor is placed by it, and the operation refuses to move it.
  if (!c || (c.bind?.mode === 'live' && c.bind.anchor)) return null;
  return { op: 'setComponentTransform', ...on, args: { id: c.id, transform: TRANSFORM_KEYS.map((k, i) => (k === key ? value : c.transform[i] ?? TRANSFORM_DEFAULTS[i])) } };
}
