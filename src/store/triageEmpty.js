// What `triage empty` would take out of a project's originals/, and the list that says it was (docs/design/triage.md, the
// decision of 27 December 2026). The files go in a join (originalsJoin.js), once every copy has the list.
// The caller holds the project's lock.
//
// Exports: toEmpty, sameToEmpty, listEmptied.

import { join, toText } from '../formats/filePaths.js';
import { ORIGINALS, RECORD, emptiedIds, keptDigest, parsed, saysItsFiles, withEmptied } from './originals.js';
import { isMemory, latest } from './triageWords.js';

/** @import { ProjectFS } from './project.js' */
/**
 * What the files of originals/ say of an emptying. ids: the records it would empty; files: the kept files that go; settled: places
 * whose settle is forgotten; unread: records that go though nobody can say what is in them; unnamed: kept files that no record
 * which can be read names, which stay; waiting: emptied records that are still there.
 * @typedef {{ ids: string[], files: number, settled: number, unread: number, unnamed: number, waiting: number }} ToEmpty
 */

const LIST = 'emptied.json';
const listText = async (/** @type {ProjectFS} */ fs, /** @type {string} */ root) => {
  /** @type {string | null} */
  let text;
  try { text = toText(await fs.read(join(root, ORIGINALS, LIST))); } catch { throw new Error(`${ORIGINALS}/${LIST} could not be read, so nothing was emptied.`); }
  if (!emptiedIds(withEmptied(text, []))?.whole) throw new Error(`${ORIGINALS}/${LIST} is from another version of Stemma, so nothing was emptied. Use that version for it.`);
  return text;
};

/** @param {ProjectFS} fs @param {string} root the project's folder @returns {Promise<ToEmpty>} */
export async function toEmpty(fs, root) {
  // One that only a later version listed goes with the person's own word, as any other.
  const mine = new Set(emptiedIds(await listText(fs, root))?.mine);
  const names = await fs.children(join(root, ORIGINALS));
  /** @type {ToEmpty} */
  const out = { ids: [], files: 0, settled: 0, unread: 0, unnamed: 0, waiting: 0 };
  const go = new Set(), settled = new Set();
  for (const name of names) {
    if (!RECORD.test(`${ORIGINALS}/${name}`)) continue;
    const id = name.slice(0, -'.json'.length), isNew = !mine.has(id);
    if (isNew) out.ids.push(id); else out.waiting++;
    const r = parsed(toText(await fs.read(join(root, ORIGINALS, name)).catch(() => null)));
    if (!saysItsFiles(r)) { if (isNew) out.unread++; continue; }
    for (const f of r.files) if (f.kept) go.add(f.sha256);
    if (isNew) for (const [place, words] of Map.groupBy(r.settled, (/** @type {import('./triageWords.js').Word} */ w) => w.id)) { const w = latest(words); if (w && !isMemory(w) && (w.settled || w.as)) settled.add(place); }
  }
  for (const name of names) {
    const digest = keptDigest(`${ORIGINALS}/${name}`);
    if (digest) { if (go.has(digest)) out.files++; else out.unnamed++; }
  }
  out.settled = settled.size;
  return out;
}

/** Whether two answers of toEmpty are of the same files. @param {ToEmpty} a @param {ToEmpty} b */
export const sameToEmpty = (a, b) => JSON.stringify([[...a.ids].sort(), a.files, a.settled, a.unread, a.unnamed, a.waiting]) === JSON.stringify([[...b.ids].sort(), b.files, b.settled, b.unread, b.unnamed, b.waiting]);

/** Name these records as emptied, in a list that is written whole or not at all. @param {ProjectFS} fs @param {string} root @param {string[]} ids */
export async function listEmptied(fs, root, ids) {
  const path = join(root, ORIGINALS, LIST), was = await listText(fs, root), text = withEmptied(was, ids);
  if (text === was) return;
  await fs.write(`${path}.stemma-tmp`, text);
  await fs.rename(`${path}.stemma-tmp`, path);
}
