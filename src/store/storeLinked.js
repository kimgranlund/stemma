// A linked folder on disk kept in step with the project in the store (Chromium's File System
// Access): only changed files are written, and a file changed on disk since the last sync is never
// overwritten. Split from store.js.

import { SAVE_TOKEN, exportTree, isCutShort, projectRoot } from './project.js';
import { ORIGINALS, nameTakenText, takesName } from './originals.js';
import { isJoined, joinOriginals, originalsIn } from './originalsJoin.js';
import { join, hashBytes, toText } from '../formats/filePaths.js';

/** As much of a folder (fs.js) as a join of originals/ asks for by itself. @typedef {{ read: (path: string) => Promise<Uint8Array | null>, list: (prefix?: string) => Promise<string[]>, write: (path: string, data: string) => Promise<void> }} FolderFS */
/** Which files the project's folder had when it was last in step with the linked one, with a stamp or a hash. */
export const LINKED_STATE = 'cache/linked.json';
/** What a project was opened from, beside its files (openHere.js, openedFrom). */
export const OPENED_FROM = 'cache/opened-from.json';
/** The stamps of kept files in it, by name. @param {Record<string, string>} state */
const stampsIn = (state) => Object.fromEntries(Object.entries(state).filter(([p]) => p.startsWith(`${ORIGINALS}/`)).map(([p, note]) => [p.slice(ORIGINALS.length + 1), note]));
/** The entries for what a copy has in originals/ now. @param {import('./originalsJoin.js').Copy} folder @param {string[]} written */
const stampsOf = (folder, written) => Object.fromEntries([...new Set([...[...folder.names].map((name) => `${ORIGINALS}/${name}`), ...written])].map((p) => [p, folder.notes.get(p.slice(ORIGINALS.length + 1)) ?? '']));

/** The note of a file that the folder had under another name, before its hash: it is not written there, also when that one is gone. */
export const ELSEWHERE = 'elsewhere:';

/**
 * Join originals/ with the linked folder's and touch nothing else there: for a word on a place and for an emptying, which no save has to bring.
 * @param {FolderFS} fs the project's folder in the store @param {FolderFS} linkedFS the linked folder
 * @param {{ remove?: (path: string) => Promise<void> }} [opts] remove: how the store lets an emptied file go
 */
export async function joinOnly(fs, linkedFS, { remove } = {}) {
  if ((await linkedFS.read('stemma.json')) == null) throw new Error('The folder holds no stemma.json');
  const paths = await fs.list(), root = (await projectRoot(fs, paths)) ?? '', top = root ? `${root}/` : '';
  const stateFile = join(root, LINKED_STATE), last = JSON.parse(toText(await fs.read(stateFile)) ?? '{}');
  const folder = await originalsIn(linkedFS, '', { notes: stampsIn(last) });
  if (folder.taken) throw new Error(nameTakenText(folder.taken, 'what was said of a place', 'the folder'));
  const { written, restored, emptied } = await joinOriginals([await originalsIn(fs, root, { paths: paths.filter((p) => p.startsWith(top) && isJoined(p.slice(top.length))), trusted: true, whole: true, ...(remove ? { remove } : {}) }), folder]);
  // The files that are not in originals/ keep their notes: nothing here looked at them.
  await fs.write(stateFile, JSON.stringify({ ...Object.fromEntries(Object.entries(last).filter(([p]) => !p.startsWith(`${ORIGINALS}/`))), ...stampsOf(folder, written) }));
  return { restored, emptied };
}

/**
 * Sync the project to a linked folder: the .stemma folder on disk, as an fs
 * over the FileSystemDirectoryHandle the person picked. Writes only changed
 * files. A file changed on disk since the last sync is not overwritten: it
 * comes back in `conflicts`. Sources linked from outside the folder are
 * left out, in `skipped`. originals/ is joined, not compared: each side gets what
 * it lacks of the other's (originalsJoin.js), and no kept file is read again while
 * its stamp in cache/linked.json is the one on disk. `restored`: kept files
 * somebody had changed there, which are written again as they were. `spoiled`:
 * those that no copy has whole any more. `emptied`: what an emptying came to here (originalsJoin.js).
 * While a save that was cut short is still to be finished it throws with cutShort and writes nothing on either side: the
 * files of that save are not all in place, so one that is not would look like one Stemma removed.
 * @param {any} fs the project's folder in the store
 * @param {any} linkedFS the linked folder, as an fs over its directory handle; guard(path, kept, bytes), when it writes later: a source it is to replace, and the kept file that has its bytes
 * @param {{ remove?: (path: string) => Promise<void> }} [opts] as for joinOnly
 */
