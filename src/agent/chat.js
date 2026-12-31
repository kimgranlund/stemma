// The chat agent's loop, in the page. The model call goes through the local
// gateway (gateway/gateway.mjs), which holds the API key and adds the model,
// the system prompt and the tool list; the page holds the conversation and runs
// every tool call in-process against the same session the canvas uses.
//
//   const chat = createChat({ session, onEvent });
//   await chat.send('add a point in the middle of the shoulder');
//
// Page events (onEvent): { type: 'step' | 'delta' | 'tool' | 'usage' | 'refusal' | 'complete' | 'error', ... }.
// An error carries a code: stopped (the person pressed Stop), limit, malformed, cut (two answers in a row ran into their longest length), stream (the gateway or
// the recording) or failed (anything else). On the public page it may also be size (the chat is full), quota (the calls of
// the day or the month are used) or a code of the Worker's (gateway/public/worker.mjs). The Problems tab records all but stopped, size and quota.
// complete has stopReason: max_tokens when the answer ran into its longest length, and more: true when there may be more to
// do (that, or the agent was told that few calls were left), so the page offers to go on.
// 'usage' comes once per model call: { model, stopReason, usage }.
// The history is append-only and changes only when a turn completes: a turn that
// fails, is refused or is stopped keeps nothing, so the next request is the last
// good history plus the new message. Append-only matters beyond the prompt cache:
// each thinking block is signed against everything before it, and the API refuses
// one whose history changed (src/agent/history.js). The two places the chat does
// change sent messages remove the thinking after the change on purpose: dropping
// old diff images at the start of a request (trimToolImages), and, if the API still
// refuses a block, stripping from that block and asking once more. Edits the tools already made stay in the
// font and in undo, labelled with their why. The one exception is a turn stopped by a
// limit (the calls, the chat's size, two cut answers in a row): it is kept, closed with a
// note naming the edits it made, because those edits are already in the font.
//
// A long request goes in steps (goOn.js). An answer cut off in a tool call is dropped and asked for again in
// smaller parts. send(GO_ON, { goOn: true }) goes on with the newest request from a summary in place of the history,
// which is replaced only when that turn is kept.
//
// Each tool call is also logged as its CLI line (chat.script()), so a chat
// transcript replays as a script through runCommand.
//
// A message may carry images (src/agent/images.js): each goes as an image block
// ahead of the text, and the script gets a comment line naming it by hash
// ("# image sha256:… attachments/….png 1200x800"), since an image changes no geometry.

import { companionTurn } from './companion.js';
import { registry } from '../kernel/index.js';
import { LOOKUP_SUMMARY } from '../tools/lookupSchema.js';
import { inputHoldsLookup } from './cli.js';
import { createModelTools } from '../tools/modelTools.js';
import { SSEParser, StreamError, Turn, echo } from './stream.js';
import { isCommand } from '../tools/commands.js';
import { ALWAYS_ALLOWED, skillText } from '../skills/skill.js';
import { IMAGE_LIMITS, countImages, imageChars, imageBlock, imageInfo, imageLabel, imageLine, trimToolImages, capToolImages, toolResultText } from './images.js';
import { boundBlock, stripThinkingFrom } from './history.js';
import { answerSteps } from './turnSteps.js';
import { NO_MEMORY, cutNote, remember, summaryBlocks } from './goOn.js';
import { NO_IMAGES, NO_PICTURE, TAKES_NO_PICTURES, TOO_LONG, isOver } from './publicChat.js';

/** What the history keeps for a model turn that ended with no content. */
export const EMPTY_TURN = '(Ended the turn without a reply.)';
/** Words of the count that ends an error message: the panel says neither again (src/agent/chatPanel.js). */
export const UNDOABLE = 'you can undo', WAITS = 'for your answer';

// maxRounds: model calls per request. warnRounds: how many calls before that limit the model is
// told how many it has left, so a long request ends with an answer instead of being cut off.
// maxCuts: how many answers in a row may be cut off in a tool call before the request stops.
const DEFAULT_LIMITS = { maxRounds: 20, warnRounds: 2, maxMessageChars: 20000, maxRepairs: 2, maxCuts: 1, maxRefusals: 3, imagesPerMessage: IMAGE_LIMITS.perMessage, imagesPerChat: IMAGE_LIMITS.perChat, imageCharsPerChat: IMAGE_LIMITS.perChatChars };

