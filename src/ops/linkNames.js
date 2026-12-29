// Where a font holds the names that src/core/styleMap.js decides on when it is renamed (#1230): a master in its UFO's font info, an
// instance in the designspace's attributes, a variable font in the public.fontInfo of its <lib>.

import { renameFamily, renameStyle, namesOfCopy } from '../core/styleMap.js';
import { defaultMasterOf } from '../core/model.js';
import { xmlText, xmlAttr } from './util.js';
/** @import { Font, Master } from '../core/types.js' */
/** @import { HeldNames, Renamed } from '../core/styleMap.js' */

/** The argument that the operations which rename take. */
export const links = { enum: ['follow', 'keep'], description: 'Other names made of the old one, such as the name that links a bold to its regular: follow (default) changes them too, keep leaves them' };

const INFO = { family: 'styleMapFamilyName', style: 'styleMapStyleName', preferredFamily: 'openTypeNamePreferredFamilyName', preferredStyle: 'openTypeNamePreferredSubfamilyName', postscript: 'postscriptFontName' };
const ATTRS = { family: 'stylemapfamilyname', style: 'stylemapstylename', postscript: 'postscriptfontname' };

/** @typedef {Record<string, unknown>} Fields */

/** @param {Fields} from @param {Record<string, string>} keys @returns {HeldNames} */
const read = (from, keys) => Object.fromEntries(Object.entries(keys).filter(([, key]) => from[key] != null).map(([k, key]) => [k, String(from[key])]));

/** A record with the names written into it, and those that go taken out; the same object when nothing changes. @template {Fields} R @param {R} into @param {Record<string, string>} keys @param {HeldNames} names @returns {R} */
function write(into, keys, names) {
  const to = new Map(Object.entries(names)), held = read(into, keys);
  const changed = Object.entries(keys).filter(([k]) => (to.get(k) ?? null) !== (new Map(Object.entries(held)).get(k) ?? null));
  if (!changed.length) return into;
  const gone = new Set(changed.filter(([k]) => to.get(k) == null).map(([, key]) => key));
  return /** @type {R} */ (Object.fromEntries(Object.entries({ ...into, ...Object.fromEntries(changed.map(([k, key]) => [key, to.get(k)])) }).filter(([key]) => !gone.has(key))));
}

/** The family a master is of. @param {Font} font @param {Master} m @returns {string} */
const familyOf = (font, m) => m.ufo?.fontinfo?.familyName ?? font.familyName ?? '';

/** The family an instance is of, as an export reads it. @param {Font} font @param {{ familyName?: string }} inst @returns {string} */
export const instanceFamily = (font, inst) => inst.familyName ?? familyOf(font, defaultMasterOf(font));

/** @param {Master} m */
const leans = (m) => { const a = m.ufo?.fontinfo?.italicAngle; return typeof a === 'number' && a !== 0; };

/** @param {Master} m @param {(held: HeldNames) => HeldNames} make @returns {Master} */
function withNames(m, make) {
  if (!m.ufo?.fontinfo) return m;
  const fontinfo = write(m.ufo.fontinfo, INFO, make(read(m.ufo.fontinfo, INFO)));
  return fontinfo === m.ufo.fontinfo ? m : { ...m, ufo: { ...m.ufo, fontinfo } };
}

/** How many names followed a rename and how many were kept, for its answer. */
export class Tally {
  followed = 0;
  kept = 0;
  /** @param {Renamed} r @returns {HeldNames} */
  add(r) { this.followed += r.followed; this.kept += r.kept; return r.names; }
  /** For the answer of the operation, or nothing where the font holds no such name. */
  get said() { return this.followed || this.kept ? { linkedNames: { followed: this.followed, kept: this.kept } } : {}; }
}

/** A master with its names after the family's rename. @param {Master} m @param {string} from @param {string} to @param {Tally} tally */
export const masterOfFamily = (m, from, to, tally) => withNames(m, (held) => tally.add(renameFamily(held, { from, to, style: m.name })));