export async function syncToLinked(fs, linkedFS, { remove } = {}) {
  const all = /** @type {string[]} */ (await fs.list()), root = await projectRoot(fs, all);
  // The mark of the last save, read before the journal and the files: a save that starts after this leaves another, and is then asked about.
  const mark = toText(await fs.read(join(root, SAVE_TOKEN)));
  if (await isCutShort(fs, root)) throw Object.assign(new Error('another save of this project was cut short, or is still running in another tab, so nothing was written to the folder. Save again'), { cutShort: true });
  const paths = all.filter((p) => !p.endsWith('.stemma-tmp'));
  const own = (/** @type {string} */ full) => (root ? full.slice(root.length + 1) : full), inRoot = (/** @type {string} */ full) => !root || full.startsWith(`${root}/`);
  const joined = paths.filter((p) => inRoot(p) && isJoined(own(p)));
  const tree = await exportTree(fs, new Set(joined));
  const stateFile = join(root, LINKED_STATE);
  const last = JSON.parse(toText(await fs.read(stateFile)) ?? '{}');
  const next = {}, written = [], conflicts = [], skipped = [];
  /** @type {[string, Uint8Array, string][]} */
  const toWrite = [];
  /** @type {Map<string, Uint8Array>} what those writes and the removals below take away */
  const replacing = new Map();
  for (const [full, bytes] of tree) {
    if (!inRoot(full)) { skipped.push(full); continue; }
    const p = own(full), h = hashBytes(bytes);
    const disk = await linkedFS.read(p);
    const dh = disk ? hashBytes(disk) : null;
    if (dh === h) { next[p] = h; continue; }
    if (dh === null && last[p] === ELSEWHERE + h) { next[p] = last[p]; continue; }
    if (dh === null || dh === last[p]) { toWrite.push([p, bytes, h]); if (disk) replacing.set(p, disk); continue; }
    conflicts.push(p);
    if (last[p]) next[p] = last[p];
  }
  // Files Stemma removed since the last sync (a closed proposal, a deleted glyph) go from disk too, unless they changed there
  // since. One in originals/ never does.
  const gone = [];
  for (const [p, h] of Object.entries(last)) {
    if (isJoined(p) || tree.has(root ? join(root, p) : p)) continue;
    const disk = await linkedFS.read(p);
    if (disk == null) continue;
    if (hashBytes(disk) === h) { gone.push(p); replacing.set(p, disk); } else { conflicts.push(p); next[p] = h; }
  }
  // The folder has no journal, so originals/ goes first, before anything is written over. A checkpoint goes after the objects
  // it lists (#889). A sync that stops leaves neither without them.
  const folder = await originalsIn(linkedFS, '', { notes: stampsIn(last) });
  const { written: kept, restored, spoiled, guards, emptied } = await joinOriginals([await originalsIn(fs, root, { paths: joined, trusted: true, whole: true, ...(remove ? { remove } : {}) }), folder], { replacing });
  written.push(...kept);
  // The project's own file of that name, which a save gave another (originals.js, freeName), is there already under its own.
  const same = folder.taken ? await linkedFS.read(folder.taken) : null;
  const isThere = (/** @type {string} */ p, /** @type {Uint8Array} */ bytes) => !!same && !replacing.has(p) && takesName(p.replace(/-\d+$/, '')) && hashBytes(same) === hashBytes(bytes);
  // Each file that is there now, with the stamp its bytes were found whole under, or none.
  Object.assign(next, stampsOf(folder, written));
  // A file that is new in the folder goes before what names it: glyph files, each layer's contents.plist, a UFO's other lists, the
  // designspace, stemma.json, and then what was there already. Else a sync that stops between two of them leaves a list that
  // names a file that is not there, and the glyph is lost when the folder is read again, or the project does not open. And where a
  // glyph takes the file name of another, that one's drawing is in its new file before the old one is written over (#994).
  const LISTS = [/(^|\/)contents\.plist$/, /\.plist$/, /\.designspace$/, /^stemma\.json$/];
  const turn = (/** @type {string} */ p) => (/(^|\/)history\/checkpoints\//.test(p) ? 6 : replacing.has(p) ? 5 : LISTS.findIndex((list) => list.test(p)) + 1);
  // Looked at once more just before it goes: comparing the whole folder first takes a while, and somebody may have saved meanwhile.
  const changedSince = async (/** @type {string} */ p) => {
    const was = replacing.get(p), now = await linkedFS.read(p);
    if ((now && hashBytes(now)) === (was ? hashBytes(was) : null)) return false;
    conflicts.push(p);
    if (last[p]) next[p] = last[p];
    return true;
  };
  // Another program that empties originals/ may have found nothing that names the kept file, just before its record came.
  const guard = async (/** @type {string} */ p) => {
    const [kept, bytes] = guards.get(p) ?? [];
    if (!kept) return;
    if (linkedFS.guard) linkedFS.guard(p, kept, bytes);
    else if ((await linkedFS.read(kept)) == null) await linkedFS.write(kept, bytes);
  };
  for (const [p, bytes, h] of toWrite.sort(([a], [b]) => turn(a) - turn(b))) if (isThere(p, bytes)) next[p] = ELSEWHERE + h; else if (!await changedSince(p)) { await guard(p); await linkedFS.write(p, bytes); next[p] = h; written.push(p); }
  const removed = [];
  for (const p of gone) if (!await changedSince(p)) { await guard(p); await linkedFS.remove(p); removed.push(p); }
  await fs.write(stateFile, JSON.stringify(next));
  // The folder has every file as it is here, so an open has nothing to ask about until the next save (openHere.js, isUnsaved).
  if (!conflicts.length && !skipped.length) {
    const from = join(root, OPENED_FROM);
    let was = {};
    try { was = JSON.parse(toText(await fs.read(from)) ?? '{}'); } catch { /* a damaged record says nothing, and must not stop a sync */ }
    await fs.write(from, JSON.stringify({ ...was, saved: mark }));
  }
  return { written, conflicts, skipped, removed, restored, spoiled, emptied };
}
