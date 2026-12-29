// The session's state: one plain object that the tools, the canvas side and the API read and
// write, and the find highlight kept by result-set handle. Split from session.js.

import { settingsOf } from '../core/model.js';
import { vocab } from '../vocab/index.js';
import { createWordQueue } from '../vocab/queue.js';
import { createResultSets } from './resultSets.js';
import { ensureGlyphIds } from '../core/ids.js';
import { skillsFor } from '../skills/index.js';

/** @import { Font, Glyph } from '../core/types.js' */
/** @import { UiManifest } from './screenView.js' */
/** @import { UndoStep } from './unseen.js' */
/** @import { CountedStep } from './turnSteps.js' */
/** @import { FieldChange } from '../core/projectFields.js' */
/** @import { CallerKind } from '../core/policy.js' */
/** @import { ScriptEntry } from './scriptCommitted.js' */
/** Something kept under a $ id until the person answers it: a proposal, an export, a ticket or a question. Its shape is its tool's. References are kept the same way, by their own ids. @typedef {any} Held */
/** An intermediate layer in the font's designspace, by its master. @typedef {{ id: string, name: string, master: string }} IntermediateRecord */
/** An undo step: what changed, which request it belongs to and the fields it wrote. @typedef {UndoStep & Pick<CountedStep, 'turn' | 'proposedIn' | 'acceptedBy'> & { fields?: FieldChange[] }} HistoryStep */
/** What a tool did, for the session's log. @typedef {{ tool: string, choice?: number | null, [key: string]: unknown }} LogEntry */
/**
 * The session's state. What each field is for stands beside it in createState.
 * @typedef {object} SessionState
 * @property {Font} font
 * @property {ReturnType<typeof import('../workers/pool.js').createWorkerPool> | null} pool
 * @property {string} glyph
 * @property {string} master
 * @property {string | null} viewNote
 * @property {Set<string>} selection
 * @property {boolean} showZones
 * @property {string[]} hidden
 * @property {{ compare: string | null, segments: boolean, landmarks: boolean } | null} inspect
 * @property {boolean} agentSelection
 * @property {{ get: (hash: string) => unknown } | null} images
 * @property {Map<string, Held>} references
 * @property {number} referencesRev
 * @property {number} referencesSavedRev
 * @property {ReturnType<typeof createResultSets>} sets
 * @property {Map<string, Held>} proposals
 * @property {Map<string, Record<string, number>>} keptNumbers
 * @property {Map<string, Held>} tickets
 * @property {Map<string, Held>} questions
 * @property {Map<string, Held>} exports
 * @property {number} historyEpoch
 * @property {HistoryStep[]} undoStack
 * @property {HistoryStep[]} redoStack
 * @property {LogEntry[]} log
 * @property {ScriptEntry[]} script
 * @property {number} turns
 * @property {number} marksFrom
 * @property {boolean} turnRunning
 * @property {number | null} actorTurn
 * @property {boolean} actorHold
 * @property {boolean} actorReplay
 * @property {{ turn: number, entry: HistoryStep }[]} turnUndid
 * @property {{ turn: number, entry: HistoryStep }[]} turnRedid
 * @property {{ turn: number, entry: HistoryStep, action: 'undo' | 'redo' }[]} turnMoved
 * @property {string | null} actor
 * @property {{ glyph: string, data: Glyph } | null} preview
 * @property {{ handle: string, glyphIds: string[], count: number } | null} lastFind
 * @property {string[]} recentFinds
 * @property {string[] | null} line
 * @property {string | null} lineText
 * @property {{ index: number, glyphId: string | null } | null} occurrence
 * @property {string} scene
 * @property {string | null} proofText
 * @property {Record<string, boolean>} proofFeatures
 * @property {{ ufo: string | null, path: string, definesCalt: boolean }[] | null} featureCode
 * @property {{ index: number, ids: (string | null)[] } | null} proofGap
 * @property {boolean} proofKerning
 * @property {{ sample: string, index: number | null, text: string } | null} proofOccurrence
 * @property {string | null} split
 * @property {string} focus
 * @property {{ manifest: UiManifest | null, pane: string | null, tab: string | null, tool: string | null }} ui
 * @property {boolean} selectionInChat
 * @property {boolean} allMasters
 * @property {ReturnType<typeof createWordQueue>} words
 * @property {ReturnType<typeof skillsFor>} skills
 * @property {{ path: string, text: string }[]} projectSkills
 * @property {boolean} [cutMode] the treatment editing mode of the canvas
 * @property {unknown} [cutPick] the cut picked in it
 * @property {string[] | null} highlight the last find's addresses, read from its result set; only null can be set, which clears it
 */

