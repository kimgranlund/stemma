// The store's two methods for the file of all projects (projectsFile.js): every project out, and those that are not
// here yet back in. Nothing that is here is written over (docs/design/stemma-project-folder.md, "All projects in one file").

import { basename, join, toBytes, toText } from '../formats/filePaths.js';
import { createMemoryFS, eachFile } from './fs.js';
import { JOURNAL, outgoingTree, writeBatch } from './project.js';
import { comparedFiles, openedFrom } from './openHere.js';
import { OPENED_FROM } from './storeLinked.js';
import { INDEX, readProjects, reasonOf, writeProjects } from './projectsFile.js';
import { isProjectId } from './storeImport.js';
/** @import { ProjectFS, Batch } from './project.js' */
/** @import { Outgoing } from './storeExport.js' */
/** @import { Left, Named, Tree } from './projectsFile.js' */

/** Whether two projects hand over the same files. @param {Tree} a @param {Tree} b */
const isSame = (a, b) => a.size === b.size && [...a].every(([p, d]) => {
  const e = b.get(p);
  return !!e && e.length === d.length && d.every((v, i) => v === e[i]);
});

/**
 * How to take a project from the file by itself, and what that does to the ones here: its own zip opens under the id its
 * stemma.json gives (storeImport.js, importTree), which need not be the id of the folder it is in. @param {{ tree: Tree, root: string }} project @param {string} id
 */
function byItself({ tree, root }, id) {
  /** @type {unknown} */
  let own;
  try { own = JSON.parse(toText(tree.get(join(root, 'stemma.json'))) ?? '').id; } catch { /* it opens under a new one */ }
  return `To take the one from the file, unpack the file and open its .stemma.zip: ${!isProjectId(own) ? 'it opens beside the one here' : own === id ? 'it takes the place of the one here, and Stemma asks first where that could lose work'
    : `it opens under another id, ${own}, where it takes the place of a project that is here, and Stemma asks first where that could lose work`}`;
}

/** A failure with the words to say of it. */
class NotBrought extends Error {}

/**
 * Write a project that is not here, whatever a cut import or save left in its folder: no project until the journal that
 * puts every stemma.json in place is ready, and a whole one from then on. Returns what to say of one that its next open
 * finishes, or null. clears: whether the next import and Free storage may remove what is left here, which needs Web Locks.
 * @param {ProjectFS & { removeTree: (path: string) => Promise<void> }} fs @param {{ tree: Tree, root: string }} project @param {boolean} clears
 */
async function writeNew(fs, { tree: brought, root }, clears) {
  // With the record that an open writes, so that a later open knows whether anything changed here since (openHere.js).
  const files = await comparedFiles(createMemoryFS(brought, { copies: false })).then((r) => r.files, () => null);
  const tree = files ? new Map([...brought, /** @type {[string, Uint8Array]} */ ([join(root, OPENED_FROM), toBytes(openedFrom(null, files))])]) : brought;
  const isManifest = (/** @type {string} */ p) => basename(p) === 'stemma.json';
  /** @type {Batch} */
  const batch = { landed: false };
  let begun = false;
  try {
    await fs.removeTree('');
    await eachFile([...tree].filter(([p]) => !isManifest(p)), ([p, d]) => fs.write(p, d));
    begun = true;
    await writeBatch(fs, root, new Map([...tree].filter(([p]) => isManifest(p))), [], { first: join(root, 'stemma.json'), batch });
    return null;
  } catch (err) {
    if (batch.landed) return `It is here whole, and its next open finishes putting it in place (${reasonOf(err)})`;
    // The journal first and alone: its last line may have reached the disk though the write threw, and then this is a whole project.
    if (begun) {
      try { await fs.remove(join(root, JOURNAL)); } catch { throw new NotBrought(`It could not be written to the end (${reasonOf(err)}), and it may be here whole. Import the file again, which tells`); }
    }
    const cleared = await fs.removeTree('').then(() => true, () => false);
    const left = cleared ? 'Nothing of it is left here' : `Part of it is left here, which is no project${clears ? ' and which the next import or Free storage takes away' : ''}`;
    throw new NotBrought(`It could not be written (${reasonOf(err)}). ${left}. If this browser is out of room, make some. Then ${cleared || clears ? 'import the file again' : 'unpack the file and open the project\'s own .stemma.zip'}`);
  }
}

