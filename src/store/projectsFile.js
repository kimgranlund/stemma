// All projects of this browser in one file, stemma-projects.zip, out and in
// (docs/design/stemma-project-folder.md, "All projects in one file"):
//
//   stemma-projects.json            the index: { format, formatVersion, stemma, projects: [{ id, name, file, sha256 }], missing: [{ id, name, why }] }
//   projects/<number>.stemma.zip    each project as its own export gives it
//
// What the file says is somebody's text: an id is checked here, before a folder is named by it. The store's two methods
// for it are in storeProjects.js.

import { sha256Hex, toText } from '../formats/filePaths.js';
import { ulid } from '../core/ids.js';
import { APP_VERSION, findProjectRoot, isCacheOrTemp } from './project.js';
import { zipProject } from './storeExport.js';
import { isFolderId } from './storeImport.js';
import { unzipTree, zipNames, zipTree } from './zip.js';
/** @import { Outgoing } from './storeExport.js' */

const FORMAT = 'stemma-projects', FORMAT_VERSION = 1;
export const INDEX = `${FORMAT}.json`;
/** The most bytes of files that go into one file, which is put together in memory: a choice, not a measurement. */
const MOST = 500_000_000;

/** @typedef {{ id: string, name: string }} Named */
/** @typedef {{ id: string | null, name: string, why: string }} Left a project that did not go along, and why */
/** @typedef {Named & { file: string, sha256: string }} Entry */
/** @typedef {Map<string, Uint8Array>} Tree */

/** The words of a failure. */
export const reasonOf = (/** @type {unknown} */ err) => (err instanceof Error ? err.message : String(err));

/**
 * The file of all projects. read gives what one project hands over, or throws with the reason that it cannot be read.
 * renamed: the projects whose folder has a name that is no project id, which got one here. bytes is null when none could be read.
 * @param {Named[]} projects in the order of the list @param {(id: string) => Promise<Outgoing>} read
 * @param {{ most?: number }} [opts] most: for a test, in place of MOST
 */
export async function writeProjects(projects, read, { most = MOST } = {}) {
  /** @type {Entry[]} */
  const entries = [];
  /** @type {Left[]} */
  const missing = [];
  /** @type {(Named & { was: string })[]} */
  const renamed = [];
  /** @type {Tree} */
  const files = new Map();
  let size = 0;
  for (const { id: was, name } of projects) {
    /** @type {Uint8Array} */
    let bytes;
    try {
      const out = await read(was);
      if (out.root == null) throw new Error('It is no longer in this browser');
      ({ bytes } = await zipProject(out, was));
      for (const d of out.tree.values()) size += d.length; // only of one that goes along
    } catch (err) { missing.push({ id: was, name, why: reasonOf(err) }); continue; }
    if (size > most) break;
    const id = isFolderId(was) ? was : ulid(), file = `projects/${entries.length + 1}.stemma.zip`;
    if (id !== was) renamed.push({ id, name, was });
    entries.push({ id, name, file, sha256: await sha256Hex(bytes) });
    files.set(file, bytes);
  }
  if (size > most) throw new Error(`The projects in this browser hold more than ${(most / 1e6).toLocaleString('en-US')} MB together, which is too much for one file. No file was made, and your projects are as they were. Open them one at a time and export each as a .stemma.zip`);
  const said = { projects: entries.map(({ id, name }) => ({ id, name })), missing, renamed };
  if (!entries.length) return { bytes: null, fileName: null, ...said };
  files.set(INDEX, new TextEncoder().encode(`${JSON.stringify({ format: FORMAT, formatVersion: FORMAT_VERSION, stemma: APP_VERSION, projects: entries, missing }, null, 2)}\n`));
  return { bytes: await zipTree(files), fileName: `${FORMAT}.zip`, ...said };
}

/** The index of a file of projects, checked: a file that breaks one of its rules is refused whole. @param {Uint8Array | undefined} bytes @returns {{ projects: Entry[], missing: Left[] }} */
function readIndex(bytes) {
  const refuse = (/** @type {string} */ why) => new Error(`${why}. Nothing was imported, and the projects in this browser are as they were. Unpack the file: each .stemma.zip in its projects folder opens on its own. One can take the place of a project here with the same id, which then goes to the trash`);
  /** @type {Record<string, unknown>} */
  let index;
  try { index = JSON.parse(toText(bytes) ?? ''); } catch { throw refuse(`${INDEX} in this file cannot be read`); }
  const isText = (/** @type {unknown} */ v) => typeof v === 'string';
  const version = index?.formatVersion;
  if (index?.format !== FORMAT || typeof version !== 'number') throw refuse(`${INDEX} in this file cannot be read`);
  if (version > FORMAT_VERSION) throw refuse('This file was made by a newer version of Stemma, which writes it in another way');
  const { projects, missing } = index;
  if (!Array.isArray(projects) || !projects.every((p) => p && [p.id, p.name, p.file, p.sha256].every(isText))) throw refuse(`${INDEX} in this file does not say which projects it holds`);
  if (!Array.isArray(missing) || !missing.every((p) => p && [p.name, p.why].every(isText))) throw refuse(`${INDEX} in this file does not say which projects are missing from it`);
  const ids = new Set(), files = new Set();
  for (const { id, name, file } of projects) {
    if (!isFolderId(id)) throw refuse(`${INDEX} gives ${name} the id ${id}, which is not the id of a Stemma project`);
    if (!/^projects\/\d+\.stemma\.zip$/.test(file)) throw refuse(`${INDEX} gives ${name} the file ${file}, which is not one of this file's projects`);
    if (ids.has(id)) throw refuse(`${INDEX} names the id ${id} twice`);
    if (files.has(file)) throw refuse(`${INDEX} names ${file} twice`);
    ids.add(id); files.add(file);
  }
  return { projects: projects.map(({ id, name, file, sha256 }) => ({ id, name, file, sha256 })), missing: missing.map(({ id, name, why }) => ({ id: isText(id) ? id : null, name, why })) };
}

/**
 * Read a file of all projects; null for another zip, told by the names in it with nothing unpacked. open gives a
 * project's files, or throws with the reason that it cannot come along. unnamed: the files that the index does not name.
 * @param {Uint8Array} bytes
 */
export async function readProjects(bytes) {
  if (!zipNames(bytes).includes(INDEX)) return null;
  /** @type {Map<string, string>} */
  const damaged = new Map();
  const zip = await unzipTree(bytes, { damaged }), { projects, missing } = readIndex(zip.get(INDEX));
  const open = async (/** @type {Entry} */ { file, sha256 }) => {
    const inner = zip.get(file);
    if (!inner) throw new Error(damaged.get(file) ?? `${file} is not in the file`);
    if (await sha256Hex(inner) !== sha256) throw new Error(`${file} is not the one that was put in this file`);
    /** @type {Tree} */
    const tree = new Map([...await unzipTree(inner)].filter(([p]) => !isCacheOrTemp(p)));
    const root = findProjectRoot([...tree.keys()]);
    if (root == null) throw new Error(`${file} has no stemma.json, so it is not a project`);
    return { tree, root };
  };
  const named = new Set([INDEX, ...projects.map((p) => p.file)]);
  return {
    projects: projects.map((p) => ({ id: p.id, name: p.name, open: () => open(p) })),
    missing,
    unnamed: [...zip.keys(), ...damaged.keys()].filter((p) => !named.has(p)),
  };
}
