// Open edit and export proposals kept in the project's proposals/ folder: written by each save and rebuilt
// on open (an edit from its steps, on the font it was made on, an export by asking for it again), so a proposal survives a reload. Split from files.js, whose save and
// open hooks it extends.

import { asOpened, proposalRecord, proposalText, proposalPath, snapshotGlyph, sameHash, subLayerHashes } from './checkpoints.js';
import { checkProposedOn, fontProposedOn } from '../core/proposedOn.js';
import { localizeNested } from '../core/compose.js';
import { glyphNamed } from '../core/model.js';
import { restoreOverChanged } from '../core/intermediateList.js';
import { ulid, ulidRun } from '../core/ids.js';
import { sharedIdInProposal } from './masterIds.js';
import { FIELD_HASH, fieldHash } from '../core/projectFields.js';
import { CALLER_KINDS } from '../core/policy.js';
import { isRename, keepingLinks } from '../core/styleMap.js';

/** @import { Font } from '../core/types.js' */
/** @import { ProposedOn } from '../core/proposedOn.js' */

/** The callers a saved proposal reopens as: the doors, which propose only and may reject their own. */
const DOOR_CALLERS = CALLER_KINDS.filter((k) => k === 'mcp' || k === 'web');

/** What tells an item of a list from the others: its id, else its place. @param {unknown} v @param {number} i */
const keyOf = (v, i) => /** @type {{ id?: string, smartId?: string } | null} */ (v)?.id ?? /** @type {{ smartId?: string } | null} */ (v)?.smartId ?? i;

/** What was recorded, each number as it is now where the two are apart by no more than the digits a file drops. @param {unknown} was @param {unknown} now @returns {unknown} */
function inDigitsOf(was, now) {
  if (typeof was === 'number') return typeof now === 'number' && Math.abs(now - was) < 1e-6 ? now : was;
  if (was === null || typeof was !== 'object' || now === null || typeof now !== 'object') return was;
  if (Array.isArray(was)) {
    if (!Array.isArray(now)) return was;
    const there = new Map(now.map((v, i) => [keyOf(v, i), v]));
    return was.map((v, i) => inDigitsOf(v, there.get(keyOf(v, i))));
  }
  return Object.fromEntries(Object.entries(was).map(([k, v]) => [k, inDigitsOf(v, /** @type {Record<string, unknown>} */ (now)[k])]));
}

/**
 * The font a proposal was made on, its glyphs with the numbers that the font has now. The record holds every digit of them and a glyph's
 * file does not, so without this each number that lost some reads as a change of the designer's, and what the steps make of the one
 * glyph and of the other is not the same number.
 * @param {ProposedOn} on @param {Font} font @returns {ProposedOn}
 */
function inFontDigits(on, font) {
  const now = new Map(Object.values(font.glyphs).map((g) => [g.id, g]));
  return { ...on, glyphs: Object.fromEntries(Object.entries(on.glyphs).map(([id, g]) => [id, inDigitsOf(g, now.get(id))])) };
}

