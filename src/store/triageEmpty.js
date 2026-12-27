// What `triage empty` would take out of a project's originals/, and the list that says it was (docs/design/triage.md, the
// decision of 27 December 2026). The files go in a join (originalsJoin.js), once every copy has the list.
// The caller holds the project's lock.
//
// Exports: toEmpty, sameToEmpty, listEmptied.

import { join, toText } from '../formats/filePaths.js';
import { ORIGINALS, RECORD, emptiedIds, keptDigest, parsed, saysItsFiles, withEmptied } from './originals.js';
import { isMemory, latest } from './triageWords.js';

/** @import { ProjectFS } from './project.js' */
/** @import { FolderFS } from './storeLinked.js' */
/**
 * What the files of originals/ say of an emptying, with a linked folder's beside the project's. ids: the records it would empty;
 * waiting: records that a list names and that are still in a copy; files: the kept files that go with both; settled: places whose
 * settle is forgotten; unread: records that go though nobody can say what is in them; unnamed: the project's kept files that no
 * record which can be read names, which stay; here: whether any of what goes is in the project's own copy; unseen: why the folder
 * could not be looked at.
 * @typedef {{ ids: string[], files: number, settled: number, unread: number, unnamed: number, waiting: number, here: boolean, unseen?: string }} ToEmpty
 */

const LIST = 'emptied.json';
const listText = async (/** @type {Pick<FolderFS, 'read'>} */ fs, /** @type {string} */ root) => {
  /** @type {string | null} */
  let text;
  try { text = toText(await fs.read(join(root, ORIGINALS, LIST))); } catch { throw new Error(`${ORIGINALS}/${LIST} could not be read, so nothing was emptied.`); }
  if (!emptiedIds(withEmptied(text, []))?.whole) throw new Error(`${ORIGINALS}/${LIST} is from another version of Stemma, so nothing was emptied. Use that version for it.`);
  return text;
};
/** The records of one copy by id, each with what it says, and all the names there. @param {Pick<FolderFS, 'read'>} fs @param {string} root @param {string[]} names */
async function copyOf(fs, root, names) {
  const mine = emptiedIds(await listText(fs, root))?.mine ?? [];
  /** @type {Map<string, unknown>} */
  const records = new Map();
  for (const name of names) if (RECORD.test(`${ORIGINALS}/${name}`)) records.set(name.slice(0, -'.json'.length), parsed(toText(await fs.read(join(root, ORIGINALS, name)).catch(() => null))));
  return { names, mine, records };
}

/** @param {ProjectFS} fs @param {string} root the project's folder @param {FolderFS | null} [linkedFS] the linked folder @returns {Promise<ToEmpty>} */
export async function toEmpty(fs, root, linkedFS = null) {
  const own = await copyOf(fs, root, await fs.children(join(root, ORIGINALS)));
  /** @type {string | undefined} */
  let unseen;
  const there = await linkedFS?.list(ORIGINALS).catch((err) => { unseen = String(/** @type {Error} */ (err).message); return null; });
  const folder = linkedFS && there ? await copyOf(linkedFS, '', there.filter((p) => p.split('/').length === 2).map((p) => p.slice(ORIGINALS.length + 1))) : null;
  // One that only a later version listed goes with the person's own word, as any other.
  const mine = new Set([...own.mine, ...folder?.mine ?? []]), all = [...own.records, ...folder?.records ?? []];
  const ids = [...own.records.keys()].filter((id) => !mine.has(id)), going = new Set([...ids, ...mine]);
  const filesOf = (/** @type {[string, unknown][]} */ of) => new Set(of.flatMap(([, r]) => (saysItsFiles(r) ? r.files.filter((f) => f.kept).map((f) => f.sha256) : [])));
  // A record that only the folder has was never told of, so it stays, and so do its files.
  const go = filesOf(all.filter(([id]) => going.has(id))), stay = filesOf(all.filter(([id]) => !going.has(id)));
  const goes = (/** @type {string} */ name) => { const d = keptDigest(`${ORIGINALS}/${name}`); return !!d && go.has(d) && !stay.has(d); };
  const settled = new Set(), waiting = new Set(all.map(([id]) => id).filter((id) => mine.has(id)));
  let unread = 0;
  for (const id of ids) {
    const r = own.records.get(id);
    if (!saysItsFiles(r)) { unread++; continue; }
    for (const [place, words] of Map.groupBy(r.settled, (/** @type {import('./triageWords.js').Word} */ w) => w.id)) { const w = latest(words); if (w && !isMemory(w) && (w.settled || w.as)) settled.add(place); }
  }
  return {
    ids, files: new Set([...own.names, ...folder?.names ?? []].filter(goes)).size, settled: settled.size, unread,
    unnamed: own.names.filter((n) => { const d = keptDigest(`${ORIGINALS}/${n}`); return !!d && !go.has(d) && !stay.has(d); }).length,
    waiting: waiting.size, here: ids.length > 0 || [...own.records.keys()].some((id) => mine.has(id)), ...(unseen === undefined ? {} : { unseen }),
  };
}

/** Whether two answers of toEmpty are of the same files. @param {ToEmpty} a @param {ToEmpty} b */
export function sameToEmpty(a, b) {
  const [x, y] = [a, b].map(({ ids, files, settled, unread, unnamed, waiting, here, unseen }) => JSON.stringify([[...ids].sort(), files, settled, unread, unnamed, waiting, here, unseen !== undefined]));
  return x === y;
}

/** Name these records as emptied, in a list that is written whole or not at all. @param {ProjectFS} fs @param {string} root @param {string[]} ids */
export async function listEmptied(fs, root, ids) {
  if (!ids.length) return;
  const path = join(root, ORIGINALS, LIST), was = await listText(fs, root), text = withEmptied(was, ids);
  if (text === was) return;
  await fs.write(`${path}.stemma-tmp`, text);
  await fs.rename(`${path}.stemma-tmp`, path);
}
