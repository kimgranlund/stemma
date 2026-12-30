// The $p numbers of a saved script in a replay (#1296; docs/design/foundation-gaps.md, "An export that waits keeps its
// number in a replay"). A step that is only a comment in the script can have taken a number live. A script says which
// ones a replay leaves out, and a replay stops at a line whose number, or whose proposal, is in doubt.
//
//   skipLine(1, 3)                             "# skip $p1 to $p3"
//   const numbers = replayNumbers({ given, goTo, waiting })
//   numbers.starts(3); numbers.comment(line, by); numbers.skip(line); numbers.before(line)   as runCommand reads each line

import { COMMAND_SPECS } from './commandSpecs.js';
import { commandParts, splitWhy } from './pipeline.js';
import { EXPORT_NAMES } from '../tools/modelTools.js';

/** The line that says which numbers steps outside a replay took. @param {number} from @param {number} to */
export const skipLine = (from, to) => `# skip $p${from} to $p${to}`;

/** The line after a comment that could have taken a number and took none. */
export const SKIP_NONE = '# skip none';

/** How a saved script ends the comment of a step on project files. */
const FILE_STEP = /^#\s*(.*) \(a project file step, not replayed\)$/;

/** Steps on project files that never take a number. */
const TAKES_NONE = new Set(['save', 'projects', 'storage', 'checkpoint', 'checkpoints', 'open', 'new', 'delete']);

/**
 * Whether a step on project files, as its comment has it, may have taken a number. The copy git keeps cuts words before a
 * slash, so what is not read for certain is in doubt. marked: a line before it names a caller whose exports wait.
 * @param {string} step @param {{ marked?: boolean }} [opts]
 */
function leavesDoubt(step, { marked = false } = {}) {
  const [cmd = '', next = ''] = step.trim().split(/\s+/);
  const name = cmd.toLowerCase();
  if (TAKES_NONE.has(name)) return false;
  if (name === 'writeskill') return !/^(draft|check)$/i.test(next) && !/"action"\s*:\s*"(draft|check)"/.test(step);
  if (name !== 'export' || marked || /(^|\s)--propose(?=\s|$)/.test(step)) return true;
  return !(next === '' || next.startsWith('--') || next === 'image' || EXPORT_NAMES.includes(next));
}

/** Whether a line is a pipeline with a stage after its edit, whose failure can leave the edit's number taken. @param {string} line */
function editThenMore(line) {
  const stages = commandParts(line, '|');
  const at = stages?.findIndex((x) => /** @type {Record<string, { effect?: string }>} */ (COMMAND_SPECS)[x.trim().split(/\s/, 1)[0].toLowerCase()]?.effect === 'edit') ?? -1;
  return !!stages && at >= 0 && at < stages.length - 1;
}

/** Whether the saved text of a step that took no number needs SKIP_NONE after it. @param {string} text */
export function needsSkipNone(text) {
  const step = FILE_STEP.exec(text)?.[1], failed = /^#\s*failed \([^)]*\):\s*(.*)$/.exec(text)?.[1];
  return step !== undefined ? leavesDoubt(step) : failed !== undefined && editThenMore(failed);
}

