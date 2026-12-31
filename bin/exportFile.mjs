// Where the binary and the MCP server put an export on disk, and what it may write over there (#1333). A download in the
// browser never replaces a file; a write to --out can, and the export of a font often has the name of the font itself.
//
//   A source format (.stemma.zip, UFO zip, .glyphs, .glyphspackage.zip) replaces only a file that an export of this project wrote,
//   byte for byte, so an export that somebody worked on since is not lost, nor is the font the project was made from.
//   A font replaces what has its name, since a folder of builds is filled again and again, but not the file the project was
//   made from. A CI run keeps no list (it writes nothing in the folder), so this rule holds there for all formats.
//
// What it goes by is cache/exported.json in the project's folder: { version, digests, from }. digests: the newest exports of a
// source format, and those written where the project's source was; each is one digest of the file's place and its bytes, since an
// unedited export can have the very bytes of its source, and then only the place tells the two apart. from: the file --from read,
// by its bytes and by its place, so it is known when it was edited or when it was moved, but not when it was both. A place is the
// path from the project's folder, so a folder that holds both can be moved. Nothing in the list names a file or a folder.
// Without the list (an older project, a clone, a cleared cache/) each source format there is refused, and the file the
// project was made from is known by its bytes alone, from the record of the import in originals/.
//
// Exports: exportWriter, exportedLine, EXPORTED.

import { mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { digestOf } from '../src/core/digest.js';
import { EXPORT_FORMATS } from '../src/export/formats.js';
import { RECORD } from '../src/store/originals.js';

export const EXPORTED = 'cache/exported.json';
/** How many exports the list holds. */
const MOST = 1000;
/** What the shell says of one export. @param {string} path @param {Set<string>} same the files that held it already */
export const exportedLine = (path, same) => (same.has(path) ? `${path} is this export already, so it was left as it is` : `wrote ${path}`);
/** By format and not by the file's ending: several fonts of one export come in a zip too. */
const isSource = (/** @type {string} */ format) => { const f = Object.entries(EXPORT_FORMATS).find(([id]) => id === format)?.[1]; return !f?.fonts && !f?.variable; };
const isDigest = (/** @type {unknown} */ d) => typeof d === 'string' && /^sha256:[0-9a-f]{64}$/.test(d);
const json = (/** @type {Uint8Array | null} */ bytes) => { try { return bytes && JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } }; // what is not JSON says nothing

/** @typedef {{ root: string, list(prefix?: string): Promise<string[]>, read(p: string): Promise<Uint8Array | null>, write(p: string, data: string): Promise<void> }} Folder the project's folder on disk */

/**
 * @param {{ disk: Folder, out: string, ci: boolean, replace: (path: string, data: Uint8Array) => Promise<void> }} opts
 *   ci: write nothing in the folder; replace: write a file whole or not at all
 */
export function exportWriter({ disk, out, ci, replace }) {
  /** What this process wrote, also where the list could not be. @type {Set<string>} */
  const mine = new Set();
  /** Read each time: another process may have exported since. */
  const known = async () => {
    const says = json(await disk.read(EXPORTED).catch(() => null)); // a folder that cannot be read says nothing
    const from = says?.from;
    return {
      digests: /** @type {string[]} */ (Array.isArray(says?.digests) ? says.digests : []),
      from: isDigest(from?.digest) && isDigest(from?.path) ? /** @type {{ digest: string, path: string }} */ ({ digest: from.digest, path: from.path }) : null,
    };
  };
  /** @param {{ digests: string[], from: { digest: string, path: string } | null }} says */
  const keep = async ({ digests, from }) => {
    await disk.write(EXPORTED, `${JSON.stringify({ version: 1, digests: digests.slice(-MOST), ...(from ? { from } : {}) }, null, 1)}\n`)
      .catch(() => {}); // without the list the next export over this one is refused, and nothing is lost
  };
  const textDigest = (/** @type {string} */ text) => digestOf(new TextEncoder().encode(text));
  /** Of the file a link leads to; of a file that is not there, by its folder. @param {string} path */
  const placeOf = async (path) => {
    const abs = await realpath(path).catch(async () => join(await realpath(dirname(path)), basename(path)));
    return textDigest(relative(await realpath(disk.root), abs).split(sep).join('/'));
  };
  /** Whether the project's import record names these bytes: of a project made before the list was, or after cache/ was cleared. @param {string} digest */
  const imported = async (digest) => {
    for (const p of (await disk.list('originals').catch(() => [])).filter((x) => RECORD.test(x))) {
      const sha = json(await disk.read(p).catch(() => null))?.from?.sha256;
      if (typeof sha === 'string' && `sha256:${sha}` === digest) return true;
    }
    return false;
  };

  return {
    /** The project was made from this file or folder. A folder is never replaced by a file. @param {string} path */
    async madeFrom(path) {
      if (!(await stat(path)).isFile()) return;
      await keep({ ...await known(), from: { digest: await digestOf(new Uint8Array(await readFile(path))), path: await placeOf(path) } });
    },
    /** Write one export. wrote: false when the file held these bytes already and was left alone. @param {Uint8Array} bytes @param {string} fileName @param {string} format @returns {Promise<{ path: string, wrote: boolean }>} */
    async write(bytes, fileName, format) {
      const name = basename(fileName), dir = resolve(out), path = join(dir, name);
      await mkdir(dir, { recursive: true });
      const there = await stat(path).catch(() => null);
      const says = await known(), { from } = says, place = await placeOf(path);
      const atSource = place === from?.path;
      const no = (/** @type {string} */ why) => new Error(`export ${format}: ${name} is already in ${dir}, and ${why}, so nothing was written over. Give another folder (--out, where stemma is started), or give that ${there?.isDirectory() ? 'folder' : 'file'} another name.`);
      if (there?.isDirectory()) throw no('it is a folder');
      const digest = await textDigest(`${place} ${await digestOf(/** @type {Uint8Array<ArrayBuffer>} */ (bytes))}`);
      if (there) {
        const old = await readFile(path).then((b) => digestOf(new Uint8Array(b)), () => { throw no('it cannot be read'); });
        const was = await textDigest(`${place} ${old}`);
        if (!mine.has(was) && !says.digests.includes(was)) {
          if (was === digest) return { path, wrote: false }; // it holds these bytes already, and may be the source: not written, and not taken for ours
          if (atSource || old === from?.digest || await imported(old)) throw no('it is the font this project was made from, or is in its place');
          if (!ci && isSource(format)) throw no('the project has no record of writing it as it is now (an export is kept on record in this copy of the project alone, in its cache/)');
        }
      }
      mine.add(digest);
      // Before the file: a stop between the two leaves a digest of nothing, and not a file that nobody knows.
      if (!ci && (isSource(format) || atSource)) await keep({ ...says, digests: [...says.digests.filter((d) => d !== digest), digest] });
      await replace(path, bytes);
      return { path, wrote: true };
    },
  };
}