/** A master, as it was, with its names under a new style name. @param {Font} font @param {Master} m @param {string} to @param {Tally} tally */
export const masterOfStyle = (font, m, to, tally) => withNames(m, (held) => tally.add(renameStyle(held, { family: familyOf(font, m), from: m.name, to, leans: leans(m), master: true })));

/** The font info of a new master, which starts as its donor's. @param {Font} font @param {Master} donor @param {string} name @returns {Fields} */
export const copiedInfo = (font, donor, name) => withNames(donor, (held) => namesOfCopy(held, { family: familyOf(font, donor), from: donor.name, to: name, leans: leans(donor) })).ufo?.fontinfo ?? {};

/**
 * An instance, as it was, with its names under a new family and a new style, one after the other; the same object when none changes.
 * @template {{ name?: string, styleName?: string, attrs?: Fields }} I
 * @param {I} inst @param {{ family: [string, string], style?: string | null }} to @param {Tally} tally @returns {I}
 */
export function instanceNames(inst, { family: [from, family], style }, tally) {
  const was = inst.styleName ?? '', now = style ?? was;
  let held = read(inst.attrs ?? {}, ATTRS);
  const count = { followed: 0, kept: 0 };
  if (family !== from) { const r = renameFamily(held, { from, to: family, style: was }); held = r.names; count.followed = r.followed; count.kept = r.kept; }
  if (now !== was) { const r = renameStyle(held, { family, from: was, to: now }); held = r.names; count.followed = Math.max(count.followed, r.followed); count.kept = Math.max(count.kept, r.kept); }
  tally.add({ ...count, names: held });
  const attrs = write(inst.attrs ?? {}, ATTRS, held), name = inst.name === `${from} ${was}` ? `${family} ${now}` : inst.name;
  return attrs === (inst.attrs ?? attrs) && name === inst.name ? inst : { ...inst, attrs, ...(name === undefined ? {} : { name }) };
}

/** Where the dictionary that opens at `at` ends. @param {string} xml @param {number} at */
function dictEnd(xml, at) {
  let depth = 0;
  for (const m of xml.slice(at).matchAll(/<(\/?)dict(\/?)>/g)) {
    if (m[2]) { if (!depth) return at + m.index + m[0].length; continue; }
    depth += m[1] ? -1 : 1;
    if (!depth) return at + m.index + m[0].length;
  }
  return xml.length;
}

/**
 * The font info of the variable fonts in a designspace's own XML after the family's rename. One that names another family is left whole.
 * @param {string} xml a <lib> or <variable-fonts> of the designspace @param {{ from: string, to: string, style: string, family: string }} names style and family: the default master's, for one that names none @param {Tally} tally
 */
export function infoOfFamily(xml, { from, to, style, family }, tally) {
  let out = '', done = 0;
  for (const m of xml.matchAll(/<key>public\.fontInfo<\/key>\s*(?=<dict>)/g)) {
    const start = m.index + m[0].length, end = dictEnd(xml, start);
    const entry = /(<key>([^<]*)<\/key>\s*<string>)([^<]*)(?=<\/string>)/g, info = xml.slice(start, end);
    /** @type {Record<string, string>} */
    const said = Object.fromEntries([...info.matchAll(entry)].map(([, , key, v]) => [key, xmlText(v)]));
    if ((said.familyName ?? family) !== from) continue;
    const names = tally.add(renameFamily(read(said, INFO), { from, to, style: said.styleName ?? style }));
    /** @type {Record<string, string>} */
    const next = { ...write(said, INFO, names), ...(said.familyName == null ? {} : { familyName: to }) };
    out += xml.slice(done, start) + info.replace(entry, (all, head, key) => (next[key] === said[key] ? all : `${head}${xmlAttr(next[key])}`));
    done = end;
  }
  return out + xml.slice(done);
}