/**
 * The store's two methods for the file.
 * @param {{
 *   projectFS: (id: string) => ProjectFS & { removeTree: (path: string) => Promise<void> },
 *   list: () => Promise<Named[]>,
 *   ifFree: ((id: string, fn: () => Promise<void>) => Promise<boolean>) | null,
 *   outgoing: (id: string) => Promise<Outgoing>,
 *   noProject: (id: string, paths: string[]) => Promise<boolean>,
 *   drop: (id: string) => void,
 * }} parts ifFree: run something under a project's lock unless another tab holds it, and say whether it ran; null with no Web Locks. outgoing: for then, what a
 *   project hands over. drop: forget what the store remembers of a project.
 */
export function projectsFile({ projectFS, list, ifFree, outgoing, noProject, drop }) {
  /** What a project hands over, under its lock if that is free. @param {string} id */
  async function readFree(id) {
    if (!ifFree) return outgoing(id);
    /** @type {Outgoing | null} */
    let out = null;
    if (!await ifFree(id, async () => { out = await outgoingTree(projectFS(id)); })) throw new Error('Another tab is using it. Close that tab, or wait until it is done, and download again');
    return /** @type {Outgoing} */ (/** @type {unknown} */ (out));
  }

  return {
    /** Every project of this browser in one file, with those that are not in it and why. @param {{ most?: number }} [opts] */
    async exportProjects(opts = {}) { return writeProjects(await list(), readFree, opts); },

    /**
     * Put the projects of such a file into this browser; null for another zip. A project that is here stays as it is.
     * brought: written now, with note where its next open finishes it. same: here already, with the same files. kept: here
     * in another version, with way, how to take the one from the file. failed: not written, and why. missing: what the file itself says it has not.
     * @param {{ bytes: Uint8Array }} req
     */
    async importProjects({ bytes }) {
      const file = await readProjects(bytes);
      if (!file) return null;
      const brought = /** @type {(Named & { note: string | null })[]} */ ([]), same = /** @type {Named[]} */ ([]), kept = /** @type {(Named & { way: string })[]} */ ([]), failed = /** @type {Left[]} */ ([]);
      for (const { id, name, open } of file.projects) {
        const one = async () => {
          const project = await open(), fs = projectFS(id), paths = await fs.list(); // listed last: with no Web Locks another tab may be writing
          if (!await noProject(id, paths)) {
            const here = await (ifFree ? outgoingTree(fs) : outgoing(id)).catch(() => null);
            if (here && isSame(here.tree, project.tree)) same.push({ id, name });
            else if (ifFree) kept.push({ id, name, way: byItself(project, id) });
            else throw new NotBrought(`This browser has a project under the same id, and it cannot tell whether another tab is writing it, so that one was left as it is. ${byItself(project, id)}`);
            return;
          }
          if (!ifFree && paths.length) throw new NotBrought('Part of a project is here under the same id, and this browser cannot tell whether another tab is writing it, so it was left as it is. Unpack the file and open the project\'s own .stemma.zip');
          drop(id);
          brought.push({ id, name, note: await writeNew(fs, project, !!ifFree) });
        };
        try {
          if (!ifFree) await one();
          else if (!await ifFree(id, one)) throw new NotBrought('Another tab is using a project under the same id. Close that tab, or wait until it is done, and import the file again');
        } catch (err) { failed.push({ id, name, why: reasonOf(err) }); }
      }
      for (const name of file.unnamed) failed.push({ id: null, name, why: `${INDEX} does not name this file, so it was left out` });
      return { brought, same, kept, failed, missing: file.missing };
    },
  };
}