/** A ULID that is not of the last millisecond one can say, so there are later ones. */
const FILE_ID = /^(?!Z{10})[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * An id for a proposal's file that sorts after those of the others, since an open numbers the proposals in the order of their files (#1341).
 * One of the same millisecond, or of a clock set back, takes the millisecond after the last one's. Its random part is new,
 * so that it is not the name of a file that another process wrote or that this session could not open.
 * It passes over a name from elsewhere that is no ULID, or that is of the last millisecond a ULID can say.
 * @param {Iterable<string>} others @param {number} now
 */
function idAfter(others, now) {
  const last = [...others].filter((id) => FILE_ID.test(id)).sort().at(-1), id = ulid(now);
  if (!last || id > last) return id;
  const next = ulidRun(last.slice(0, 10) + 'Z'.repeat(16));
  next();
  return next().slice(0, 10) + id.slice(10);
}

/** An open edit or export proposal; a save gives it the name of its file. @typedef {{ id: string, kind?: string, format?: string, why?: string | null, caller?: string, options?: object, fileId: string, createdAt?: string }} OpenProposal */
/** The open proposals that a save keeps: not a skill proposal, nor a picture of the app, which is of this screen. @param {{ state: { proposals: Map<string, OpenProposal>, exports: Map<string, OpenProposal> } }} session */
export const proposalsToSave = (session) => [...session.state.proposals.values(), ...[...session.state.exports.values()].filter((p) => p.kind === 'export' && p.format !== 'image')];

/** The options an export request may carry (fileExport.js, exportFont); a saved record asks for these and nothing else. */
const EXPORT_OPTIONS = /** @type {const} */ (['only', 'masters', 'keepOverlaps', 'omitSkipped', 'autohint', 'woff2']);

/**
 * Register the save and open hooks that keep open proposals on disk, over the file service's session,
 * store, clock and hooks. exportFont is the file service's export (fileExport.js): a saved export
 * proposal is rebuilt by asking for the same export again. Returns { reopen }.
 * @param {{ session: any, store: any, now: () => number, hooks: any, exportFont: (req: any) => Promise<any> }} parts
 */
export function keepProposals({ session, store, now, hooks, exportFont }) {
  /** @type {Set<string>} */
  const knownProposalFiles = new Set(); // proposal files this session wrote or opened

  hooks.beforeSave.push(async (extra) => {
    /** @type {Set<string>} */
    const open = new Set();
    // In the order they were made, edits and exports together, which is the order of their numbers. Read again for each,
    // since one can be made or closed while the record of another is awaited.
    /** @type {Set<{ id: string, fileId: string }>} */
    const seen = new Set();
    const next = () => proposalsToSave(session)
      .filter((p) => !seen.has(p)).sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)))[0];
    for (let p = next(); p; p = next()) {
      seen.add(p);
      p.fileId ??= idAfter(open, now());
      p.createdAt ??= new Date(now()).toISOString().replace(/\.\d+Z$/, 'Z');
      open.add(p.fileId);
      // A held export (issue #365): the request and who asked, not the files. It is built when it is
      // accepted, from the font as it is then.
      extra.extraFiles[proposalPath(p.fileId)] = p.kind === 'export'
        ? JSON.stringify({ id: p.fileId, kind: 'export', why: p.why, created: p.createdAt, by: p.caller, format: p.format, options: p.options ?? {} }, null, 2) + '\n'
        : proposalText(await proposalRecord(session.font, p, { now: now() }));
    }
    // One closed since it was written goes with this save. Both callers, save (fileSave.js) and saveAs (fileOpen.js), take the font
    // after this, so an edit accepted meanwhile is in it.
    for (const p of seen) if (!session.state.proposals.has(p.id) && !session.state.exports.has(p.id)) { open.delete(p.fileId); delete extra.extraFiles[proposalPath(p.fileId)]; }
    // Only files of proposals this session closed are removed; one that failed to open stays on disk.
    for (const id of knownProposalFiles) if (!open.has(id)) extra.removeFiles.push(proposalPath(id));
    for (const id of open) knownProposalFiles.add(id);
  });

  /**
   * A door's proposal (an MCP client's or a web page's) is rebuilt as that caller's, so the client may
   * still reject its own after a restart. Every other one reopens as the person's, as before: an agent's
   * proposal reopened as the agent's would tell the chat when it is accepted and start a model turn in
   * a conversation that is gone.
   * @param {any} rec
   */
  const callerOf = (rec) => (DOOR_CALLERS.includes(rec.by) ? rec.by : 'person');

  /**
   * The id of a proposal file is its name: the id its record gives is not trusted, so a record with none,
   * or with one that names another path (../stemma), is still the file it was read from, and closes.
   * @param {string} path
   */
  const fileIdOf = (path) => path.replace(/^proposals\//, '').replace(/\.json$/, '');

  /** Ask for a saved export again, as its caller; the proposal is of the font as it is now. @param {any} rec @param {string} id the file's id */
  async function reopenExport(rec, id) {
    const options = Object.fromEntries(EXPORT_OPTIONS.filter((k) => rec.options?.[k] != null).map((k) => [k, rec.options[k]]));
    const r = await exportFont({ ...options, format: rec.format, propose: true, caller: callerOf(rec) });
    const p = session.state.exports.get(r.proposal);
    p.fileId = id; p.createdAt = rec.created;
    return { proposal: r.proposal, why: p.why, export: rec.format };
  }

  /**
   * Run a saved edit proposal's steps again, held, on the font it was made on (#975): an accept then finds what the designer
   * changed since, as in one session. A record an earlier Stemma saved does not hold that font, so its steps run on the font as it is.
   * @param {any} rec @param {string} id the file's id
   */
  async function reopenEdit(rec, id) {
    if (rec.on !== undefined) checkProposedOn(rec.on);
    const old = sharedIdInProposal(rec);
    if (old) throw new Error(`it names a master by the id ${old}, which every JavaScript object has, and that master has another id now. Make the change again`);
    const other = Array.isArray(rec.steps) && restoreOverChanged(session.font, rec.steps);
    if (other) throw Object.assign(new Error(`${other}, so it was closed. Restore the checkpoint again`), { closed: true });
    const font = rec.on && fontProposedOn(inFontDigits(rec.on, session.font), session.font, asOpened, rec.fields);
    // The glyph that was in view may be gone; its steps then name their own.
    const glyph = font && !glyphNamed(font, rec.defaultGlyph) ? Object.keys(font.glyphs)[0] : rec.defaultGlyph;
    // One saved before #1057 can have an address in a step, with the name its master had then.
    const asked = Array.isArray(rec.steps) ? rec.steps.map((/** @type {any} */ st) => (st?.args ? { ...st, args: localizeNested(st.args) } : st)) : rec.kind === 'redraw' ? [] : rec.steps;
    // One saved before names followed a rename says nothing of it, and leaves them (#1230).
    const leaves = Array.isArray(asked) && rec.links !== 'follow' && asked.some((st) => isRename(st) && st.args?.links === undefined), steps = leaves ? keepingLinks(asked) : asked;
    // One saved before a new layer was drawn as the font has it says nothing of that, and draws it as it did (#1218).
    const r = session.tools.edit(steps, { toolSteps: true, reopened: true, blend: rec.blend === 'font' ? 'font' : 'older', why: rec.why, propose: true, proposeReason: 'saved proposal', caller: callerOf(rec), master: rec.master, allMasters: rec.allMasters, glyph, ...(rec.kind === 'redraw' ? { redrawRecord: rec.redraw ?? null } : {}), ...(font ? { on: { font, viewDefault: rec.on.viewDefault } } : {}) });
    const p = session.state.proposals.get(r.proposal);
    p.record = rec;
    p.fileId = id; p.createdAt = rec.created;
    // Its undo step names who made it, whichever caller it reopens as (docs/design/undo-authors.md).
    p.author = CALLER_KINDS.includes(rec.by) ? rec.by : 'person';
    // The leaves as they were when it was proposed, not as the re-run read them: a field changed
    // since is then stale, and commit refuses it rather than overwrite the change (issue #60).
    if (!rec.on && rec.reads && rec.fieldHash === FIELD_HASH) p.reads = { ...p.reads, ...rec.reads };
    // One it did not show, and changes now, was changed since: what it sets it to is what it was (#1036). A record without its font cannot tell.
    const showed = new Set((rec.fields ?? []).map((/** @type {any} */ f) => f.key ?? f));
    if (rec.on) for (const key of session.ownValuesChanged(p, p.fields, (/** @type {string} */ k) => showed.has(k), p.styleResults)) p.reads[key] = fieldHash(p.fields.find((/** @type {any} */ f) => f.key === key).after);
    // A glyph that changed since the proposal was made: accept rebases it by stable id.
    const changedSince = [];
    for (const { name, glyphId } of rec.glyphs ?? []) {
      const g = glyphId && Object.values(session.font.glyphs).find((x) => x.id === glyphId);
      if (glyphId && !g) changedSince.push(name); // deleted
      if (!g || !rec.base?.[glyphId]) continue;
      const snap = await snapshotGlyph(session.font, g);
      if (Object.entries(rec.base[glyphId]).some(([m, h]) => snap[m] && !sameHash(snap[m], h))) { changedSince.push(name); continue; }
      // Its other layers are in the font it was made on, which one that an earlier Stemma saved does not hold.
      const was = font && Object.values(p.before).find((/** @type {any} */ b) => b?.id === glyphId);
      // As above, in the masters there were then and still are.
      const inBoth = (/** @type {string} */ m) => !!was.layers[m] && !!g.layers[m];
      if (was && was !== g && fieldHash(await subLayerHashes(was, inBoth)) !== fieldHash(await subLayerHashes(g, inBoth))) changedSince.push(name);
    }
    for (const f of session.staleReads(p)) changedSince.push(`(${f.key})`);
    const notes = [...(rec.on ? [] : ['what changed between the proposal and this open cannot be told, so look at it before you accept it']), ...(leaves ? ['other names made of the old one, such as those that link styles, keep it; propose the rename again to change them too'] : []), ...(p.blend === 'older' && p.blendMatters ? ['a layer it draws between masters is drawn as that Stemma blended it, which is not as the font has it there; propose it again to have it so'] : [])];
    return { proposal: r.proposal, why: rec.why, glyphs: r.glyphs, ...(changedSince.length ? { changedSince } : {}), ...(notes.length ? { note: `saved by an earlier Stemma: ${notes.join('; ')}` } : {}) };
  }

  /**
   * Rebuild saved proposals from their files, [path, text] pairs, in path order: the ones rebuilt, and a
   * problem for each that no longer applies. Open calls it with the files of proposals/; the Node host
   * calls it with the session's unsaved ones after it read a changed folder again (bin/host.mjs).
   * @param {Array<[string, string]>} entries
   */
  async function reopen(entries) {
    const proposals = [];
    /** @type {import('./openingReport.js').OpeningProblem[]} */
    const problems = [];
    for (const [path, text] of entries.filter(([p]) => p.endsWith('.json')).sort()) {
      let rec;
      try { rec = JSON.parse(text); } catch { problems.push({ file: path, problem: 'not valid JSON', fix: 'Fix or delete the file.', places: [{ kind: 'not-json', file: path, at: [] }] }); continue; }
      try {
        const id = fileIdOf(path);
        proposals.push(rec.kind === 'export' ? await reopenExport(rec, id) : await reopenEdit(rec, id));
        knownProposalFiles.add(id);
      } catch (err) {
        // A restore can be made again from its checkpoint, so the next save takes its file away.
        if (err.closed) knownProposalFiles.add(fileIdOf(path));
        problems.push({ file: path, problem: `the saved proposal "${rec?.why ?? path}" no longer applies: ${err.message}`, fix: err.closed ? 'Its file goes with the next save.' : 'It is left on disk; delete the file to drop it.', places: [{ kind: 'refused', file: path, at: [] }] });
      }
    }
    return { proposals, problems };
  }

  hooks.afterOpen.push(async (out, { projectId: id, closedProposals = [] }) => {
    knownProposalFiles.clear();
    if (!id || !store.readFiles) return;
    // A file of a proposal this session closed (the Node host read the folder again after a refused save):
    // not rebuilt, and known, so the next save removes it.
    const closed = new Set(closedProposals);
    for (const path of closed) knownProposalFiles.add(fileIdOf(path));
    const r = await reopen((await store.readFiles({ projectId: id, prefix: 'proposals/' })).filter(([p]) => !closed.has(p)));
    for (const p of r.problems) out.problems.push(p);
    if (r.proposals.length) out.proposals = r.proposals;
  });

  return { reopen };
}
