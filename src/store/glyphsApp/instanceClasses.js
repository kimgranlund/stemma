// The weight and width class of a .glyphs instance, kept in its <lib> in the designspace.
//
// Glyphs has each class twice: a field with a name or a number (weightClass = SemiBold), and a custom parameter with
// a number. Neither is worked out from the instance's place, so both are kept as they were written. The lib keys
// are the ones glyphsLib 6.17.2 writes and reads (builder/instances.py and constants.py, read 31 December 2026).
//
//   classLib(inst)        -> the lib of an instance of the parsed file, or null
//   classesOfInstance(xml) -> { fields, customParameters } for writeGlyphs.js, from the elements inside an <instance>

import { fromElement } from '../../formats/plist.js';
import { firstElement, parseXML } from '../../formats/xml.js';

/** @import { GlyphsInstance, GlyphsParam } from './types.js' */

const PREFIX = 'com.schriftgestaltung.';
/** The field and the parameter of each class, and the lib key of the field. */
const CLASSES = /** @type {const} */ ([['weightClass', `${PREFIX}weight`], ['widthClass', `${PREFIX}width`]]);
const PARAMS = `${PREFIX}customParameters`;
/** @type {ReadonlySet<string>} */
const NAMES = new Set(CLASSES.map(([name]) => name));

const isClass = (/** @type {unknown} */ v) => typeof v === 'string' || typeof v === 'number';
/** A number where the text says no more than the number does. @param {unknown} v */
const plain = (v) => (typeof v === 'string' && v !== '' && String(Number(v)) === v && Number.isFinite(Number(v)) ? Number(v) : v);

/** Whether an instance's custom parameter is a class that classLib keeps: one that is on, with a name or a number. @param {GlyphsParam} p */
export const isKeptClass = (p) => NAMES.has(p.name) && String(p.disabled ?? '0') !== '1' && isClass(p.value);

/** @param {GlyphsInstance} inst @returns {Record<string, unknown> | null} */
export function classLib(inst) {
  /** @type {Record<string, unknown>} */
  const lib = {};
  for (const [name, key] of CLASSES) if (isClass(inst[name])) lib[key] = plain(inst[name]);
  const params = (inst.customParameters ?? []).filter(isKeptClass).map((p) => [p.name, plain(p.value)]);
  if (params.length) lib[PARAMS] = params;
  return Object.keys(lib).length ? lib : null;
}

/** @param {string[] | undefined} children the elements inside an <instance>, as text @returns {{ fields: Record<string, unknown>, customParameters: GlyphsParam[] }} */
export function classesOfInstance(children) {
  const none = { fields: {}, customParameters: [] };
  const xml = (children ?? []).find((x) => /^\s*<lib[\s>]/.test(x));
  if (!xml) return none;
  /** @type {Record<string, unknown>} */
  let lib;
  try { const dict = firstElement(parseXML(xml), 'dict'); lib = dict ? fromElement(dict) : {}; } catch { return none; }
  const params = /** @type {unknown[]} */ (Array.isArray(lib[PARAMS]) ? lib[PARAMS] : []);
  return {
    fields: Object.fromEntries(CLASSES.filter(([, key]) => isClass(lib[key])).map(([name, key]) => [name, lib[key]])),
    customParameters: params.flatMap((p) => (Array.isArray(p) && isKeptClass({ name: p[0], value: p[1] }) ? [{ name: p[0], value: p[1] }] : [])),
  };
}