// The budget note rides on a tool-result message and stays in the history as sent: editing an
// earlier message would break the thinking blocks bound to it (prefix_mismatch_behavior: error).
// It says "for this request", so a later request doesn't read it as its own budget.
const BUDGET_TAG = '[Stemma budget]';
// How the view note (session.viewContext(), src/agent/screenView.js) starts, so the chat finds the newest one sent.
const VIEW_TAG = '[View when this message was sent]';
const budgetNote = (left) => ({
  type: 'text',
  text: left > 1
    ? `${BUDGET_TAG} ${left} model calls are left for this request. Finish now: make the last edit if one is needed, then report what changed and what is left, or ask.`
    : `${BUDGET_TAG} This is the last model call for this request. Answer now without tools: report what changed and what is left, or ask.`,
});

/** A short stable hash (FNV-1a), so the catalog block says which skill set it lists. */
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Read "/name rest" as a skill call. Returns { skill, rest } for a skill, null
 * for anything that does not start with a slash, and throws for a slash line
 * that names a command (the CLI's) or nothing at all.
 */
export function readSlash(text, skills) {
  const m = String(text).trim().match(/^\/([A-Za-z][\w-]*)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const name = m[1];
  if (isCommand(name)) throw new Error(`/${name} is a command; run it in the command line, not the chat.`);
  const skill = skills?.get(name);
  if (!skill) throw new Error(`/${name} is neither a command nor a skill. Skills: ${skills?.list().map((k) => k.name).join(', ') || 'none'}.`);
  return { skill, rest: (m[2] ?? '').trim() };
}

/** A tool's result with a line in place of each picture. @template T @param {T} content */
const withoutPictures = (content) => (Array.isArray(content) ? content.map((c) => (c?.type === 'image' ? { type: 'text', text: NO_PICTURE } : c)) : content);

/** Yield the data of each server-sent event in a fetch Response body. */
async function* readEvents(res) {
  const parser = new SSEParser();
  const decoder = new TextDecoder();
  const reader = res.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const ev of parser.feed(decoder.decode(value, { stream: true }))) yield ev.data;
  }
  for (const ev of parser.end()) yield ev.data;
}

/**
 * POST the conversation to the gateway and yield the upstream stream's events.
 * pick() gives the chat's { model, effort } for each call (the gateway checks both
 * against its allow-list); an undefined value leaves the gateway's default.
 * words(detail): the sentence for a refusal, from its body, where the page has its own.
 * @param {string} [url] @param {typeof fetch} [fetchImpl] @param {() => object} [pick] @param {(detail: import('./publicChat.js').Refusal | null) => string | undefined} [words]
 */
export function httpTransport(url = '/api/messages', fetchImpl = globalThis.fetch, pick = () => ({}), words) {
  /** @param {unknown[]} messages @param {{ signal?: AbortSignal }} [options] */
  return async function* transport(messages, { signal } = {}) {
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...pick(), messages }),
        signal,
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw new StreamError(words ? 'The chat could not be reached. Your message is kept. Check your connection, then try again.' : `The gateway is not reachable (${err?.message ?? err}). Start it with npm start.`);
    }
    if (!res.ok) {
      let msg = `The gateway answered ${res.status}.`, detail = null;
      try { detail = await res.json(); msg = words?.(detail) ?? detail.error ?? msg; } catch { /* keep the status line */ }
      throw new StreamError(msg, { status: res.status, detail });
    }
    yield* readEvents(res);
  };
}

/**
 * The gateway's replay mode, in the page: each model call gets the next
 * recorded upstream stream (urls, in order), whatever the conversation says.
 * Used by the static previews, which have no gateway and never a key. Like the
 * gateway, a call uses up its recording even if it fails or is stopped.
 */
export function replayTransport(urls, fetchImpl = globalThis.fetch) {
  let next = 0;
  /** @param {unknown[]} messages @param {{ signal?: AbortSignal }} [options] */
  const transport = async function* (messages, { signal } = {}) {
    if (next >= urls.length) throw new StreamError('The recording has no more turns. Reload the page to replay it again.', { status: 409 });
    const url = urls[next++];
    let res;
    try { res = await fetchImpl(url, { signal }); } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw new StreamError(`The recording ${url} could not be loaded (${err?.message ?? err}).`);
    }
    if (!res.ok) throw new StreamError(`The recording ${url} answered ${res.status}.`, { status: res.status });
    yield* readEvents(res);
  };
  Object.defineProperty(transport, 'turnsLeft', { get: () => urls.length - next });
  return transport;
}