/**
 * What the tool families, the canvas side and the API share: the state, its helpers and the recorder. createSession in
 * session.js builds it. The tools and the API are there once the session is built, and stay loosely typed: each is made
 * from this object, so its own type cannot be read here.
 * @typedef {Omit<ReturnType<typeof import('./sessionView.js').viewHelpers>, 'selectionCounts' | 'selectionSummary' | 'dropStaleProofGap'> & ReturnType<typeof import('./screenView.js').screenHelpers> & ReturnType<typeof import('./changes.js').changeHelpers> & SessionParts} SessionShared
 */
/**
 * The parts of SessionShared that createSession makes itself.
 * @typedef {object} SessionParts
 * @property {SessionState} s
 * @property {<T extends { rev: number }>(run: () => Promise<T>, what: string) => Promise<T>} whileCurrent
 * @property {(why: string) => void} emit
 * @property {(before: Glyph | undefined, after: Glyph) => Glyph} finish
 * @property {(handle: string | null) => void} highlightSet
 * @property {(id: string) => string} masterName
 * @property {(selector: string, source: string) => ReturnType<typeof import('../select/selector.js').parseSelector>} parseQueued
 * @property {(ref?: string | string[], glyphName?: string, masterId?: string) => string[]} resolveIds
 * @property {<W extends { code?: string, message?: string }>(warnings: W[]) => W[]} summarizeWarnings
 * @property {ReturnType<typeof import('./script.js').scriptRecorder>} script
 * @property {() => CallerKind} callerNow
 * @property {() => { caller: CallerKind, turn: number | null, hold: boolean, replay: boolean }} whoNow
 * @property {(by: CallerKind, how?: { acceptedBy?: CallerKind | null, turn?: number | null }) => { by: CallerKind, acceptedBy?: CallerKind, turn?: number }} stepAuthor
 * @property {ReturnType<typeof import('./unseen.js').createUnseen>} unseen
 * @property {(opts: Parameters<typeof import('./session.js').createSession>[0]) => SessionShared['api']} scratch another session, to try something in
 * @property {import('./blendWay.js').BlendFrom | null} blendFrom
 * @property {(prefix: '$c' | '$p' | '$q') => string} nextId
 * @property {(prefix: '$c' | '$p' | '$q') => void} dropId
 * @property {() => void} resetIds
 * @property {Record<string, Function>} tools
 * @property {any} api
 * @property {(names: string | readonly string[]) => import('../core/registry.js').SurfaceRefusal | null} toolRefusal
 * @property {Record<string, string[]>} toolNeeds
 * @property {Function} [redrawOtherwise] set by systemTools.js, for an accept of a held redraw
 * @property {Function} [overlapOnPiece] set by referenceTools.js
 */

/**
 * A new session state for a font. Returns { s, highlightSet }: highlightSet(handle) shows a find's
 * result set as the canvas highlight.
 * @param {{ font: Font, pool?: SessionState['pool'], glyph?: string, master?: string, unknownWords?: Partial<SessionState['words']> | null, skills?: { path: string, text: string }[] }} opts unknownWords: a queue, or what the project's file of them held
 */
