// A long request goes in steps (docs/design/model-gateway.md, "A long request goes in steps"): the words the page
// puts in the conversation when an answer was cut off, and the summary a request goes on from in place of the history.
// Glyph names, labels and reasons can come from a font's files, so each is one line of bounded length, and every part
// the page writes starts with a tag, so none of it reads as the designer's words.

import { CHANGED_TAG, nameList, oneLine } from './unseen.js';

/** @import { Font } from '../core/types.js' */
/** @typedef {{ type: string, text?: string, content?: unknown, is_error?: boolean }} Block */
/** @typedef {{ role: string, content: string | readonly Block[] }} Message */

/**
 * The request a chat is working on, as it was sent. turn: its number, which its edits carry; context: the note of the
 * selection or thread sent with it; skill: the one it was begun with; cards: what cards answered since.
 * @typedef {{ request: string, context: string | null, skill: string | null, turn: number | null, cards: readonly string[] }} Job
 */

/** What the designer's press sends as the message. */
export const GO_ON = 'Continue';

const CUT_TAG = '[Stemma: the answer was too long]', SUMMARY_TAG = '[Stemma: summary]';
/** The most characters of the agent's last words, and of the designer's earlier messages and the cards' together. */
const LAST_CHARS = 2000, EARLIER_CHARS = 4000;
/** The most characters of one result the agent never read, and of all of them, and of the notes of changes by others. */
const RESULT_CHARS = 1500, RESULTS_CHARS = 8000, CHANGES_CHARS = 6000;
/** The newest edits and the open proposals a summary names, and how many glyph names it lists before LIST_CHARS does. */
const EDITS = 60, OPEN = 10, NAMES = 500;

/** @param {number} left the model calls left for the request */
export const cutNote = (left) => ({
  type: 'text',
  text: `${CUT_TAG} Your last answer reached the longest length an answer may have in the middle of a tool call, so nothing in it was run. Do less in each answer: split the work over several answers, with one short tool call in each. ${left === 1 ? '1 model call is' : `${left} model calls are`} left for this request; if that is not enough, do a part, then say what is left.`,
});

/** The newest of the messages that fit in most characters, in the order they were sent; the oldest of them may be cut at its start. @param {readonly string[]} list @param {number} most */
function newest(list, most) {
  /** @type {string[]} */
  const out = [];
  let left = most;
  for (let i = list.length - 1; i >= 0 && left > 0; i--) {
    const text = list[i];
    out.unshift(text.length > left ? `…${text.slice(1 - left)}` : text);
    left -= text.length;
  }
  return out;
}

/** The agent's last words in a history, from their end. @param {readonly Message[]} messages */
function lastWords(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const { role, content } = messages[i];
    if (role !== 'assistant') continue;
    const text = (typeof content === 'string' ? content : content.map((b) => (b.type === 'text' ? b.text : '')).join('\n')).trim();
    if (text) return newest([text], LAST_CHARS)[0];
  }
  return '';
}

/** @param {Message} m @returns {readonly Block[]} */
const blocksOf = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content);
/** @param {unknown} content */
const resultText = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => c?.text ?? '').join('\n') : '');

/**
 * What a stop at a limit left unread: the results of the last answer's calls. A history that ends in the page's own
 * closing note has them in the message before it.
 * @param {readonly Message[]} messages
 */
const unreadResults = (messages) => blocksOf(messages[messages.length - 2] ?? { role: 'user', content: [] }).filter((c) => c.type === 'tool_result')
  .map((c) => { const t = resultText(c.content); return `- ${c.is_error ? 'Failed: ' : ''}${t.length > RESULT_CHARS ? `${t.slice(0, RESULT_CHARS)}… (cut)` : t}`; });

/**
 * The summary, as text blocks in place of the history. The request is whole, in a block of its own, last but for the
 * line that says to go on.
 * @param {{ job: Job, stopped: boolean, said: readonly string[], messages: readonly Message[], font: Font, undoStack: readonly { label: string, turn?: number, proposedIn?: number }[], proposals: Iterable<{ id: string, why: string }> }} said: the designer's messages before the request; stopped: a limit stopped the request, so its last results went to no call
 */
export function summaryBlocks({ job, stopped, said, messages, font, undoStack, proposals }) {
  /** @type {string[]} */
  const drawn = [], empty = /** @type {string[]} */ ([]);
  for (const g of Object.values(font.glyphs)) {
    const has = Object.values(g.layers).some((l) => l.paths.length > 0 || (l.components?.length ?? 0) > 0);
    (has ? drawn : empty).push(oneLine(g.name));
  }
  const from = job.turn, edits = from == null ? [] : undoStack.filter((e) => (e.turn ?? e.proposedIn ?? 0) >= from);
  const shown = edits.slice(-EDITS), open = [...proposals];
  const facts = [
    `${SUMMARY_TAG} The conversation before this was put away to keep it short. This stands in its place. What you read then is gone, so read a glyph again before you change it.`,
    `- Glyphs with a drawing (${drawn.length}): ${nameList(drawn, NAMES) || 'none'}.`,
    `- Glyphs with no drawing (${empty.length}): ${nameList(empty, NAMES) || 'none'}.`,
    `- Edits made since the request began (${edits.length}${shown.length < edits.length ? `, the newest ${shown.length}` : ''}): ${shown.map((e) => oneLine(e.label)).join('; ') || 'none'}.`,
    ...(open.length ? [`- Proposals that wait for the designer, not to be made again (${open.length}): ${open.slice(0, OPEN).map((p) => `${p.id} ${oneLine(p.why)}`).join('; ')}.`] : []),
  ].join('\n');
  const block = (/** @type {string} */ text) => ({ type: 'text', text });
  const unread = stopped ? newest(unreadResults(messages), RESULTS_CHARS) : [];
  const changes = newest(messages.flatMap((m) => (m.role === 'user' ? blocksOf(m) : [])).flatMap((c) => (c.text?.startsWith(CHANGED_TAG) ? [c.text] : [])), CHANGES_CHARS);
  const last = lastWords(messages), earlier = newest(said, EARLIER_CHARS), cards = newest(job.cards, EARLIER_CHARS);
  return [
    block(facts),
    ...(last ? [block(`${SUMMARY_TAG} Your own last words, from their end:\n${last}`)] : []),
    ...(unread.length ? [block(`${SUMMARY_TAG} The results of your last calls, which you have not read:\n${unread.join('\n')}`)] : []),
    ...(changes.length ? [block(`${SUMMARY_TAG} What others changed since the conversation began, oldest first:\n${changes.join('\n')}`)] : []),
    ...(earlier.length ? [block(`${SUMMARY_TAG} The designer's messages before the request, oldest first:\n${earlier.map((t) => `- ${t}`).join('\n')}`)] : []),
    block(`${SUMMARY_TAG} The request you are working on, as the designer sent it, is the next block${job.context ? ', and the note that went with it comes after' : ''}.`),
    ...(job.request ? [block(job.request)] : []),
    ...(job.context ? [block(job.context)] : []),
    ...(cards.length ? [block(`${SUMMARY_TAG} What the designer answered on cards since:\n${cards.map((t) => `- ${t}`).join('\n')}`)] : []),
    block(`${SUMMARY_TAG} The designer now asks you to go on. Do what is left of the request, in small parts, one short tool call in each answer, and do not redo what is done.`),
  ];
}