/**
 * serverLimits(): what the public page's Worker takes, read before each call; null (the default) for the local gateway. With it no picture is sent.
 * @param {{ serverLimits?: () => import('./publicChat.js').PublicChat['limits'] | null, session?: any, transport?: (messages: unknown[], options?: { signal?: AbortSignal }) => AsyncIterable<any>, limits?: object, onEvent?: (event: any) => void, tools?: ReturnType<typeof createModelTools> }} [options]
 */
export function createChat({ session, transport = httpTransport(), limits = {}, onEvent = () => {}, tools = createModelTools(registry), serverLimits = () => null } = {}) {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const chat = {
    messages: [],
    transcript: [], // { tool, input, cli, isError }
    busy: false,
    /** @type {number | null} the newest request's number, which each of its tool calls carries */
    turn: null,
    kept: false, // the newest request is in messages
    controller: null,
    /** @type {import('./goOn.js').Job | null} the newest request the person typed that was kept, which Continue goes on with */
    job: null,
    /** @type {readonly string[]} what the person typed before it */
    said: [],
    /** @type {import('./goOn.js').Memory} */
    memory: NO_MEMORY,
    active: new Map(), // skills loaded in this request: name -> record. They limit the tools until the request ends.
  };

  function emit(ev) {
    try { onEvent(ev); } catch (err) { console.error(err); }
  }

  async function callModel(pending, recording) {
    const turn = new Turn();
    const thinking = new Map();
    /** The input of each command call as it arrives. @type {Map<number, any>} */
    const lines = new Map();
    for await (const ev of transport(pending, { signal: chat.controller.signal })) {
      // The request can repeat a private phrase. Protect it even if streaming
      // stops before the lookup is complete or the call is refused.
      if (ev.type === 'content_block_start' && ev.content_block?.name === 'lookupReference') recording.hasLookup = true;
      if (ev.type === 'content_block_start' && ev.content_block?.name === 'command') lines.set(ev.index, '');
      if (ev.type === 'content_block_delta' && lines.has(ev.index)) {
        lines.set(ev.index, lines.get(ev.index) + (ev.delta?.partial_json ?? ''));
        if (inputHoldsLookup(lines.get(ev.index))) recording.hasLookup = true;
      }
      turn.feed(ev);
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'fallback') {
        const fb = ev.content_block;
        emit({ type: 'step', label: `${fb.from?.model ?? 'The model'} declined; ${fb.to?.model ?? 'a fallback model'} continued` });
      } else if (ev.type === 'content_block_delta') {
        const d = ev.delta ?? {};
        if (d.type === 'text_delta' && d.text) emit({ type: 'delta', text: d.text });
        else if (d.type === 'thinking_delta' && d.thinking) thinking.set(ev.index, (thinking.get(ev.index) ?? '') + d.thinking);
      } else if (ev.type === 'content_block_stop' && thinking.get(ev.index)?.trim()) {
        // With thinking display "updates", these are the model's short progress notes.
        emit({ type: 'step', label: thinking.get(ev.index).trim() });
        thinking.delete(ev.index);
      }
    }
    if (turn.stopReason === null) throw new StreamError('The answer ended before it was complete.');
    // Every model call reports its own usage, so a turn's cost is the sum of its rounds, not the last one.
    emit({ type: 'usage', model: turn.message.model ?? null, stopReason: turn.stopReason, usage: numbers(turn.usage) });
    return turn;
  }

  function activate(skill) {
    chat.active.set(skill.name, skill);
    emit({ type: 'step', skill: skill.name, label: `Skill ${skill.name} (${skill.source}${skill.overrides ? `, overrides the ${skill.overrides} one` : ''})` });
  }

  /**
   * null if the call is allowed under the active skills, else why not. A guard
   * rail, not a boundary: skill, context and describe are always allowed, so
   * loading another skill widens the list. Undo and the propose rules are the
   * safety line, and they apply to every call either way.
   */
  function refusal(b) {
    if (!chat.active.size || ALWAYS_ALLOWED.includes(b.name)) return null;
    const list = [...chat.active.values()];
    const names = list.map((k) => k.name).join(' and ');
    // A line can hold any command, so command is refused whatever a skill lists.
    const allowed = [...new Set([...list.flatMap((k) => k.tools), ...ALWAYS_ALLOWED])].filter((n) => n !== 'command');
    if (b.name === 'command') return `command is not allowed while the skill ${names} is active. Allowed: ${allowed.join(', ')}. Finish with these tools, or tell the designer what else is needed; they can ask for it in their next message.`;
    if (!allowed.includes(b.name)) {
      return `${b.name} is not allowed while the skill ${names} is active. Allowed: ${allowed.join(', ')}. Finish with these tools, load another skill that lists ${b.name} (that widens the list), or tell the designer what else is needed; they can ask for it in their next message.`;
    }
    const editors = list.filter((k) => k.tools.includes('edit'));
    if (b.name === 'edit' && editors.every((k) => k.ops.length) && Array.isArray(b.input?.steps)) {
      // Compare current names: a skill may still list an op by its old name (retract for deleteHandles).
      const ops = new Set(editors.flatMap((k) => k.ops).map((op) => registry.canonical(op)));
      const bad = [...new Set(b.input.steps.map((st) => st?.op).filter((op) => !ops.has(registry.canonical(op))))];
      if (bad.length) return `edit: ${bad.join(', ')} is not allowed while the skill ${names} is active. edit may use only: ${[...ops].join(', ')}.`;
    }
    return null;
  }

  async function runTools(blocks, companion) {
    const readings = [];
    const results = [];
    for (const b of blocks) {
      const skill = companion.bind(chat.active.get('draw-companion'));
      const why = companion.refuse(skill, b) ?? refusal(b);
      // Even a direct edit request in this study opens a reviewable proposal.
      const proposal = skill && b.name === 'edit';
      const args = proposal ? { ...b.input, propose: true } : b.input;
      // A refused call has no CLI line: it changed nothing, and a replayed script must not run it.
      /** @type {{ isError: boolean, content: any, cli: string | null, refused?: boolean, surface?: boolean, stopped?: boolean }} */
      const r = why ? { isError: true, content: why, cli: null, refused: true } : await tools.dispatch(session, b.name, args, { turn: chat.turn });
      if (proposal && !r.isError) companion.proposed();
      // Keep the live model exchange intact. Omit lookup payloads from every recorded trace.
      // A lookup is refused in a line, and its words stay out of the traces there too.
      const lookup = b.name === 'lookupReference' || (b.name === 'command' && inputHoldsLookup(JSON.stringify(b.input ?? {})));
      if (skill && lookup && b.input?.action === 'interpret') readings.push(r);
      const input = lookup ? {} : args;
      chat.transcript.push({ tool: b.name, input, cli: r.stopped ? null : r.cli, isError: r.isError, ...(r.refused ? { refused: true } : {}) });
      emit({ type: 'tool', name: b.name, input, cli: r.cli, isError: r.isError, result: lookup && !r.isError ? LOOKUP_SUMMARY : toolResultText(r.content), ...(r.refused ? { refused: true } : {}) });
      if (b.name === 'skill' && b.input?.name && !r.isError) activate(session.skills.get(b.input.name));
      // stopped: the edit met a change the agent had not been told of; its next try applies, so it counts as neither too.
      // surface: the surface lacks what the tool needs (src/surfaces/); counted neither as malformed nor as a skill refusal.
      results.push({ type: 'tool_result', tool_use_id: b.id, content: serverLimits() ? withoutPictures(r.content) : r.content, ...(r.isError ? { is_error: true } : {}), ...(r.refused ? { refused: true } : {}), ...(r.surface ? { surface: true } : {}), ...(r.stopped ? { stopped: true } : {}) });
    }
    companion.read(readings);
    return results;
  }

  /** The text blocks that open a request: the skill catalog when this conversation has not seen the current one. */
  function catalogBlocks(/** @type {readonly import('./goOn.js').Message[]} */ before) {
    const set = session.skills;
    if (!set?.list().length) return [];
    const { text } = set.catalog();
    if (!text) return [];
    const tag = `<skills set="${hash(set.signature)}">`;
    // Compare with the newest catalog sent, not any: a set that changes and changes back
    // (a skill created, then deleted) must be listed again, as the newest block is out of date.
    let last = null;
    for (const m of before) {
      if (m.role !== 'user' || !Array.isArray(m.content)) continue;
      for (const c of m.content) if (c.type === 'text' && c.text?.startsWith('<skills set="')) last = c.text;
    }
    const listed = last?.startsWith(tag) ? [] : [{ type: 'text', text: text.replace('<skills>', tag) }];
    return listed.length && serverLimits() ? [{ type: 'text', text: TAKES_NO_PICTURES }, ...listed] : listed;
  }

  /**
   * The view note for a request, or nothing when the newest one in the conversation says the same:
   * the view holds until a newer note, so an unchanged view costs no tokens (docs/design/agent-tool-api.md).
   * @param {string | null} note
   */
  function viewBlocks(note, /** @type {readonly import('./goOn.js').Message[]} */ before) {
    if (typeof note !== 'string' || !note.trim()) return [];
    let last = null;
    for (const m of before) {
      if (m.role !== 'user' || !Array.isArray(m.content)) continue;
      for (const c of m.content) if (c.type === 'text' && c.text?.startsWith(VIEW_TAG)) last = c.text;
    }
    return last === note ? [] : [{ type: 'text', text: note }];
  }

  /** The changes the agent has not been told about, as a block for the next message, or nothing. */
  function changeBlocks() {
    const note = session.unseen?.tell();
    return note ? [{ type: 'text', text: note }] : [];
  }

  /** null if these images may go with the next message, else why not. */
  function imageProblem(images) {
    if (!images.length) return null;
    if (serverLimits()) return NO_IMAGES;
    if (images.length > lim.imagesPerMessage) return `A message can carry ${lim.imagesPerMessage} images; this one has ${images.length}.`;
    const sent = countImages(chat.messages);
    if (sent + images.length > lim.imagesPerChat) {
      return `This chat already holds ${sent} image${sent === 1 ? '' : 's'}, and a chat holds ${lim.imagesPerChat}: the whole chat is sent on every call. Start a new chat to send more.`;
    }
    const chars = imageChars(chat.messages) + images.reduce((n, a) => n + Math.ceil(a.bytes.length / 3) * 4, 0);
    if (chars > lim.imageCharsPerChat) {
      return `These images would bring the chat's images to ${(chars / 1048576).toFixed(1)} MB, over the ${(lim.imageCharsPerChat / 1048576).toFixed(0)} MB a chat can send on every call. Start a new chat, or send smaller images.`;
    }
    return null;
  }

  /**
   * One user turn: call the model, run its tools, repeat until it answers.
   * context: a note sent just ahead of the request in the same user message, such as the canvas
   * selection when the message was sent (session.selectionContext()). It stays in the history.
   * images: attachments from src/agent/images.js (makeAttachment, prepareImage), sent ahead of the text.
   * view: the screen when the message was sent (session.viewContext().note); sent only when it changed.
   * @param {string} text
   * fromCard: a card's message (an answered question, a decision on a proposal), not one the person typed.
   * goOn: the person pressed Continue: the request before goes on from a summary, or from the history where that holds pictures.
   * @param {{ context?: string | null, view?: string | null, fromCard?: boolean, goOn?: boolean, images?: ReadonlyArray<import('./images.js').Attachment> }} [opts]
   */
  async function send(text, { context = null, view = null, images = [], fromCard = false, goOn = false } = {}) {
    if (!chat.busy) chat.kept = false; // before the checks: a message refused here is not kept either
    if (typeof text !== 'string') throw new Error('The message must be text.');
    if (!text.trim() && !images.length) throw new Error('The message is empty.');
    const imgWhy = imageProblem(images);
    if (imgWhy) throw new Error(imgWhy);
    // "/ink-traps on the n": the skill's text goes with the request, and the skill is active from the start.
    const going = goOn ? chat.job : null, folded = going && !countImages(chat.messages) ? going : null;
    const again = folded?.skill ? session.skills?.get(folded.skill) : null;
    const slash = again ? { skill: again, rest: text } : readSlash(text, session.skills);
    const request = slash ? slash.rest : text;
    if (request.length > lim.maxMessageChars) throw new Error(`The message is ${request.length} characters; the limit is ${lim.maxMessageChars}.`);
    if (chat.busy) throw new Error('The agent is still answering. Wait for it, or stop it.');
    chat.busy = true;
    chat.controller = new AbortController();
    chat.active.clear();
    // Words the vocabulary doesn't know are queued with the request they came from (the designer's words, not the skill's).
    session.words?.note(request || null);
    // In the script too, so a replay queues the same words (runCommand reads "# request:" lines);
    // written at the end, and only around a turn that left lines in the script.
    const requestAt = session.scriptLength?.() ?? 0;
    const recording = { hasLookup: false };
    const companion = companionTurn(session, images.length > 0);
    /** @type {any[]} */
    const blocks = catalogBlocks(folded ? [] : chat.messages);
    if (slash) {
      blocks.push({ type: 'text', text: skillText(slash.skill) });
      chat.transcript.push({ tool: 'skill', input: { name: slash.skill.name }, cli: `skill ${slash.skill.name}`, isError: false });
      session.recordLine?.(`skill ${slash.skill.name}`, { by: 'person' });
      activate(slash.skill);
    }
    // Images go ahead of the words that talk about them, as the API's vision guide advises.
    // Their script lines join the transcript only if the turn is kept, ahead of its tool calls.
    const imageAt = chat.transcript.length;
    const imageLines = images.map((img) => ({ tool: 'image', input: imageInfo(img), cli: imageLine(img), isError: false }));
    const scriptAt = session.scriptLength?.() ?? 0;
    const keepImages = () => { if (imageLines.length) { chat.transcript.splice(imageAt, 0, ...imageLines); imageLines.forEach((l, k) => session.noteLine?.(l.cli, scriptAt + k)); } };
    // Each is followed by its name, so a step can place it to trace over (addImage).
    for (const img of images) blocks.push(imageBlock(img), { type: 'text', text: imageLabel(img) });
    if (folded) blocks.push(...summaryBlocks({ job: folded, memory: chat.memory, said: chat.said, font: session.font, undoStack: session.state?.undoStack ?? [], proposals: session.state?.proposals?.values() ?? [] }));
    blocks.push(...viewBlocks(view, folded ? [] : chat.messages));
    // What others changed since the agent was last told, ahead of the words that may be about it.
    session.unseen?.begin();
    blocks.push(...changeBlocks());
    if (typeof context === 'string' && context.trim()) blocks.push({ type: 'text', text: context });
    if (request) blocks.push({ type: 'text', text: request });
    else if (slash) blocks.push({ type: 'text', text: `Use the ${slash.skill.name} skill on what is in view.` });
    // A plain request with no blocks stays a string, as before skills.
    const content = blocks.length === 1 && !slash && !images.length ? request : blocks;
    // Old diff images go only here, between requests, so no tool call is waiting on its thinking.
    chat.messages = trimToolImages(chat.messages);
    let pending = [...(folded ? [] : chat.messages), { role: 'user', content }];
    let kept = false; // the chat keeps this answer, so what it told the agent stays told
    let warned = false, cuts = 0;
    let rounds = 0, repairs = 0, refusals = 0, surfaceRounds = 0, rebound = false;
    const stepsAt = session.state?.undoStack; // an open gives the session a new list (loadFont)
    let turnNo = chat.turn = null; // not the last answer's, should the start fail
    /** The chat keeps this request: its messages, and what Continue goes on with. @param {import('./goOn.js').Message[]} messages @param {boolean} stopped */
    const keep = (messages, stopped) => {
      chat.memory = remember(chat.memory, messages.slice(folded ? 0 : chat.messages.length, stopped ? -1 : undefined), stopped);
      chat.messages = messages;
      kept = chat.kept = true;
      if (!going) {
        if (fromCard && chat.job) chat.job = { ...chat.job, cards: [...chat.job.cards, request] };
        else {
          if (chat.job?.request) chat.said = [...chat.said, chat.job.request];
          chat.job = { request, context, skill: slash?.skill.name ?? null, turn: turnNo, cards: [] };
        }
      }
      keepImages();
    };
    /** The labels of the edits this request made that are in the font now. @returns {string[]} */
    const made = () => (turnNo == null ? [] : answerSteps(session.state ?? {}, turnNo).own).map((e) => e.label);
    /**
     * What a person reads when the request ends early: its edits in the font, with those the person accepted from its
     * proposals meanwhile, the edits it undid or redid, and its proposals that wait. Another font opened meanwhile has none
     * of the edits made before it, so that is said first.
     */
    const remains = () => {
      const steps = turnNo == null ? null : answerSteps(session.state ?? {}, turnNo);
      const n = steps ? steps.own.length + steps.accepted.length : 0, moved = (/** @type {number} */ k, /** @type {string} */ how) => (k ? [`${k === 1 ? '1 edit was' : `${k} edits were`} ${how}.`] : []);
      const wait = turnNo == null ? 0 : [...session.state?.proposals?.values() ?? []].filter((p) => p.proposedIn === turnNo).length;
      return [...(session.state?.undoStack === stepsAt ? [] : ['A font was opened meanwhile.']), ...(n ? [`${n === 1 ? '1 edit is' : `${n} edits are`} in the font, and ${UNDOABLE} ${n === 1 ? 'it' : 'them'}.`] : []),
        ...moved(steps?.undid.length ?? 0, 'undone'), ...moved(steps?.redid.length ?? 0, 'redone'),
        ...(wait ? [`${wait === 1 ? '1 proposal waits' : `${wait} proposals wait`} ${WAITS}.`] : [])].join(' ');
    };
    const madeWords = () => remains() || (going ? 'The agent made no more edits.' : 'The agent made no edits.');
    /** After an end the chat does not keep: a press leaves the stopped request as it was, so Continue still goes on with it. @param {string} next what to do with a request of one's own */
    const notKept = (next) => (going ? 'The request it went on with is kept; Continue tries again.' : next);
    try {
      if (folded) emit({ type: 'step', label: 'Going on from a summary of this chat' });
      turnNo = chat.turn = session.beginTurn?.({ fromCard }) ?? null; // inside the try: a listener that throws must not leave the chat busy
      for (;;) {
        // Both stops keep the turn, closed with a note, as the edits already made stay in the font
        // and in undo: the next request then knows what happened. why is the note's, for the model, with every
        // edit by name; says and next are the person's: what went wrong, and what to do.
        const stopWith = (/** @type {string} */ why, /** @type {string} */ says, next = 'Continue goes on from here.', code = 'limit') => {
          const labels = made();
          const done = labels.length ? `${labels.length} edit${labels.length === 1 ? '' : 's'} applied and kept in undo: ${labels.join('; ')}.` : 'No edits were applied.';
          keep([...pending, { role: 'assistant', content: [{ type: 'text', text: `(${why} ${done})` }] }], true);
          emit({ type: 'error', code, message: `${says} ${madeWords()} ${next}` });
          return false;
        };
        if (rounds >= lim.maxRounds) return stopWith(`Stopped after ${lim.maxRounds} model calls without a final answer.`, `Stopped after ${lim.maxRounds} steps, the most for one message.`);
        if (refusals > lim.maxRefusals) {
          return stopWith(`Stopped: the model asked ${refusals} times in a row for tools the skill ${[...chat.active.keys()].join(' and ')} does not allow.`,
            `Stopped: the agent kept asking for something the skill ${[...chat.active.keys()].join(' and ')} does not allow.`,
            'Ask for it in a new message, without the skill.');
        }
        if (surfaceRounds > lim.maxRefusals) {
          return stopWith(`Stopped: the model asked ${surfaceRounds} times in a row for tools this surface cannot run (describe("surface") says what it has).`,
            'Stopped: the agent kept asking for something that cannot be done here.', 'Ask for it in another way.');
        }
        if (repairs > lim.maxRepairs) {
          emit({ type: 'error', code: 'malformed', message: `Stopped: the agent's commands could not be run, ${repairs} times in a row. ${madeWords()} ${notKept('The chat does not keep this request; send it again, or ask for a smaller step.')}` });
          return false;
        }
        const limits = serverLimits();
        if (limits && isOver(pending, limits)) {
          if (rounds) return stopWith('Stopped: this chat has grown too long to go on.', 'Stopped: this chat is full.', 'Continue goes on from a summary of it.', 'size');
          emit({ type: 'error', code: 'size', message: TOO_LONG });
          return false;
        }
        rounds++;
        let turn;
        try { turn = await callModel(pending, recording); } catch (err) {
          const at = rebound || chat.controller?.signal.aborted ? null : boundBlock(err);
          if (!at) throw err;
          // The API refused a thinking block because the history before it changed. Drop it and
          // every thinking block after it, keep that as the history, and ask once more.
          const stripped = stripThinkingFrom(pending, at.index, at.block);
          if (stripped === pending) throw err;
          rebound = true;
          rounds--;
          pending = stripped;
          // A summary has no reasoning, so the history it stands in for stays as it is until the turn is kept.
          if (!folded) chat.messages = pending.slice(0, chat.messages.length);
          emit({ type: 'step', status: 'failed', label: 'The API refused earlier reasoning because the history before it changed; dropped that reasoning and asked again' });
          continue;
        }
        // A turn can end with no blocks at all (after ask, whose result says to end the turn), and the
        // API refuses an assistant message with empty content on the next request: keep a short note instead.
        const said = echo(turn.content());
        const content = said.length ? said : [{ type: 'text', text: EMPTY_TURN }];
        const calls = content.filter((b) => b.type === 'tool_use');

        // Check stop reasons before running any tool: a refusal or a cut-off can
        // leave a tool_use block with partial input.
        if (turn.stopReason === 'refusal') {
          emit({ type: 'refusal', category: turn.stopDetails?.category ?? null, message: `The model declined this request. ${madeWords()} ${notKept('The chat does not keep this request; put it another way to try again.')}` });
          return false;
        }
        if (turn.stopReason === 'max_tokens' && calls.length) {
          cuts++;
          if (lim.maxRounds - rounds <= lim.warnRounds) warned = true;
          if (cuts > lim.maxCuts) return stopWith('Stopped: the answer was cut off in the middle of a tool call twice in a row.', 'Stopped: the answer was too long to finish, twice in a row.', undefined, 'cut');
          emit({ type: 'step', status: 'failed', label: 'The answer was too long to finish; asking for smaller steps' });
          // The answer and its reasoning are dropped, so nothing after the last user message is bound to it.
          const last = pending[pending.length - 1], had = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content;
          pending = [...pending.slice(0, -1), { ...last, content: [...had, cutNote(lim.maxRounds - rounds)] }];
          continue;
        }
        cuts = 0;
        if (turn.stopReason === 'pause_turn') {
          pending = [...pending, { role: 'assistant', content }];
          continue;
        }
        if (calls.length) {
          const bad = new Set(turn.malformed());
          if (calls.some((b) => bad.has(b))) {
            // Input that is not JSON can't be stated in the history: drop this round and ask again.
            repairs++;
            emit({ type: 'step', status: 'failed', label: 'Malformed tool call; asking again' });
            continue;
          }
          const results = await runTools(calls, companion);
          // Skill refusals are counted apart from malformed calls, with their own limit and message.
          // A surface refusal is the surface's, not the skill's: it leaves the skill count where it was
          // and has its own, so a model that keeps asking for what the surface lacks is stopped too.
          const real = results.filter((r) => !r.refused && !r.surface && !r.stopped);
          const skillRefused = results.some((r) => r.refused);
          refusals = real.length ? 0 : skillRefused ? refusals + 1 : refusals;
          surfaceRounds = real.length || skillRefused || results.some((r) => r.stopped) ? 0 : surfaceRounds + 1;
          repairs = real.length && real.every((r) => r.is_error) ? repairs + 1 : (real.length ? 0 : repairs);
          const sent = capToolImages(results.map(({ refused, surface, stopped, ...r }) => r), pending);
          const left = lim.maxRounds - rounds;
          // After the results: every call of this answer ran before the agent reads any of them.
          const userContent = [...sent, ...changeBlocks(), ...(left > 0 && left <= lim.warnRounds ? [budgetNote(left)] : [])];
          if (left <= lim.warnRounds) warned = true;
          pending = [...pending, { role: 'assistant', content }, { role: 'user', content: userContent }];
          continue;
        }
        pending = [...pending, { role: 'assistant', content }];
        keep(pending, false);
        emit({ type: 'complete', stopReason: turn.stopReason, ...(warned || turn.stopReason === 'max_tokens' ? { more: true } : {}), model: turn.message.model ?? null, usage: numbers(turn.usage) });
        return true;
      }
    } catch (err) {
      if (err?.name === 'AbortError') emit({ type: 'error', code: 'stopped', message: `Stopped. ${madeWords()} ${notKept('The chat does not keep this request.')}` });
      else emit({ type: 'error', code: err instanceof StreamError ? (err.detail?.code === 'limit' ? 'quota' : err.detail?.code ?? 'stream') : 'failed', message: [String(err?.message ?? err).replace(/[^.!?…]$/, '$&.'), remains()].filter(Boolean).join(' '), stack: err?.stack });
      return false;
    } finally {
      session.unseen?.end(kept);
      session.words?.note(null);
      if (!recording.hasLookup && request && (session.scriptLength?.() ?? 0) > requestAt) {
        session.noteLine?.(`# request: ${request.replace(/\s+/g, ' ').trim()}`, requestAt);
        session.noteLine?.('# end of request');
      }
      chat.active.clear();
      chat.busy = false;
      chat.controller = null;
      session.endTurn?.(); // last: it emits, and a listener that throws must not leave the chat busy
    }
  }

  return {
    send,
    stop() { chat.controller?.abort(); },
    reset() { if (!chat.busy) { chat.messages = []; chat.job = null; chat.said = []; chat.memory = NO_MEMORY; chat.transcript = []; session.unseen?.reset(); } },
    get messages() { return chat.messages; },
    get transcript() { return chat.transcript; },
    get busy() { return chat.busy; },
    /** The number of the newest request, which the undo steps its calls landed carry, or null before the first. */
    get turn() { return chat.turn; },
    /** Whether the chat kept the newest request. One stopped at a limit is kept, though send answers false. */
    get kept() { return chat.kept; },
    /** Names of the skills active in the request being answered. */
    get activeSkills() { return [...chat.active.keys()]; },
    /** The session script (every caller's acts as CLI lines, src/agent/script.js); the chat's own tool calls when the session keeps none. */
    script() { return session.scriptText ? session.scriptText() : chat.transcript.filter((t) => t.cli).map((t) => t.cli).join('\n'); },
  };
}

function numbers(usage) {
  return Object.fromEntries(Object.entries(usage ?? {}).filter(([, v]) => typeof v === 'number'));
}
