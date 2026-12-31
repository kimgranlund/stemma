// Where the binary and the MCP server put an export on disk, and what it may write over there (#1333). A download in the
// browser never replaces a file; a write to --out can, and the export of a font often has the name of the font itself.
//
//   A source format (.stemma.zip, UFO zip, .glyphs, .glyphspackage.zip) replaces only a file that an export of this project wrote,
//   byte for byte, so neither the font it was made from nor an export that somebody worked on since is lost.
//   A font or a picture replaces what has its name, since a folder of builds is filled again and again, but never the file the
//   project was made from. A CI run keeps no list (it writes nothing in the folder), so this rule holds there for all formats.
//
// What it goes by is cache/exported.json in the project's folder: { version, digests, from }. digests: the newest exports. from: the
// file --from read, by its digest and by the digest of its path, so it is known when it was edited or moved. Neither names a
// file or a folder. Without the list (an older project, a clone, a cleared cache/) each source format there is refused, and the
// file the project was made from is known by its bytes alone, from the record of the import in originals/.
//
// Exports: exportWriter, EXPORTED.

import { mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { digestOf } from '../src/core/digest.js';
import { RECORD } from '../src/store/originals.js';

export const EXPORTED = 'cache/exported.json';
/** How many exports the list holds. */
const MOST = 200;
/** By format and not by the file's ending: several fonts of one export come in a zip too. */
const SOURCE_FORMATS = new Set(['zip', 'ufo', 'glyphs', 'glyphspackage']);
const isDigest = (/** @type {unknown} */ d) => typeof d === 'string' && /^sha256:[0-9a-f]{64}$/.test(d);
const json = (/** @type {Uint8Array | null} */ bytes) => { try { return bytes && JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } }; // what is not JSON says nothing

/** @typedef {{ list(prefix?: string): Promise<string[]>, read(p: string): Promise<Uint8Array | null>, write(p: string, data: string): Promise<void> }} Folder the project's folder on disk */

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
      listed: !!says,
      digests: /** @type {string[]} */ (Array.isArray(says?.digests) ? says.digests.filter(isDigest) : []),
      from: isDigest(from?.digest) && isDigest(from?.path) ? /** @type {{ digest: string, path: string }} */ ({ digest: from.digest, path: from.path }) : null,
    };
  };
  /** @param {{ digests: string[], from: { digest: string, path: string } | null }} says */
  const keep = async ({ digests, from }) => {
    await disk.write(EXPORTED, `${JSON.stringify({ version: 1, digests: digests.slice(-MOST), ...(from ? { from } : {}) }, null, 1)}\n`)
      .catch(() => {}); // without the list the next export over this one is refused, and nothing is lost
  };
  const pathDigest = async (/** @type {string} */ path) => digestOf(new TextEncoder().encode(await realpath(path)));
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
      await keep({ ...await known(), from: { digest: await digestOf(new Uint8Array(await readFile(path))), path: await pathDigest(path) } });
    },
    /** Write one export, and answer its path. @param {Uint8Array} bytes @param {string} fileName @param {string} format @returns {Promise<string>} */
    async write(bytes, fileName, format) {
      const name = basename(fileName), dir = resolve(out), path = join(dir, name);
      const there = await stat(path).catch(() => null);
      const says = await known();
      const no = (/** @type {string} */ why) => new Error(`export ${format}: ${name} is already in ${dir}, and ${why}, so nothing was written over. Give another folder with --out, or give that ${there?.isDirectory() ? 'folder' : 'file'} another name.`);
      if (there?.isDirectory()) throw no('it is a folder');
      if (there) {
        const old = await digestOf(new Uint8Array(await readFile(path)));
        if (!mine.has(old) && !says.digests.includes(old)) {
          if (old === says.from?.digest || await pathDigest(path) === says.from?.path || await imported(old)) throw no('this project was made from it');
          if (!ci && SOURCE_FORMATS.has(format)) throw no(`it is not as an export of this project wrote it${says.listed ? '' : ' (this copy of the project has no list of its exports, so an older one has to be moved once)'}`);
        }
      }
      const digest = await digestOf(/** @type {Uint8Array<ArrayBuffer>} */ (bytes));
      mine.add(digest);
      // Before the file: a stop between the two leaves a digest of nothing, and not a file that nobody knows.
      if (!ci) await keep({ ...says, digests: [...says.digests.filter((d) => d !== digest), digest] });
      await mkdir(dirname(path), { recursive: true });
      await replace(path, bytes);
      return path;
    },
  };
}
