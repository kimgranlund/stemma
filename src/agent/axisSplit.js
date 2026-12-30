// Whether accepting part of a proposal would part a smart part's axis from the values that placements set on it (#1162): the axis renamed,
// deleted, made or given a smaller range in the part, and the values not following in a glyph that is left out, or the other way round. Such a
// value reaches nothing or another axis, or is lost, and the glyph is drawn another way. Which axis has a name after the edit is read from the
// steps, as an axis has no id and the fonts alone cannot tell; of a part put back from a checkpoint, from its axes and its layers' places (#1177); the
// rest is read from the fonts.
//
//   splitAxes(font.glyphs, after, changes, proposal)  -> [{ host: 'h', part: '_part.stem', axis: 'height' }]
import { everyLayer, ownIn } from '../core/model.js';
import { layerLocation } from '../core/smart.js';
import { registry } from '../kernel/index.js';
/** @import { Glyph } from '../core/types.js' */

/** Glyphs by name; null for one that goes. @typedef {Record<string, Glyph | null | undefined>} Glyphs */
/** An axis of a glyph. @typedef {{ name: string, min: number, max: number }} Axis */
/** The steps of a proposal, and for each step on the font the glyph that each name it gives means then. @typedef {{ steps?: { op: string, args: { glyph?: string, name?: string, rename?: string, glyphs?: Glyphs } }[], naming?: { ids?: Record<string, string | undefined> }[], glyphsThen?: Glyphs }} Steps */
/** A placement of a part, both by id. @typedef {{ host: string, part: string, values: Record<string, number> }} Placement */

const idOf = (/** @type {string} */ name, /** @type {Glyph} */ g) => g.id ?? name;

/** The axes of each glyph, by id. @param {Glyphs} glyphs @returns {Map<string, Map<string, Axis>>} */
const axesIn = (glyphs) => new Map(Object.entries(glyphs).flatMap(([name, g]) => (g ? [[idOf(name, g), new Map((g.axes ?? []).map((a) => [a.name, a]))]] : [])));

/** The placements of these parts, by what each is. @param {Glyphs} glyphs @param {Set<string>} parts by id @returns {Map<string, Placement>} */
function placementsOf(glyphs, parts) {
  /** @type {Map<string, Placement>} */
  const out = new Map();
  for (const [name, g] of Object.entries(glyphs)) for (const [target, layer] of g ? everyLayer(g) : []) for (const c of layer.components ?? []) {
    const base = Object.hasOwn(glyphs, c.base) ? glyphs[c.base] : null, part = base && idOf(c.base, base);
    if (g && part && parts.has(part)) out.set(JSON.stringify([idOf(name, g), target, c.id, part]), { host: idOf(name, g), part, values: c.values ?? {} });
  }
  return out;
}

/** Whether a value is past an end of its axis. @param {number} value @param {Axis | undefined} axis */
const past = (value, axis) => !!axis && (value < axis.min || value > axis.max);

/**
 * What a name stands for in a part: where its axis runs, where each master layer sits on it, and the smart layers that sit off it there. One
 * that sits with its master layer says nothing of the axis. A checkpoint can list its layers in another order.
 * @param {Glyph} g @param {Glyph} other the part as it is on the other side: a master only one side has is left out @param {string} name
 */
const standsFor = (g, other, name) => JSON.stringify([(g.axes ?? []).filter((a) => a.name === name).map((a) => [a.min, a.max]),
  Object.entries(g.layers).filter(([id]) => other.layers[id]).map(([id, master]) => {
    const home = layerLocation(g, master)[name];
    return [id, home, (g.smartLayers?.[id] ?? []).map((l) => [l.smartId, layerLocation(g, l, master)[name]]).filter(([, at]) => at !== home).sort()];
  }).sort()]);

/**
 * The names that may stand for another axis in a part put back than in the font, each with the name its axis has there, or null where that
 * cannot be told. A restore says nothing of an axis, but a part keeps its axes in the order they were made, and one keeps its place under a new
 * name. So a name in the same place, among as many axes, is taken for the same axis. Any other may be another's, unless its range and its
 * layers' places are the same: then it does what it did.
 * @param {Glyph} now @param {Glyph} back @returns {Map<string, string | null>}
 */
function movedNames(now, back) {
  const [was, will] = [now, back].map((g) => (g.axes ?? []).map((a) => a.name)), same = was.length === will.length;
  return new Map(will.flatMap((n, i) => (!was.includes(n) || standsFor(now, back, n) === standsFor(back, now, n) ? [] : [[n, same ? was[i] : null]])));
}

