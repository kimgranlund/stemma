// What the Open window says of the file of all projects (src/store/storeProjects.js): a line for the status, and under the
// button every project by name, first those that stayed behind (docs/design/stemma-project-folder.md, "All projects in one file").

import { projectLabels } from '../store/openingReport.js';

/** A project by its name, and by its id where it has one: two may have the same name. @typedef {{ id: string | null, name: string }} Called */
/** @typedef {Called & { why: string }} Left */
/** What came of a download. @typedef {{ fileName: string | null, projects: Called[], missing: Left[], renamed: Called[] }} TakenOut */
/** What came of an import. @typedef {{ brought: (Called & { note: string | null })[], same: Called[], kept: (Called & { way: string })[], failed: Left[], missing: Left[] }} BroughtIn */

const count = (/** @type {number} */ n) => `${n} ${n === 1 ? 'project' : 'projects'}`;
/** A reason of the store as a sentence: some end with a point and some do not. @param {string} text */
const sentence = (text) => `${text.replace(/\.$/, '')}.`;

/** What to call each of these projects, as the list of the window does. @param {Called[]} all */
function called(all) {
  const labels = projectLabels(all.flatMap(({ id, name }) => (id === null ? [] : [{ id, name }])));
  return (/** @type {Called} */ { id, name }) => (id === null ? name : labels.get(id) ?? name);
}

/** @param {TakenOut} r @returns {{ said: string, lines: string[] }} */
export function takenOutSaid({ fileName, projects, missing, renamed }) {
  const name = called([...projects, ...missing]);
  const lines = [
    ...missing.map((p) => `${name(p)} is not in the file. ${sentence(p.why)}`),
    ...renamed.map((p) => `${name(p)} has a new id in the file, since its own is not one that Stemma gives.`),
    ...(projects.length ? [`In the file: ${projects.map(name).join(', ')}.`] : []),
  ];
  if (!fileName) return { said: missing.length ? 'No file was made: no project here could be read. They are as they were' : 'No file was made: no project is saved in this browser yet', lines };
  return { said: `Downloaded ${fileName} with ${count(projects.length)}${missing.length ? `. ${count(missing.length)} could not go along` : ''}`, lines };
}

/** @param {BroughtIn} r @param {string} from the name of the file @returns {{ said: string, lines: string[] }} */
export function broughtInSaid({ brought, same, kept, failed, missing }, from) {
  const left = kept.length + failed.length + missing.length, name = called([...brought, ...same, ...kept, ...failed, ...missing]);
  return {
    said: [
      brought.length ? `Brought ${count(brought.length)} from ${from} into this browser` : same.length && !left ? `Every project of ${from} is in this browser already` : `Nothing new came from ${from}`,
      left && `${count(left)} did not come along`,
    ].filter(Boolean).join('. '),
    lines: [
      ...failed.map((p) => `${name(p)} did not come along. ${sentence(p.why)}`),
      ...missing.map((p) => `${name(p)} was not in the file when it was made. ${sentence(p.why)}`),
      ...kept.map((p) => `${name(p)} is here in another version, which stays as it is. ${sentence(p.way)}`),
      ...brought.flatMap((p) => (p.note ? [`${name(p)}: ${sentence(p.note)}`] : [])),
      ...(brought.length ? [`New in this browser: ${brought.map(name).join(', ')}.`] : []),
      ...(same.length ? [`Here already, and the same: ${same.map(name).join(', ')}.`] : []),
    ],
  };
}
