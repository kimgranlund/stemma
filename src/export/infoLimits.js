// What a font's tables hold of a UFO's font info, and the refusal that names a value they cannot hold (#966). A bit past
// the last one set another bit, a list of the wrong length moved every field after it, and a number past 16 bits stopped
// the export with words that named neither the key nor the master.
//
// The limits are those of the fields the values are written in: https://learn.microsoft.com/en-us/typography/opentype/spec/os2,
// .../head and .../hhea, and of the keys: https://unifiedfontobject.org/versions/ufo3/fontinfo.plist/ (both read 25 December 2026).
//
// Exports: infoList, checkInfoValues, checkInfoNumbers, gaspRanges, openEndedGasp.

import { num } from '../formats/plist.js';

/** A list of numbers in the font info, or undefined where there is none or it is empty. @param {any} v @returns {number[] | undefined} */
export const infoList = (v) => (Array.isArray(v) && v.length ? v.map(num) : undefined);

const whole = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Number.isInteger(v) && v >= lo && v <= hi;
const bits = (/** @type {number} */ last) => ({ fits: (/** @type {number[]} */ list) => list.filter((v) => !whole(v, 0, last)), holds: `bits from 0 to ${last}` });

/** The lists of numbers. fits: the entries that do not, or true when their number is wrong. @type {[string, { fits: (list: number[]) => number[] | true, holds: string }][]} */
const LISTS = [
  ['openTypeHeadFlags', bits(15)], ['openTypeOS2Selection', bits(15)], ['openTypeOS2Type', bits(15)],
  ['openTypeOS2UnicodeRanges', bits(127)], ['openTypeOS2CodePageRanges', bits(63)],
  ['openTypeOS2Panose', { fits: (list) => list.length !== 10 || list.filter((v) => !whole(v, 0, 255)), holds: 'ten whole numbers from 0 to 255' }],
  ['openTypeOS2FamilyClass', { fits: (list) => list.length > 2 || list.filter((v, i) => !whole(v, 0, i ? 255 : 127)), holds: 'a class from 0 to 127 and a subclass from 0 to 255' }],
];

const SIGNED = [-0x8000, 0x7fff], UNSIGNED = [0, 0xffff];
const GAP = 'openTypeOS2TypoLineGap';
/**
 * The 16-bit numbers: what resolveInfo calls each, its key or what it is, its range, what it follows without the key, and what is added to that.
 * One that others follow comes before them, so a wrong one is said once.
 * @type {[string, string, number[], string?, string?][]}
 */
const NUMBERS = [
  ['weightClass', 'openTypeOS2WeightClass', UNSIGNED], ['widthClass', 'openTypeOS2WidthClass', UNSIGNED], ['lowestRecPPEM', 'openTypeHeadLowestRecPPEM', UNSIGNED],
  ['typoLineGap', GAP, SIGNED, 'ascender or descender'], ['hheaAscender', 'openTypeHheaAscender', SIGNED, 'ascender', GAP], ['hheaDescender', 'openTypeHheaDescender', SIGNED, 'descender'], ['hheaLineGap', 'openTypeHheaLineGap', SIGNED],
  ['typoAscender', 'openTypeOS2TypoAscender', SIGNED, 'ascender'], ['typoDescender', 'openTypeOS2TypoDescender', SIGNED, 'descender'],
  ['winAscent', 'openTypeOS2WinAscent', UNSIGNED, 'ascender', GAP], ['winDescent', 'openTypeOS2WinDescent', UNSIGNED, 'descender'],
  ['subXSize', 'openTypeOS2SubscriptXSize', SIGNED], ['subYSize', 'openTypeOS2SubscriptYSize', SIGNED], ['subXOffset', 'openTypeOS2SubscriptXOffset', SIGNED, 'italicAngle'], ['subYOffset', 'openTypeOS2SubscriptYOffset', SIGNED],
  ['supXSize', 'openTypeOS2SuperscriptXSize', SIGNED, 'openTypeOS2SubscriptXSize'], ['supYSize', 'openTypeOS2SuperscriptYSize', SIGNED, 'openTypeOS2SubscriptYSize'], ['supXOffset', 'openTypeOS2SuperscriptXOffset', SIGNED, 'italicAngle'], ['supYOffset', 'openTypeOS2SuperscriptYOffset', SIGNED],
  ['underlineThickness', 'postscriptUnderlineThickness', SIGNED], ['strikeoutSize', 'openTypeOS2StrikeoutSize', SIGNED, 'postscriptUnderlineThickness'], ['strikeoutPosition', 'openTypeOS2StrikeoutPosition', SIGNED, 'xHeight'],
  ['underlinePosition', 'postscriptUnderlinePosition', SIGNED], ['caretSlopeRun', 'the slope of the caret', SIGNED, 'italicAngle'],
  ['xHeight', 'xHeight', SIGNED], ['capHeight', 'capHeight', SIGNED],
];

/** The texts that go into the font as they are. */
const TEXTS = [...['Designer', 'DesignerURL', 'Manufacturer', 'ManufacturerURL', 'License', 'LicenseURL', 'Version', 'UniqueID', 'Description', 'PreferredFamilyName', 'PreferredSubfamilyName'].map((k) => `openTypeName${k}`),
  'copyright', 'trademark', 'familyName', 'styleName', 'styleMapFamilyName', 'styleMapStyleName', 'postscriptFontName', 'openTypeOS2VendorID'];

/** What a refusal opens with, and where a key comes from. @typedef {{ before?: string, of?: (key: string) => string }} Words */