/** An accept, a commit or a reject with no number, and which of them it is. @param {string} line */
export const unnamed = (line) => /^(accept|commit|reject)(?=\s|$)(?!\s+["']?\$)/i.exec(line.trim())?.[1].toLowerCase() ?? null;

/**
 * What a replay knows of the numbers it gives.
 * @param {{ given: () => number, goTo: (n: number) => void, waiting: () => { edits: number, others: number } }} opts
 *   given: the last number given; goTo: the next one follows this; waiting: the open edits, and the open exports and skills
 */
export function replayNumbers({ given, goTo, waiting }) {
  /** The format the script's header names. */
  let format = 0;
  /** The last number the session had given when the script began. */
  let before = 0;
  /** The comments after which the next number is not certain, each with the number the replay would give there. @type {{ comment: string, next: number }[]} */
  let doubtful = [];
  /** The last comment that may stand for a proposal a replay does not hold, and whether it may be a restore. @type {{ comment: string, edit: boolean } | null} */
  let missing = null;
  /** The numbers skipped so far, which stand for nothing here. @type {[number, number][]} */
  let left = [];
  /** The line before this one failed live, so a replay stands before the numbers it took or after them. */
  let failed = false;
  return {
    /** A header was read. @param {number} n the format it names */
    starts(n) { format = n; before = given(); doubtful = []; missing = null; left = []; failed = false; },
    /** A failed act was run again. */
    failedAgain() { failed = true; },
    /** A comment was read. @param {string} line @param {string | null} by the caller a line before it names */
    comment(line, by) {
      const step = FILE_STEP.exec(line)?.[1];
      failed = /^#\s*failed \(/.test(line);
      if (step !== undefined) {
        const cmd = step.trim().split(/\s/, 1)[0].toLowerCase();
        // Until format 3 not every caller whose export waits was named.
        const marked = by === 'agent' || by === 'mcp' || by === 'web' || (format < 3 && cmd === 'export');
        if (!leavesDoubt(step, { marked })) return;
        doubtful.push({ comment: line, next: given() + 1 });
        missing = { comment: line, edit: !!missing?.edit || !(cmd === 'writeskill' || (cmd === 'export' && (marked || !leavesDoubt(step.replace(/(^|\s)--propose(?=\s|$)/g, ''))))) };
      } else if (failed && editThenMore(/:\s*(.*)$/.exec(line)?.[1] ?? '')) doubtful.push({ comment: line, next: given() + 1 });
    },
    /** A "# skip" line was read: false when it is none. @param {string} line */
    skip(line) {
      if (line === SKIP_NONE) { doubtful = []; failed = false; return true; }
      const m = /^#\s*skip \$p(\d+) to \$p(\d+)$/.exec(line);
      if (!m) return false;
      const from = Number(m[1]), to = Number(m[2]), at = given(), after = failed;
      failed = false;
      if (before > 0) throw new Error(`${line}: ${hadGiven(before)}`);
      if (to < from || (at !== from - 1 && !(after && at === to))) throw new Error(`${line}: the next number here is $p${at + 1}, so a line before this one gave other numbers than when the script was saved`);
      if (at === from - 1) left.push([from, to]);
      goTo(to);
      doubtful = [];
      return true;
    },
    /** An act is about to run: throws where its number, or the proposal it means, is in doubt. @param {string} line */
    before(line) {
      failed = false;
      const { body } = splitWhy(line), bare = unnamed(line), { edits, others } = waiting();
      const number = /\$p\d+\b/.exec(body)?.[0];
      if (number && /^(accept|commit|reject)\b/i.test(line.trim()) && left.some(([from, to]) => Number(number.slice(2)) >= from && Number(number.slice(2)) <= to)) {
        throw new Error(`${line}: ${number} is a number this script skips, so a replay holds no such proposal. Put a # before the line if it closed an export or a skill. If it accepted a restore, a replay stops there, since it cannot bring back what the restore did`);
      }
      if (number) {
        if (before > 0) throw new Error(`${number} may be another proposal here: ${hadGiven(before)}`);
        if (doubtful.length) {
          // One at a time: a proposal that stays open can lie between two of them, so only the first one's number is certain.
          const [{ comment, next }] = doubtful;
          throw new Error(`${number} may be another proposal here: the script does not say whether "${comment}" took a number. It did if it waited for an accept, was a restore that changed something, or was a pipeline that failed after its edit had run. Write "${skipLine(next, next)}" on the line after it if it took one, or "${SKIP_NONE}" if it did not${doubtful.length > 1 ? `. ${doubtful.length - 1} more ${doubtful.length > 2 ? 'comments are' : 'comment is'} in doubt before this line: replay again after each` : ''}`);
        }
      }
      if (bare === 'reject' && (missing || others || edits > 1)) throw new Error(`${line}: the script does not say which proposal this closed${missing ? `, and it may have been the one of "${missing.comment}"` : ''}. Give its number, as in reject $p1${missing ? `, or put a # before the line if it closed an export or a skill` : ''}`);
      if (bare && bare !== 'reject' && missing?.edit) throw new Error(`${line}: this may have accepted what "${missing.comment}" proposed. Give the number of the proposal it accepted. If that was a restore, a replay stops there, since it cannot bring back what the restore did`);
    },
  };
}

/** @param {number} n */
const hadGiven = (n) => `this session had given ${n === 1 ? '$p1' : `$p1 to $p${n}`} before the script began. Replay it in a session that has given none, on a project with no proposal open`;
