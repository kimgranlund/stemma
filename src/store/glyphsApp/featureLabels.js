// The names a .glyphs file gives its stylistic sets and character variants, as feature code (issue #1229).
//
// Glyphs 3 keeps them in a feature's labels, one per language; Glyphs 2 in its notes, as "Name: Swashes" or
// as a featureNames block. They become the featureNames block of ss01 to ss20 and the UI label of cv01 to cv99,
// which are the features the name table can name. The languages are glyphsLib 6.17.2's LANGUAGE_MAPPING
// (builder/constants.py, read 28 December 2026), but for Mongolian, 0x352 there: Microsoft's list of language ids has 0x450.

/** A feature as this reads it. @typedef {{ labels?: unknown, notes?: unknown, code?: unknown }} NamedFeature */

/** Glyphs' language tags and the Windows language ids of the name table. dflt is the name with no language given: English. */
const LANGUAGES = new Map(Object.entries({
  dflt: 0x409, AFK: 0x436, ARA: 0xc01, ASM: 0x44d, AZE: 0x42c, BEL: 0x423, BEN: 0x845, BGR: 0x402, BRE: 0x47e, CAT: 0x403, CSY: 0x405, DAN: 0x406,
  DEU: 0x407, ELL: 0x408, ENG: 0x409, ESP: 0xc0a, ETI: 0x425, EUQ: 0x42d, FIN: 0x40b, FLE: 0x813, FOS: 0x438, FRA: 0x40c, FRI: 0x462, GRN: 0x46f,
  GUJ: 0x447, HAU: 0x468, HIN: 0x439, HRV: 0x41a, HUN: 0x40e, HVE: 0x42b, IRI: 0x83c, ISL: 0x40f, ITA: 0x410, IWR: 0x40d, JPN: 0x411, KAN: 0x44b,
  KAT: 0x437, KAZ: 0x43f, KHM: 0x453, KOK: 0x457, KOR: 0x412, LAO: 0x454, LSB: 0x82e, LTH: 0x427, LVI: 0x426, MAR: 0x44e, MKD: 0x42f, MLR: 0x44c,
  MLY: 0x43e, MOL: 0x818, MNG: 0x450, MTS: 0x43a, NEP: 0x461, NLD: 0x413, NOB: 0x414, ORI: 0x448, PAN: 0x446, PAS: 0x463, PLK: 0x415, PTG: 0x816,
  'PTG-BR': 0x416, RMS: 0x417, ROM: 0x418, RUS: 0x419, SAN: 0x44f, SKY: 0x41b, SLV: 0x424, SQI: 0x41c, SRB: 0x81a, SVE: 0x41d, TAM: 0x449, TAT: 0x444,
  TEL: 0x44a, THA: 0x41e, TIB: 0x451, TRK: 0x41f, UKR: 0x422, URD: 0x420, USB: 0x42e, UYG: 0x480, UZB: 0x443, VIT: 0x42a, WEL: 0x452, ZHH: 0xc04,
  ZHS: 0x804, ZHT: 0x404,
}));
const ENGLISH = 0x409;

/** A name between the quotes of feature code: a backslash, a quote and a # (Glyphs' #ifdef lines are taken out of the code) as their code points, a line break as a space. @param {string} name */
const quoted = (name) => name.trim().replace(/\s*[\r\n]+\s*/g, ' ').replace(/\\/g, '\\005c').replace(/"/g, '\\0022').replace(/#/g, '\\0023');

/** Whether a label's part is text as the file has it, and not a list or a dictionary. @param {unknown} v */
const isText = (v) => typeof v === 'string' || typeof v === 'number';

/** One name statement. @param {string} name @param {number} language */
const statement = (name, language) => `name ${language === ENGLISH ? '' : `3 1 0x${language.toString(16).toUpperCase()} `}"${quoted(name)}";`;

/**
 * The lines that name a feature, to go before its code; '' when the file gives it no name.
 * @param {NamedFeature} f @param {string} tag its four letters
 * @param {(what: string) => void} skip says what is left out
 */
export function featureLabels(f, tag, skip) {
  const notes = typeof f.notes === 'string' ? f.notes : '';
  const block = /featureNames\s*\{(?:"[^"]*"|[^}"])*\}\s*;/.exec(notes)?.[0], plain = /^Name: *(\S.*)/.exec(notes)?.[1];
  /** @type {string[]} */
  const names = [], languages = new Set();
  if (f.labels != null && !Array.isArray(f.labels)) skip(`names of ${tag}, which cannot be read`);
  for (const label of Array.isArray(f.labels) ? f.labels : []) {
    if (!isText(label?.value ?? '') || !isText(label?.language ?? 'dflt') || typeof label !== 'object') { skip(`name of ${tag}, which cannot be read`); continue; }
    const language = String(label?.language ?? 'dflt'), id = LANGUAGES.get(language), value = String(label?.value ?? '');
    if (!value.trim()) continue;
    if (id === undefined) skip(`name of ${tag} in the language ${language}`);
    else if (languages.has(id)) skip(`second name of ${tag} in one language`);
    else { languages.add(id); names.push(statement(value, id)); }
  }
  if (!names.length && plain && !block) names.push(statement(plain, ENGLISH));
  const stylistic = /^ss(0[1-9]|1\d|20)$/.test(tag);
  if (!names.length && !block) {
    if (stylistic && /featureNames\s*\{\s*name\b/.test(notes)) skip(`names in the notes of ${tag}, which cannot be read`);
    return '';
  }
  if (!stylistic && !/^cv(0[1-9]|[1-9]\d)$/.test(tag)) { skip(`name of ${tag}, which a font has no place for`); return ''; }
  if (/\b(featureNames|cvParameters)\b/.test(String(f.code ?? '').replace(/#.*/g, ''))) { skip(`name of ${tag}, whose code has its own`); return ''; }
  if (stylistic) return names.length ? `featureNames {\n${names.map((n) => `  ${n}\n`).join('')}};\n` : `${block?.replace(/"[^"]*"/g, (name) => name.replace(/#/g, '\\0023'))}\n`;
  if (!names.length) { skip(`name of ${tag}, whose notes name it as a stylistic set`); return ''; }
  return `cvParameters {\n  FeatUILabelNameID {\n${names.map((n) => `    ${n}\n`).join('')}  };\n};\n`;
}
