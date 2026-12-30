// The session script as git keeps it (#703; docs/design/foundation-gaps.md, "Saved, versioned scripts"):
// history/scripts/ is committed, and in a public font repository published. The acts stay whole, with their
// reasons, so the copy still replays; what only says what a person typed goes, and the copy in vocab/scripts/,
// which stays out of git, keeps it.
//
//   committedLine({ line: '# request: …', by: 'person' })               null: the line is left out
//   committedLine({ line: 'edit moveNods …', by: 'agent', error: '…' })  # failed (agent) edit
//   committedLine({ line: 'open /Users/me/Work/A.stemma', … })           # open A.stemma (…)

import { COMMAND_SPECS } from './commandSpecs.js';
import { splitWhy } from './pipeline.js';
import { isHeldMark } from './scriptFile.js';
import { needsSkipNone, SKIP_NONE } from './replayNumbers.js';
import { shortPaths } from '../core/shortPaths.js';
import { jsonWord } from '../core/words.js';

/** @typedef {{ line: string, by: import('../core/policy.js').CallerKind | 'view', error?: string, stopped?: boolean, step?: 'file', answered?: { choice: number | null }, ofFailed?: boolean, took?: boolean, closed?: boolean }} ScriptEntry took: a step outside a replay, or one that failed, took a $p number; closed: a rejection of what a replay does not hold */

/** A line whose why, after a lone -- or as --why "…", has its paths cut; the words of the act stay as they are. @param {string} line */
function shortWhy(line) {
  const { why } = splitWhy(line);
  const act = why ? line.slice(0, line.length - why.length) : line;
  return act.replace(/(\s--why\s+)("[^"]*"|'[^']*'|\S+)/, (_, flag, said) => flag + shortPaths(said)) + shortPaths(why);
}

/** The commands whose words are a path, or a project's or checkpoint's name. */
const NAMES_FILES = new Set(['open', 'save', 'new', 'delete', 'restore', 'checkpoint', 'export', 'project']);

/** A step on project files, as a comment: what comes before the last slash of its words goes. @param {string} line */
function shortFileStep(line) {
  const { body, why, has } = splitWhy(line);
  return body.replace(/^(\S+\s+(?:--as\s+)?["']?).*[/\\]/, '$1') + (has ? ` -- ${shortPaths(why)}` : '');
}

/** A question with its words taken out: as many choices and fields as it had, so its answer still replays. @param {string} line */
function askWithoutText(line) {
  const { choices, fields, at, variants } = JSON.parse(line.replace(/^\S+\s+/, ''));
  return `ask ${jsonWord({
    question: 'a question',
    ...(choices == null ? {} : { choices: (Array.isArray(choices) ? choices : [choices]).map((_, i) => `choice ${i + 1}`) }),
    ...(fields && typeof fields === 'object' ? { fields: Object.fromEntries(Object.keys(fields).map((_, i) => [`field ${i + 1}`, ''])) } : {}),
    ...(at == null ? {} : { at }),
    ...(variants == null ? {} : { variants }),
  })}`;
}

/** A comment for a step a replay leaves out, and the line that says it took no number where that would be in doubt (replayNumbers.js). @param {string} text @param {boolean} [took] */
export const withNone = (text, took) => (!took && needsSkipNone(text) ? `${text}\n${SKIP_NONE}` : text);

/** The rejection of an export or a skill that a replay does not hold. @param {string} line */
export const closedLine = (line) => `# ${line} (closes what a replay does not hold; not replayed)`;

/**
 * One entry of the session script as the committed copy writes it, or null when the copy leaves it out.
 * @param {ScriptEntry} entry
 * @returns {string | null}
 */
export function committedLine({ line, by, error, stopped, step, answered, ofFailed, took, closed }) {
  // The counters a failed act started from go with it: kept, they would be the next act's.
  if (ofFailed) return null;
  const note = /^#\s*/.exec(line)?.[0] ?? '';
  const cmd = line.slice(note.length).split(/\s/, 1)[0].toLowerCase();
  // Without the colon of the whole copy's "# failed (agent): edit …": replayScript runs what follows one, and a bare
  // command is another act (accept takes the newest proposal).
  if (error) return `# ${stopped ? 'not run' : 'failed'} (${by})${Object.hasOwn(COMMAND_SPECS, cmd) ? ` ${cmd}` : ''}`;
  if (note && cmd === 'request:') return null;
  if (cmd === 'ticket') return '# ticket (its text is not kept here)';
  if (note && (/^(ids|by|seq|skip)$/.test(cmd) || isHeldMark(line))) return line;
  // Only a comment's words are cut at any slash: an act's name may hold one (restore v1/final), and it replays.
  const named = NAMES_FILES.has(cmd);
  if (note) return named ? `# ${shortFileStep(line.slice(note.length))}` : shortPaths(line);
  if (step === 'file') return withNone(`# ${named ? shortFileStep(line) : shortWhy(line)} (a project file step, not replayed)`, took);
  if (closed) return closedLine(shortWhy(line));
  if (named) return shortPaths(line);
  if (cmd === 'ask') return askWithoutText(line);
  if (cmd === 'answer' && answered) {
    // The id only when the line had one: without, an answer is to the last question, whatever a replay numbers it.
    const id = /^\S+\s+(\$q\d+)(?=\s|$)/.exec(line)?.[1];
    return ['answer', ...(id ? [id] : []), answered.choice === null ? '-- in their own words' : answered.choice].join(' ');
  }
  return shortWhy(line);
}
