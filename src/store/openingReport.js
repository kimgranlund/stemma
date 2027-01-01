// What an open found, in words: the line for one problem, and the app's whole message. The app's status line
// (src/ui/fileMenu.js) and the stemma binary (bin/terminal.mjs) both say a problem with problemLine, so the
// words are the same whichever door opened the font.

import { ulidTime } from '../core/ids.js';

/**
 * A problem found on opening a font: the glyph or the file it is about, when it is about one, and what is wrong.
 * altered: reading changed or left out something the file has, so a save keeps it that way; set where the problem is
 * made. Without it, what the problem is about is kept as it is, or got something it lacked, such as an id; or the
 * line is said of every file of its kind, whatever that file has (a compiled font's hints).
 * places: each place in a file it is about (src/core/problemIds.js), at least one; every maker gives them.
 * more: what the problem only counts, in words: a CI run says it, since it has no record to look in.
 * @typedef {{ glyph?: string, file?: string, problem: string, more?: string, fix?: string, altered?: true, places?: ReadPlace[] }} OpeningProblem
 */

/**
 * A place as an open's reader gives it. layer: the id in the font of the smart or intermediate layer it is on, which its
 * file's folder does not tell once a save has numbered the folders again. Only the open that read it holds this; a record does not.
 * @typedef {import('../core/problemIds.js').ProblemPlace & { layer?: string }} ReadPlace
 */

/**
 * One problem as a line: what it is about, then what is wrong. A skill's problem opens with its file already,
 * so the file is not said again.
 * @param {OpeningProblem} problem
 * @returns {string}
 */
export function problemLine({ glyph, file, problem }) {
  const about = glyph ?? file;
  return about && !problem.startsWith(`${about}:`) ? `${about} ${problem}` : problem;
}

/**
 * The app's message once a font is open: what was opened, from where, the notes and every problem.
 * @param {{ opened: string, from: string, notes: string[], problems: OpeningProblem[] }} report what the files service answers an open with
 * @returns {string}
 */
export function openedMessage({ opened, from, notes, problems }) {
  return [`Opened ${opened} from ${from}`, ...notes, ...problems.map(problemLine)].join(' · ');
}

/**
 * The project that is in the way of an open (openHere.js). name: null where its stemma.json does not say. seen: names what was compared, so
 * that an answer to the question is one to what is there. times: when each of the two was last edited, in milliseconds.
 * differs: how many glyphs and other files are not the same, or null where the project here could not be read.
 * @typedef {{ name: string | null, seen: string, times: { here: number | null, file: number | null }, differs: { glyphs: number, files: number } | null }} InTheWay
 */

/** The same, with its id. linked: what is opened is a folder that stays linked. @typedef {InTheWay & { id: string, linked: boolean }} ProjectHere */

/** @param {number} n @param {string} one */
const count = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** What is not the same in the two, as a sentence. @param {ProjectHere['differs']} differs */
function differsText(differs) {
  if (!differs) return 'The one here could not be read, so the two were not compared.';
  const { glyphs, files } = differs, parts = [glyphs && count(glyphs, 'glyph'), files && count(files, glyphs ? 'other file' : 'file')].filter(Boolean);
  return `${parts.join(' and ')} ${glyphs + files === 1 ? 'differs' : 'differ'}.`;
}

/** A time in words. @param {number} at */
const inWords = (at) => new Date(at).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' });

/**
 * The question before an open takes the place of a project that may have work the file does not have (#1349), a paragraph each.
 * The page's window offers Keep both, Replace and Cancel; a linked folder has no Keep both.
 * @param {ProjectHere} here @param {string} from the name of the file or folder @param {(at: number) => string} [when] a time in words
 */
export function placeQuestion({ name, linked, times, differs }, from, when = inWords) {
  const called = name ?? 'project';
  return [
    `The ${called} in this browser is not the same as the one in ${from}. ${differsText(differs)} It may have work that ${from} does not have.`,
    [times.here !== null && `Last edit here: ${when(times.here)}.`, times.file !== null && `In ${from}: ${when(times.file)}.`].filter(Boolean).join(' '),
    linked ? `Replace puts the one in ${from} in place of the one here. Stemma cannot bring that one back afterwards. To keep it, cancel and export it first.`
      : `Keep both opens the one in ${from} as another project, and the one here stays as it is. Replace puts it in place of the one here, which Stemma cannot bring back afterwards.`,
    linked && 'A linked folder has no Keep both: the next save would turn the project in your folder into another one.',
  ].filter((line) => typeof line === 'string' && line !== '');
}

/**
 * What to call each project of a list: its name, and where two have the same one, when each was made or kept here too, or the id where that does not tell them apart.
 * @param {{ id: string, name: string }[]} list @param {(at: number) => string} [when]
 */
export function projectLabels(list, when = (at) => new Date(at).toLocaleString([], { dateStyle: 'long', timeStyle: 'medium' })) {
  const once = (/** @type {string[]} */ all) => { const seen = new Map(); for (const x of all) seen.set(x, (seen.get(x) ?? 0) + 1); return (/** @type {string} */ x) => seen.get(x) === 1; };
  const dated = list.map(({ id, name }) => { const at = ulidTime(id); return `${name} (${at === null ? id : `made ${when(at)}`})`; }), ownName = once(list.map((p) => p.name)), ownDate = once(dated);
  return new Map(list.map(({ id, name }, i) => [id, ownName(name) ? name : ownDate(dated[i]) ? dated[i] : `${name} (${id})`]));
}

/** What a caller that asks nothing says of the same. @param {ProjectHere} here @param {string} from */
export const notOpenedText = ({ name, differs }, from) => `${from} was not opened: this browser has ${name ?? 'the same project'} already, and it may have work that ${from} does not have. ${differsText(differs)} It is as it was. To open ${from} in its place, export the one here if you want to keep it, delete it, then open ${from} again.`;