/** Nothing is left out or rounded to fit: the font would be another one than its files describe. @param {string[]} said @param {string} [before] */
function refuse(said, before = '') {
  if (!said.length) return;
  const [it, comes] = said.length === 1 ? ['it', 'it comes'] : ['them', 'they come'];
  throw new Error(`${before}font info that cannot be written: ${said.join('; ')}. Change ${it} in the file ${comes} from and open the font again.`);
}

/**
 * Refuse lists and texts that the font's tables cannot hold, naming each. Asked before resolveInfo reads them.
 * @param {Record<string, any>} info @param {Words} [words]
 */
export function checkInfoValues(info, { before, of = () => 'the font info' } = {}) {
  /** @type {string[]} */
  const said = [];
  const say = (/** @type {string} */ key, /** @type {string} */ is, /** @type {string} */ holds) => said.push(`${key} in ${of(key)} is ${is}, and a font holds ${holds} there`);
  for (const [key, { fits, holds }] of LISTS) {
    if (info[key] == null) continue;
    const list = infoList(info[key]), bad = list ? fits(list) : [];
    if (!Array.isArray(info[key])) say(key, 'no list', holds);
    else if (bad === true) say(key, `a list of ${info[key].length}`, holds);
    else if (bad.length) say(key, bad.map(String).join(', '), holds);
  }
  for (const key of TEXTS) if (info[key] != null && typeof info[key] !== 'string') say(key, 'no text', 'a text');
  const vendor = info.openTypeOS2VendorID;
  if (typeof vendor === 'string' && /[^\x20-\x7e]/.test(vendor.slice(0, 4))) say('openTypeOS2VendorID', vendor, 'four printable letters of ASCII');
  refuse(said, before);
}

const GASP = 'openTypeGaspRangeRecords';
/**
 * How the font asks to be smoothed, by size: ranges in the order of their sizes, each up to and with `max` pixels per em, `flags` with
 * bit 0 grid-fitting, 1 smoothing, 2 and 3 the same two for ClearType. None where the font info has none. Refuses what the gasp table cannot hold.
 * Only a TrueType font gets the table, as fontmake writes it (ufo2ft 3.11.0), so only its builders ask. The flags are those of
 * https://learn.microsoft.com/en-us/typography/opentype/spec/gasp (read 27 December 2026).
 * @param {Record<string, unknown>} info @param {Words} [words] @returns {{ max: number, flags: number }[]}
 */
export function gaspRanges(info, { before, of = () => 'the font info' } = {}) {
  const records = info[GASP] ?? [], ranges = new Map(), bad = new Set();
  const say = (/** @type {string} */ what) => refuse([`${GASP} in ${of(GASP)} ${what}, and a font holds one range up to each size from 0 to 65535, with settings from 0 to 3, there`], before);
  if (!Array.isArray(records)) { say('is no list'); return []; }
  for (const r of records) {
    const max = num(r?.rangeMaxPPEM), set = Array.isArray(r?.rangeGaspBehavior) ? r.rangeGaspBehavior.map(num) : null;
    if (typeof max !== 'number') bad.add(`a range with ${max == null ? 'no size' : 'a size that is no number'}`);
    else if (!whole(max, 0, 0xffff)) bad.add(`a range up to ${max}`);
    else if (ranges.has(max)) bad.add(`two ranges up to ${max}`);
    else if (!set) bad.add(`a range up to ${max} with no list of settings`);
    else {
      const past = set.filter((/** @type {unknown} */ v) => !whole(v, 0, 3));
      if (past.length) bad.add(`a range up to ${max} with ${past.every((/** @type {unknown} */ v) => typeof v === 'number') ? `the setting ${past.join(', ')}` : 'a setting that is no number'}`);
      ranges.set(max, past.length ? 0 : set.reduce((/** @type {number} */ all, /** @type {number} */ v) => all | (1 << v), 0));
    }
  }
  if (bad.size) say(`has ${[...bad].join(', ')}`);
  return [...ranges].sort(([a], [b]) => a - b).map(([max, flags]) => ({ max, flags }));
}

/** A note where the ranges stop short of the largest size: the sanitiser of Chrome and Firefox then takes all of them out. @param {{ max: number }[]} ranges @returns {string[]} */
export const openEndedGasp = (ranges) => (ranges.length && ranges[ranges.length - 1].max !== 0xffff
  ? [`The last smoothing range (${GASP}) ends at ${ranges[ranges.length - 1].max} pixels per em and not at 65535, so Chrome and Firefox leave all of them out.`] : []);

/**
 * Refuse numbers past what the font's tables hold, naming each.
 * @param {Record<string, any>} resolved what resolveInfo gave @param {Record<string, any>} info the font info it was given @param {Words & { only?: string[] }} [words] only: the fields that are written, where not all are
 */
export function checkInfoNumbers(resolved, info, { before, of = () => 'the font info', only } = {}) {
  /** @type {Map<string, string>} one for each key or metric, since three fields can follow the ascender */
  const said = new Map();
  for (const [field, key, [lo, hi], follows, plus] of NUMBERS) {
    if (only && !only.includes(field)) continue;
    const given = num(info[key]), range = `, and a font holds a whole number from ${lo} to ${hi} there`;
    if (given != null && typeof given !== 'number') said.set(key, `${key} in ${of(key)} is no number${range}`);
    else if (whole(resolved[field], lo, hi)) continue;
    else if (given != null || !follows) said.set(key, `${key} in ${of(key)} is ${given ?? resolved[field]}${range}`);
    else if (!said.has(follows) && !(plus && said.has(plus))) said.set(follows, `the ${follows} ${plus && num(info[plus]) ? `and ${plus} (${num(info[plus])}) together make` : 'makes'} ${key} ${resolved[field]}${range}`);
  }
  refuse([...said.values()], before);
}