/**
 * Whether the steps leave an axis name on another axis than the one that had it. (withAxesOf in takenBack.js walks the same steps for the
 * names a value goes through; this one follows the axes, so deletes count too.) One restored has the axes it was saved with (movedNames).
 * @param {Glyphs} now @param {Steps} proposal @returns {Map<string, Map<string, string | null>>} a part's id -> each name a step gave or took -> the name its axis had before, null where that axis has the name no more
 */
function originsOf(now, { steps = [], naming = [], glyphsThen = {} }) {
  /** @type {Map<string, Map<string, string | null>>} */
  const out = new Map();
  /** @type {Map<string, string | undefined>} the id behind each name that the steps so far gave */
  const given = new Map();
  const parts = new Map(Object.entries(now).flatMap(([name, g]) => (g?.axes?.length ? [[idOf(name, g), g]] : [])));
  let fontStep = 0;
  for (const { op, args } of steps) {
    if (registry.get(op).scope !== 'font') continue;
    const { ids = {} } = naming[fontStep++] ?? {}, { glyph = '', name: axis = '' } = args, id = given.has(glyph) ? given.get(glyph) : glyphsThen[glyph]?.id;
    if (op === 'restoreGlyphs') for (const [name, g] of Object.entries(args.glyphs ?? {})) {
      if (!g) continue;
      const at = idOf(name, g), was = parts.get(at), moved = was ? movedNames(was, g) : null;
      if (moved?.size) out.set(at, moved); else out.delete(at);
    }
    if (id && ['setGlyphAxis', 'deleteGlyphAxis'].includes(op)) { // a new axis needs none: it had no axis's name, or one that was taken from it here
      const names = out.get(id) ?? new Map(), from = names.has(axis) ? names.get(axis) ?? null : axis;
      out.set(id, names);
      if (op === 'deleteGlyphAxis') names.set(axis, null);
      else if (args.rename !== undefined) names.set(axis, null).set(args.rename, from);
    }
    for (const [name, its] of Object.entries(ids)) given.set(name, its);
  }
  return out;
}

/**
 * The placements that a part of an edit would part from their part's axis, where neither the font nor the whole edit does.
 * @param {Glyphs} now @param {Glyphs} after the glyphs the whole edit changes @param {Glyphs} changes those of them that were picked @param {Steps} proposal
 * @returns {{ host: string, part: string, axis: string }[]} by id, each once
 */
export function splitAxes(now, after, changes, proposal) {
  const whole = { ...now, ...after }, origins = originsOf(now, proposal);
  const [axesNow, axesAll] = [now, whole].map(axesIn);
  // Only a part whose axes the whole edit changes can be parted from its values, so most edits end here.
  const parts = new Set([...axesAll].filter(([id, axes]) => axesNow.has(id) && (origins.has(id) || JSON.stringify([...axes]) !== JSON.stringify([...axesNow.get(id) ?? []]))).map(([id]) => id));
  if (!parts.size) return [];
  const picked = axesIn(changes), [had, all, lands] = [now, whole, { ...now, ...changes }].map((glyphs) => placementsOf(glyphs, parts));
  /** @type {Map<string, { host: string, part: string, axis: string }>} */
  const out = new Map();
  for (const [key, { host, part: of, values }] of lands) {
    const was = had.get(key)?.values ?? {}, will = all.get(key)?.values ?? {}, names = origins.get(of);
    for (const axis of new Set([values, was, will].flatMap(Object.keys))) {
      const [before, after] = [axesNow, axesAll].map((axes) => axes.get(of)?.get(axis)), value = ownIn(values, axis);
      // Left past the end of a range made smaller, where the whole moves it in. One set past the end on purpose is allowed.
      const left = picked.has(of) && value !== undefined && value !== ownIn(will, axis) && past(value, after) && !past(value, before);
      // The name is another axis's in the whole, or was no axis's, or is none's.
      const other = !before !== !after || (!!before && names?.has(axis) && names.get(axis) !== axis);
      // Where the axis lives on under another name, its value was cleared on purpose, or is told by that name.
      const cleared = value === undefined && [...names?.values() ?? []].includes(axis);
      // The axis is the whole's and a value is there that is not, or the axis is the font's and the value is not.
      const mixed = other && (picked.has(of) ? value !== undefined && value !== ownIn(will, axis) : value !== ownIn(was, axis) && !cleared);
      if (left || mixed) out.set(JSON.stringify([host, of, axis]), { host, part: of, axis });
    }
  }
  return [...out.values()];
}
