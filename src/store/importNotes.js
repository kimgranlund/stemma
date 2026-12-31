// What an export says of the font the project was made from: what the import left out of it, by its record in originals/ (#1333).
// The font may have got some of it since, such as a license, so a note says what the import did and not what the export lacks.
// The records can come with somebody's zip, so what they say is held to a shape and a length here.
//
// Exports: importNotes.

import { join, basename, toText } from '../formats/filePaths.js';
import { ORIGINALS, RECORD, emptiedIds, parsed, saysItsFiles } from './originals.js';
import { TABLE_WORDS } from './fontFile.js';

/** How many things one note names, and how many fonts have a note. */
const NAMED = 5, FONTS = 3;
/** How much of a name or a thing is said, in characters. */
const LONG = 80;

/** On one line, and cut when it is long. @param {string} text */
const said = (text) => {
  const line = [...text.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()];
  return line.length > LONG ? `${line.slice(0, LONG).join('')}…` : line.join('');
};
/** The first few of a list and how many more. @param {string[]} all @param {number} more those the record only counts */
function some(all, more) {
  const rest = Math.max(0, all.length - NAMED) + more;
  return `${all.slice(0, NAMED).join(', ')}${rest ? ` and ${rest} more` : ''}`;
}

/**
 * What to keep, first, since the app's status line cuts a long message: a note for each font that the project was made from and that held something the import left out.
 * Nothing for a record that a save made, one that was emptied, and one that cannot be read, since a zip or a clone may have none at all.
 * @param {Map<string, Uint8Array>} tree the project's files @param {string | null} root its folder in the tree @returns {string[]}
 */
export function importNotes(tree, root) {
  const start = join(root ?? '', ORIGINALS), list = tree.get(join(start, 'emptied.json'));
  const emptied = new Set(emptiedIds(list ? toText(list) : null)?.ids);
  /** @type {Set<string>} */
  const notes = new Set();
  for (const [path, bytes] of tree) {
    if (path !== join(start, basename(path)) || !RECORD.test(path) || emptied.has(basename(path).slice(0, -'.json'.length))) continue;
    const record = parsed(toText(bytes));
    if (!saysItsFiles(record) || record.files.some((f) => f.kept)) continue;
    const { from, morePlaces } = /** @type {{ from?: { name?: unknown } | null, morePlaces?: unknown }} */ (record);
    const left = record.places.filter((p) => (p.kind === 'left-out' || p.kind === 'dropped') && said(from ? p.at.join(' ') : p.file));
    if (!left.length) continue;
    const more = Number.isSafeInteger(morePlaces) ? Math.max(0, Number(morePlaces)) : 0, all = `triage lists ${more ? 'the first of them' : 'all of it'}.`;
    if (from) {
      const name = typeof from.name === 'string' && said(from.name) ? said(from.name) : 'the font this project was made from';
      const things = left.map(({ at }) => { const thing = at.join(' '); return Object.hasOwn(TABLE_WORDS, thing) ? `${thing.trim()} (${TABLE_WORDS[/** @type {keyof typeof TABLE_WORDS} */ (thing)]})` : said(thing); });
      notes.add(`Keep ${name}: the import left out ${some(things, more)}. ${all}`);
    } else {
      const files = [...new Set(left.map((p) => said(p.file)))];
      notes.add(`Keep the UFO files this project was made from: the import left out part of ${some(files, 0)}. ${all}`);
    }
  }
  return [...notes].slice(0, FONTS);
}