export function createState(opts) {
  const { font, pool = null, glyph, master, unknownWords = null, skills = [] } = opts;
  /** @type {Omit<SessionState, 'highlight'>} */
  const state = {
    font,
    pool,
    glyph: glyph ?? Object.keys(font.glyphs)[0],
    master: master ?? font.masters[0].id, // the layer in view: a master id, or 'm1~i1' for an intermediate layer of that master (#251)
    viewNote: null, // one status line when the view fell back from an intermediate layer the glyph in view has no drawing for
    selection: new Set(),
    showZones: false, // draw the master's overshoot zones on the canvas (the Zones pane's switch)
    hidden: [], // the view parts hidden on the canvas (VIEW_PARTS ids in src/core/scenes.js; scene show PART off)
    inspect: null, // the Masters scene's inspector (#65): { compare: master id | null, segments, landmarks }, or null when off
    agentSelection: false,
    images: null, // { get(hash) }: the images an addImage step may place (api.useImages)
    references: new Map(), // reference records by id (referenceTools.js specimen and label), saved as references/<id>.json
    referencesRev: 0, // bumped by each change to a record
    referencesSavedRev: 0, // the revision last written to references/ or read from it
    sets: /** @type {never} */ (null), // named result sets ($c1), held by glyph and master id; see resultSets.js
    proposals: new Map(),
    keptNumbers: new Map(), // the counters that the checkpoints made in this session hold, by glyph id and layer (seqFloor.js)
    tickets: new Map(), // $dN: tickets drafted for the person to review and file (see tools.ticket); kept across fonts
    questions: new Map(), // $qN: questions the agent asked the person, with choices (see tools.ask)
    exports: new Map(), // export proposals ($p ids too): files the person accepts; see src/store/files.js
    historyEpoch: 0, // Undo and redo commands that end a pending edit.
    undoStack: [],
    redoStack: [],
    log: [],
    script: [], // the session script: one CLI line per act, whoever made it, with the view lines before it (script.js)
    turns: 0, // how many requests the chat has sent in this session (docs/design/undo-authors.md)
    marksFrom: 0, // the newest typed request's number: the presence marks show what it and the card messages since changed (src/ui/presence.js)
    turnRunning: false, // true from the chat's beginTurn() to its endTurn(): the presence marks hold while the answer runs (src/ui/presence.js)
    actorTurn: null, // the number of the chat request the running call answers, or null for any other call
    actorHold: false, // true while a replayed act runs that was held for what its request had changed (cli.js, HELD_MARK)
    actorReplay: false, // true while a line of a saved script that is being replayed runs: its "# seq" line counts, and it has no floor without one (cli.js, seqFloor.js)
    turnUndid: [], // steps from before an answer that the agent undid in it: { turn, entry }
    turnRedid: [], // undone steps, not its own, that the agent redid in an answer: { turn, entry }
    turnMoved: [], // every undo and redo the answers made of a step not their own, in order, whoever moves it later: { turn, entry, action } (turnSteps.js)
    actor: null, // who is acting while a tool runs: 'agent' during a model call, else the person
    preview: null, // { glyph: name, data: glyph } while a drag is in progress
    lastFind: null, // { handle, glyphIds, count } of the last find, while its highlight shows
    recentFinds: [], // the last find lines run in the Find pane, newest first (replaced, never mutated); kept with the project (src/store/savedView.js)
    line: null, // glyph names in the edit view's text line; null means the glyph in view and its neighbours in font order
    lineText: null, // the text that spelled the line, when one did: its runs say where a space or a missing character breaks a pair
    occurrence: null, // { index, glyphId }: which entry of the glyphs in view is edited ("nonvon" has three n); null means the glyph's first
    scene: 'letter', // what the canvas shows: one of SCENES (src/core/scenes.js)
    proofText: null, // the Proof scene's text; null means a text made from the glyphs in view
    proofFeatures: { calt: true }, // features the Proof simulates (replaced, never mutated); off shows the text unshaped
    featureCode: null, // the project's features.fea as far as the editor needs it: a list of { ufo, path, definesCalt }, set when a project opens
    proofGap: null, // the gap picked in Proof, { index, ids }: an index into the proof text's runs and the pair's glyph ids (#72)
    proofKerning: true, // Proof draws with kerning; off is a view switch that leaves the data alone
    proofOccurrence: null, // the active occurrence of the sample showing in Proof, { sample, index, text } (#86)
    split: null, // the scene in the split half beside the canvas (proof, grid or table), or null with no split
    focus: 'main', // which half the scene buttons change: 'main' or 'split'
    // The screen around the canvas, as the page reports it (canvas.setUi): the UI manifest (src/ui/uiManifest.js),
    // the open left pane (null: closed), the right tab and the canvas tool. All null outside the page.
    ui: { manifest: null, pane: null, tab: null, tool: null },
    selectionInChat: true, // false after the person removes the selection chip from the composer, until the selection changes
    allMasters: settingsOf(font).font.moveInAllMasters, // opt-in mode: canvas gestures edit every master at once
    // Words the vocabulary did not know, with the request each came from. Kept in .stemma/vocab/unknown.json.
    words: unknownWords && typeof unknownWords.add === 'function' ? /** @type {SessionState['words']} */ (unknownWords) : createWordQueue(unknownWords, { vocab }),
    skills: /** @type {never} */ (null), // the built-in skills with the project's own (.stemma/skills/*.md) over them; set below
    projectSkills: [], // the project's skill files as read or last saved: [{ path, text }]
  };
  const s = /** @type {SessionState} */ (state);
  // Every glyph has a stable id from the start, so result sets and proposals can hold on to it across renames.
  ensureGlyphIds(s.font);
  s.sets = createResultSets(() => s.font);
  // The canvas highlight is the last find's set, printed from the font as it is now (so it follows a rename).
  /** @type {string | null} */
  let highlightHandle = null;
  Object.defineProperty(s, 'highlight', {
    enumerable: true,
    get: () => (highlightHandle ? s.sets.get(highlightHandle)?.ids ?? null : null),
    set: (v) => { if (v != null) throw new Error('highlight is set by find; assign null to clear it'); highlightHandle = null; },
  });
  const highlightSet = (/** @type {string | null} */ handle) => { highlightHandle = handle; };
  s.projectSkills = [...(skills ?? [])];
  s.skills = skillsFor({ project: s.projectSkills, words: s.words });
  return { s, highlightSet };
}
