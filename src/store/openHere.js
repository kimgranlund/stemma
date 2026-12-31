// What an open would put away: whether the project here has work that the file brought in its place does not have
// (docs/design/stemma-project-folder.md, "Opening a project that is here already", #1349). Reads only; the open holds the
// project's lock (storeImport.js). Exports comparedFiles, openedFrom, inTheWay.

import { hashBytes, join, sha256Hex, toText } from '../formats/filePaths.js';
import { ORIGINALS, takesName } from './originals.js';
import { JOURNAL, SAVE_TOKEN, isCacheOrTemp, outgoingTree, projectRoot } from './project.js';
import { ELSEWHERE, LINKED_STATE, OPENED_FROM } from './storeLinked.js';
import { isMacLitter } from './zip.js';
/** @import { ProjectFS } from './project.js' */
/** @import { InTheWay } from './openingReport.js' */

/** The files of a project that an open compares, by their path from the folder of stemma.json. @typedef {Map<string, Uint8Array>} Compared */

/** A path as seen from a folder: a file beside it opens with ../ @param {string} folder @param {string} path */
function seenFrom(folder, path) {
  const a = folder ? folder.split('/') : [], b = path.split('/');
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

/** Whether a file counts, by its path from the folder of stemma.json: every open joins originals/. @param {string} path */
const counts = (path) => !isCacheOrTemp(path) && !isMacLitter(path) && !takesName(path) && !path.startsWith(`${ORIGINALS}/`);

/** The files of a project that an open compares, as it hands them over. @param {ProjectFS} fs @returns {Promise<{ files: Compared, root: string }>} */
export async function comparedFiles(fs) {
  const { tree, root } = await outgoingTree(fs), from = root ?? '';
  return { files: new Map([...tree].map(([p, d]) => /** @type {[string, Uint8Array]} */ ([seenFrom(from, p), d])).filter(([p]) => counts(p))), root: from };
}

/**
 * The record of what a project was opened from. saved: the mark of the last save (project.js, SAVE_TOKEN) when a file or folder
 * outside had every file as it is here, which an open leaves at none and a sync brings up to date (storeLinked.js).
 * @param {string | null} name @param {Compared | null} files null for a linked folder, whose sync keeps a record of its own
 */
export const openedFrom = (name, files) => JSON.stringify({ ...(name ? { name } : {}), saved: null, ...(files ? { files: Object.fromEntries([...files].map(([p, d]) => [p, hashBytes(d)])) } : {}) });

/** @param {Uint8Array} a @param {Uint8Array | undefined} b */
const sameBytes = (a, b) => !!b && a.length === b.length && a.every((v, i) => v === b[i]);

/** A JSON file's entries, or null where there is none to read. @param {ProjectFS} fs @param {string} path @returns {Promise<Record<string, unknown> | null>} */
async function entriesIn(fs, path) {
  const data = await fs.read(path);
  if (data == null) return null;
  try { const v = JSON.parse(toText(data) ?? ''); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; /* no record, so the open asks */ }
}

/**
 * Whether nothing was saved here since a file or folder outside had every file. Every save leaves another mark, so this reads
 * three small files where the comparison reads the whole project, which takes seconds for 3,000 glyphs.
 * @param {ProjectFS} fs @param {string} root
 */
async function isUnsaved(fs, root) {
  const record = await entriesIn(fs, join(root, OPENED_FROM));
  return !!record && record.saved === toText(await fs.read(join(root, SAVE_TOKEN))) && (await fs.read(join(root, JOURNAL))) == null;
}

/**
 * Whether a file or folder outside had every file as it is here: none was changed, added or taken away since. An entry of a
 * linked folder's record can say that the file is there under another name (storeLinked.js).
 * @param {ProjectFS} fs @param {string} root @param {Compared} files
 */
async function isAsOpened(fs, root, files) {
  const linked = await entriesIn(fs, join(root, LINKED_STATE)), record = linked ?? (await entriesIn(fs, join(root, OPENED_FROM)))?.files;
  if (!record || typeof record !== 'object') return false;
  const was = new Map(Object.entries(record));
  for (const [p, d] of files) { const h = hashBytes(d), w = was.get(p); if (w !== h && w !== ELSEWHERE + h) return false; }
  return [...was.keys()].every((p) => files.has(p) || !counts(p));
}

/** When a project was last edited, by its history; null where that does not say. @param {Compared} files */
function lastEdit(files) {
  const lines = toText(files.get('history/index.jsonl') ?? null) ?? '';
  /** @type {number | null} */
  let last = null;
  for (const [, t] of lines.matchAll(/^\{"id":"[^"]+","t":"([^"]+)"/gm)) { const at = Date.parse(t); if (!Number.isNaN(at) && (last === null || at > last)) last = at; }
  return last;
}

/** How many glyphs and other files are not the same in the two. A glyph counts once, whatever masters it differs in. @param {Compared} a @param {Compared} b */
function differences(a, b) {
  const glyphs = new Set();
  let files = 0;
  for (const p of new Set([...a.keys(), ...b.keys()])) {
    const d = a.get(p);
    if (d && sameBytes(d, b.get(p))) continue;
    const glyph = /\.ufo\/glyphs[^/]*\/([^/]+)\.glif$/.exec(p);
    if (glyph) glyphs.add(glyph[1]); else files++;
  }
  return { glyphs: glyphs.size, files };
}

/**
 * The project here, when an open that takes its place could lose work: null where there is none, where the two have the same
 * files, and where nothing changed here since a file or folder outside had it.
 * @param {ProjectFS} fs the project's folder in the store @param {Compared} brought the files that would take its place @returns {Promise<InTheWay | null>}
 */
export async function inTheWay(fs, brought) {
  const paths = await fs.list(), at = await projectRoot(fs, paths);
  if (at == null || await isUnsaved(fs, at)) return null;
  const said = (await entriesIn(fs, join(at, 'stemma.json')))?.name, name = typeof said === 'string' && said ? said : null, file = lastEdit(brought);
  /** @type {Awaited<ReturnType<typeof comparedFiles>>} */
  let here;
  try { here = await comparedFiles(fs); } catch {
    // It could not be compared, which the question says.
    return { name, seen: await sha256Hex(`unread\n${paths.sort().join('\n')}`), times: { here: null, file }, differs: null };
  }
  const { files, root } = here;
  if (files.size === brought.size && [...files].every(([p, d]) => sameBytes(d, brought.get(p)))) return null;
  if (await isAsOpened(fs, root, files)) return null;
  return {
    name, seen: await sha256Hex([...files].map(([p, d]) => `${p}\n${hashBytes(d)}`).sort().join('\n')),
    times: { here: lastEdit(files), file }, differs: differences(files, brought),
  };
}
