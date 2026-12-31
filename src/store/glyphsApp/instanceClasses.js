// The weight and width class of a .glyphs instance, kept in its <lib> in the designspace.
//
// Glyphs has each class twice: a field, and a custom parameter with a number. The field is a name in format 2
// (weightClass = SemiBold) and a whole number in format 3, which is what is written (GlyphsFileFormatv2.md and
// GlyphsFileFormatv3.md of Glyphs' GlyphsSDK, checked 31 December 2026). Neither is worked out from
// the instance's place, so both are kept as they were written. The lib keys are the ones glyphsLib 6.17.2 writes and reads (builder/instances.py and constants.py, read 31 December 2026).
//
//   classLib(inst)        -> the lib of an instance of the parsed file, or null
//   classesOfInstance(xml) -> { fields, customParameters, left } for writeGlyphs.js, from the elements inside an <instance>
//   classOfName(field, name) -> the number of a class by its name, for axes.js too

import { fromElement, plainNumbers } from '../../formats/plist.js';
import { firstElement, parseXML } from '../../formats/xml.js';

/** @import { GlyphsInstance, GlyphsParam } from './types.js' */

const PREFIX = 'com.schriftgestaltung.';
/** The field and the parameter of each class, and the lib key of the field. */
const CLASSES = /** @type {const} */ ([['weightClass', `${PREFIX}weight`], ['widthClass', `${PREFIX}width`]]);
const PARAMS = `${PREFIX}customParameters`;
/** @type {ReadonlySet<string>} */
const NAMES = new Set(CLASSES.map(([name]) => name));

/** @type {Record<string, number>} */
const WEIGHT_CODES = { Thin: 100, ExtraLight: 200, UltraLight: 200, Light: 300, Normal: 400, Regular: 400, Medium: 500, DemiBold: 600, SemiBold: 600, Bold: 700, UltraBold: 800, ExtraBold: 800, Black: 900, Heavy: 900 };
/** @type {Record<string, number>} */
const WIDTH_CODES = { 'Ultra Condensed': 1, 'Extra Condensed': 2, Condensed: 3, SemiCondensed: 4, 'Medium (normal)': 5, 'Semi Expanded': 6, Expanded: 7, 'Extra Expanded': 8, 'Ultra Expanded': 9 };

/** The number of a class by its name, however it is spaced; undefined for a name that is none. @param {'weightClass' | 'widthClass'} field @param {unknown} name @returns {number | undefined} */
export function classOfName(field, name) {
  const close = (/** @type {unknown} */ v) => String(v).replace(/\s+/g, '');
  return Object.entries(field === 'weightClass' ? WEIGHT_CODES : WIDTH_CODES).find(([k]) => close(k) === close(name))?.[1];
}
const fits = (/** @type {unknown} */ v) => typeof v === 'number' && v >= 0 && v <= 0xffff;
/** A class as a field of format 3 can hold it, a whole number of 16 bits, or undefined. "Medium" is also a width in format 2. @param {'weightClass' | 'widthClass'} field @param {unknown} v */
function fieldNumber(field, v) {
  const at = typeof v !== 'string' ? v : /^\d+(\.0*)?$/.test(v) ? Number(v) : field === 'widthClass' && v === 'Medium' ? 5 : classOfName(field, v);
  return Number.isInteger(at) && fits(at) ? /** @type {number} */ (at) : undefined;
}

/** The number a parameter gives, read as axes.js reads it: whole units of a number, nothing for a name, and a width from 1 to 9. @param {'weightClass' | 'widthClass'} field @param {unknown} v */
function parameterNumber(field, v) {
  const at = Math.trunc(Number(v));
  return fits(at) && (field === 'weightClass' || (at >= 1 && at <= 9)) ? at : undefined;
}

/** A name or a number. */
export const isClass = (/** @type {unknown} */ v) => typeof v === 'string' || typeof v === 'number';
/** A number where the text says no more than the number does. @param {unknown} v */
const plain = (v) => (typeof v === 'string' && v !== '' && String(Number(v)) === v && Number.isFinite(Number(v)) ? Number(v) : v);

/** Whether an instance's custom parameter is a class that classLib keeps: one that is on, with a name or a number. @param {GlyphsParam} p */
export const isKeptClass = (p) => NAMES.has(p.name) && String(p.disabled ?? '0') !== '1' && isClass(p.value);

/** A name, or a number as text that a class can have. @param {unknown} v */
const isText = (v) => typeof v === 'string' && v !== '' && (Number.isNaN(Number(v)) || fits(Number(v)));

/** The class fields an instance has. @param {GlyphsInstance} inst */
export const classFields = (inst) => CLASSES.map(([name]) => name).filter((name) => inst[name] != null);

/** @param {GlyphsInstance} inst @returns {Record<string, unknown> | null} */
export function classLib(inst) {
  /** @type {Record<string, unknown>} */
  const lib = {};
  for (const [name, key] of CLASSES) if (isClass(inst[name])) lib[key] = plain(inst[name]);
  const params = (inst.customParameters ?? []).filter(isKeptClass).map((p) => [p.name, plain(p.value)]);
  if (params.length) lib[PARAMS] = params;
  return Object.keys(lib).length ? lib : null;
}

/** @param {string[] | undefined} children the elements inside an <instance>, as text @returns {{ fields: Record<string, number>, customParameters: GlyphsParam[], left: string[] }} left: the classes the file has no number for */
export function classesOfInstance(children) {
  const none = { fields: {}, customParameters: [], left: [] };
  const xml = (children ?? []).find((x) => /^\s*<lib[\s>]/.test(x));
  if (!xml) return none;
  /** @type {Record<string, unknown>} */
  let lib;
  try { const dict = firstElement(parseXML(xml), 'dict'); lib = dict ? plainNumbers(fromElement(dict)) : {}; } catch { return none; }
  /** @type {GlyphsParam[]} */
  const customParameters = [];
  /** @type {Record<string, number>} */
  const fields = {};
  /** @type {string[]} */
  const left = [];
  const leave = (/** @type {string} */ name, /** @type {unknown} */ v) => left.push(`${name} ${JSON.stringify(typeof v === 'number' ? String(v) : v)}`);
  for (const p of /** @type {unknown[]} */ (Array.isArray(lib[PARAMS]) ? lib[PARAMS] : [])) {
    if (!Array.isArray(p) || !NAMES.has(p[0])) continue;
    if (isKeptClass({ name: p[0], value: p[1] }) && (fits(p[1]) || isText(p[1]))) customParameters.push({ name: p[0], value: p[1] }); else leave(p[0], p[1]);
  }
  for (const [name, key] of CLASSES) {
    // The parameter says the class more exactly than the name beside it, and format 3 has that number in the field.
    const n = parameterNumber(name, customParameters.find((p) => p.name === name)?.value) ?? fieldNumber(name, lib[key]);
    if (n !== undefined) fields[name] = n; else if (lib[key] !== undefined) leave(name, lib[key]);
  }
  return { fields, customParameters, left };
}
