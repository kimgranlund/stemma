// triage: what opening the font found, in this open and in the records that saves left in originals/, each place with how
// it is now, and for one place the step that mends it (docs/design/triage.md). It reads, and changes nothing.
//
// Exports: triageTools.

import { basename } from '../formats/filePaths.js';
import { problemIds, shownProblemIds, findProblemIds } from '../core/problemIds.js';
import { ORIGINALS, RECORD, emptiedIds, isRecord, keptPath, parsed } from './originals.js';
import { readGlif } from './glif.js';
import { stateOfPlace, asNamedNow, layerInFont, layerOfRecord, placeWords, valueKey, readAs, valuesElsewhere, repairOf } from './triagePlaces.js';

/** @import { Font, Glyph, Layer } from '../core/types.js' */
/** @typedef {import('./openingReport.js').OpeningProblem} OpeningProblem */
/** @typedef {import('./openingReport.js').ReadPlace} ReadPlace */
/** @typedef {import('./triagePlaces.js').AsRead} AsRead */
/** @typedef {import('./triagePlaces.js').Found} Found */
/** What an open found, as the save state holds it: font: as it was read; saved: whether a save has landed since. @typedef {{ problems: OpeningProblem[], font: Font | null, saved: boolean }} Opened */
/** @typedef {{ id: string, places: ReadPlace[], files: { file: string, sha256: string, kept: boolean }[], settled: { id: string, t: string, settled: boolean }[], morePlaces?: number }} OriginalsRecord */
/** 'kept': nothing in Stemma mends it. @typedef {import('./triagePlaces.js').PlaceState | 'kept' | 'settled'} State */
/** One place to list. original: its file as it was, in the project's folder. @typedef {{ id: string, place: ReadPlace, here: boolean, record?: OriginalsRecord, original?: string }} Entry */
/** place: the entry's, by the names the font has now. @typedef {{ state: State, place: ReadPlace, glyph?: Glyph, found: Found }} Judged */

/** How many places a list shows. */
const SHOWN = 20;
/** The states in the order they are listed: what needs somebody first. @type {State[]} */
const ORDER = ['open', 'not known', 'kept', 'mended', 'settled'];
/** The kinds with a value, or a file, that can be put back. */
const MENDABLE = ['unread', 'missing'];
const NOT_KNOWN = 'Not known: the drawing it is on was changed since, or nothing is left to compare it with. It may be mended, or be another point now, so there is no step for it.';

/** Whether a record has the shape that the list reads: more than a save asks of it. @param {unknown} r @returns {r is OriginalsRecord} */
function isWhole(r) {
  if (!isRecord(r)) return false;
  const { files, places } = /** @type {{ files?: unknown, places: ReadPlace[] }} */ (r);
  return Array.isArray(files) && files.every((f) => typeof f?.file === 'string' && typeof f.sha256 === 'string')
    && places.every((p) => p.at.every((x) => typeof x === 'string') && [p.glyph, p.master, p.layer, p.point, p.anchor, p.component].every((x) => x === undefined || typeof x === 'string'));
}

/**
 * The records of a project, the newest first. unread: how many could not be read.
 * @param {[string, string][]} files the .json files of originals/ @returns {{ records: OriginalsRecord[], unread: number }}
 */
function recordsIn(files) {
  const emptied = new Set(emptiedIds(files.find(([p]) => basename(p) === 'emptied.json')?.[1] ?? null)?.ids);
  const read = files.filter(([p]) => RECORD.test(p) && !emptied.has(basename(p).slice(0, -'.json'.length))).sort(([a], [b]) => (a < b ? 1 : -1)).map(([, text]) => parsed(text));
  const records = read.filter(isWhole);
  return { records, unread: read.length - records.length };
}

/** The path of the original of a record's file, when the save kept one. @param {OriginalsRecord} record @param {string} file */
function originalOf(record, file) {
  const kept = record.files.find((f) => f.file === file && f.kept);
  return kept && keptPath(kept.sha256, file);
}

/**
 * One name for the same place in two lists, whose ids differ when the glyph's file has another name now or the text is another.
 * null where only the id can tell: a smart layer's folder can be another layer's by now.
 * @param {ReadPlace} place
 */
function spotOf({ kind, file, at, glyph, master }) {
  if (/\/glyphs\.com\.stemma\.smart\./.test(file)) return null;
  return JSON.stringify([kind, glyph === undefined ? file : [glyph, master, file.split('/').at(-2)], at]);
}

/**
 * triage over a file service's store and session.
 * @param {{ session: { font: Font }, store: { readFiles?: (ask: { projectId: string, prefix?: string, ending?: string, paths?: string[] }) => Promise<[string, string][]> }, projectId: () => string | null, opened: () => Opened }} parts
 */
export function triageTools({ session, store, projectId, opened }) {
  /** Text files of the project. @param {{ prefix?: string, ending?: string, paths?: string[] }} ask */
  async function read(ask) {
    const id = projectId();
    return id && store.readFiles ? store.readFiles({ projectId: id, ...ask }) : [];
  }

  /** Every place of this open and of the records, once. */
  async function gather() {
    const open = opened(), { records, unread } = recordsIn(await read({ prefix: `${ORIGINALS}/`, ending: '.json' }));
    const altered = open.problems.flatMap((p) => (p.altered ? /** @type {ReadPlace[]} */ (p.places ?? []) : []));
    /** @type {Map<string, Entry>} */
    const entries = new Map();
    const ids = await problemIds(altered), spots = new Set(altered.map(spotOf));
    ids.forEach((id, i) => { if (!entries.has(id)) entries.set(id, { id, place: altered[i], here: true }); });
    for (const record of records) {
      const theirs = await problemIds(record.places);
      theirs.forEach((id, i) => {
        const place = record.places[i], held = entries.get(id), spot = spotOf(place);
        if (held) { held.record ??= record; held.original ??= originalOf(record, held.place.file); }
        else if (spot === null || !spots.has(spot)) entries.set(id, { id, place, here: false, record, original: originalOf(record, place.file) });
      });
    }
    return { open, entries: [...entries.values()], unread, past: records.reduce((n, r) => n + (Number(r.morePlaces) || 0), 0) };
  }

  /**
   * The drawings that the records' places were on, as the kept files have them, each file read once.
   * @param {Entry[]} entries @returns {Promise<Map<string, AsRead>>}
   */
  async function drawings(entries) {
    const paths = new Set(entries.flatMap((e) => (!e.here && e.original && e.place.kind === 'unread' && e.place.file.endsWith('.glif') ? [e.original] : [])));
    /** @type {Map<string, AsRead>} */
    const out = new Map();
    for (const [path, text] of paths.size ? await read({ paths: [...paths] }) : []) {
      try {
        const g = readGlif(text, undefined);
        const taken = new Set((g.unreadable ?? []).map(({ at, on, id }) => valueKey({ kind: 'unread', file: '', at, ...(on ? { [on]: id } : {}) })));
        out.set(path, { layer: /** @type {Layer} */ (g.layer), glyph: /** @type {Glyph} */ ({ name: g.name, unicodes: g.unicodes, layers: {} }), taken });
      } catch { /* damaged since it was kept: there is nothing to compare with, so its places are not known */ }
    }
    return out;
  }

  /**
   * How each place is in the font as it is now.
   * @param {Entry[]} entries @param {Opened} open @param {Map<string, AsRead>} kept @param {Font} font @returns {Map<Entry, Judged>}
   */
  function judge(entries, open, kept, font) {
    const byId = (/** @type {Font | null} */ f) => new Map(Object.values(f?.glyphs ?? {}).map((g) => [g.id ?? '', g]));
    const now = byId(font), then = open.font === font ? now : byId(open.font);
    /** The values with a place of their own, by the file they are in. @type {Map<string, Set<string>>} */
    const taken = new Map();
    for (const { here, place } of entries) if (here) (taken.get(place.file) ?? taken.set(place.file, new Set()).get(place.file))?.add(valueKey(place));
    /** @type {Map<Entry, Judged>} */
    const out = new Map();
    for (const e of entries) {
      const { place } = e, glyph = place.glyph === undefined ? undefined : now.get(place.glyph);
      /** @type {AsRead | null} */
      let was = null;
      /** @type {Found} */
      let found = { sure: true };
      if (e.here) {
        const g = then.get(place.glyph ?? '');
        if (open.font) was = { font: open.font, glyph: g, layer: layerInFont(place, g).layer, taken: taken.get(place.file) ?? new Set() };
        if (place.file.endsWith('.glif')) found = layerInFont(place, glyph);
      } else if (place.file.endsWith('.glif')) {
        was = kept.get(e.original ?? '') ?? null;
        found = layerOfRecord(place, font, glyph, was?.layer);
      }
      const called = asNamedNow(place, was, font);
      if (!called.named) found = { ...found, sure: false };
      const state = !called.place ? 'not known' : stateOfPlace(called.place, { font, glyph, found, read: was });
      out.set(e, { glyph, found, place: called.place ?? place, state: settled(e) ? 'settled' : MENDABLE.includes(place.kind) ? state : 'kept' });
    }
    return out;
  }

  /** Whether the designer said that a value is right after all: the last word of the newest record that lists the place. @param {Entry} e */
  function settled({ id, place, here, record }) {
    const said = record?.settled.filter((s) => s.id === id).sort((a, b) => (a.t < b.t ? -1 : 1)).at(-1);
    if (!said?.settled) return false;
    // A fault with no old text keeps its id when it is another one, so while an open finds it, it is open.
    return !here || (place.was !== undefined && record?.places.some((p) => p.used === place.used && spotOf(p) === spotOf(place)));
  }

  /** An entry as it is listed. @param {Entry} e @param {Judged} judged @param {string} id as shown @param {{ font: Font, open: Opened }} now */
  const listed = ({ here, original }, { state, place, glyph, found }, id, { font, open }) => ({
    id, state, what: placeWords(place, { font, glyph, id: found.id }), ...(place.kind === 'unread' ? {} : { kind: place.kind }),
    ...(place.was === undefined || place.kind === 'dropped' ? {} : { was: place.was }), ...(place.used === undefined ? {} : { used: place.used }),
    ...(original ? { original } : here && !open.saved ? { saved: false } : {}),
  });

  /** Places of this open that no save loses, counted by kind. @param {OpeningProblem[]} problems */
  function listedOnly(problems) {
    /** @type {Map<string, number>} */
    const kinds = new Map();
    for (const p of problems) if (!p.altered) for (const { kind } of p.places ?? []) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    return [...kinds].map(([kind, count]) => ({ kind, count, ...(kind === 'masters-differ' ? { see: 'check' } : {}) }));
  }

  /**
   * The list, from the nth place on; or, with an id, one place and what mends it.
   * @param {{ id?: string, from?: number }} [ask] id: as the list shows it, or any beginning of it that is unique
   */
  async function triage({ id, from = 1 } = {}) {
    const project = projectId(), { open, entries, unread, past } = await gather();
    const kept = await drawings(entries);
    if (projectId() !== project || opened().problems !== open.problems) throw new Error('triage: another project was opened meanwhile. Run triage again.');
    const { font } = session, now = { font, open }, judged = judge(entries, open, kept, font);
    const at = (/** @type {Entry} */ e) => /** @type {Judged} */ (judged.get(e));
    const ids = entries.map((e) => e.id), shown = new Map(shownProblemIds(ids).map((s, i) => [ids[i], s]));
    if (id !== undefined) {
      const hits = findProblemIds(id, ids), entry = entries.find((e) => e.id === hits[0]);
      if (!entry) throw new Error(`triage: no problem ${id}. ${ids.length ? 'triage lists them with their ids, such as ' + shown.get(ids[0]) : 'This project has none'}.`);
      if (hits.length > 1) throw new Error(`triage: ${id} is the beginning of ${hits.length} ids. Give more of it: ${hits.slice(0, 5).map((h) => shown.get(h)).join(', ')}${hits.length > 5 ? ', …' : ''}`);
      return one(entry, at(entry), shown.get(entry.id) ?? entry.id, now);
    }
    const rank = (/** @type {Entry} */ e) => ORDER.indexOf(at(e).state) * 2 + (e.place.was === undefined ? 1 : 0);
    const sorted = entries.map((e, i) => ({ e, i, r: rank(e) })).sort((a, b) => a.r - b.r || a.i - b.i).map(({ e }) => e);
    const counts = Object.fromEntries(ORDER.map((s) => [s, entries.filter((e) => at(e).state === s).length]).filter(([, n]) => n));
    if (!Number.isInteger(from) || from < 1 || (from > 1 && from > sorted.length)) throw new Error(`triage: --from is the number of a place in the list, 1 to ${Math.max(1, sorted.length)}, such as triage --from 21`);
    const page = sorted.slice(from - 1, from - 1 + SHOWN), after = sorted.length - (from - 1) - page.length, only = listedOnly(open.problems);
    return {
      problems: entries.length, ...counts, places: page.map((e) => listed(e, at(e), shown.get(e.id) ?? e.id, now)),
      ...(after ? { more: `${after} more: triage --from ${from + SHOWN}` } : {}),
      ...(only.length ? { listedOnly: only } : {}),
      notes: [
        ...(page.some((e) => at(e).state === 'open') ? ['triage ID gives the step that mends an open one, or what to ask.'] : []),
        ...(page.some((e) => at(e).state === 'not known') ? [NOT_KNOWN] : []),
        ...(past ? [`The records count ${past} more that they do not list.`] : []),
        ...(unread ? [`${unread} record${unread === 1 ? '' : 's'} in ${ORIGINALS}/ could not be read.`] : []),
        ...(entries.length ? [] : ['Opening found nothing that a save would lose, and no record does.']),
      ],
    };
  }

  /** One place, and what to do about it. @param {Entry} e @param {Judged} judged @param {string} id @param {{ font: Font, open: Opened }} now */
  function one(e, judged, id, now) {
    const { state, place, glyph, found } = judged, what = listed(e, judged, id, now);
    const out = { ...what, file: place.file, at: e.place.at };
    if (state === 'not known') return { ...out, note: NOT_KNOWN };
    if (state !== 'open') return out;
    if (place.kind === 'missing') return { ...out, note: `Put the file back and open the project again${now.open.saved ? ', or bring the glyph back from a checkpoint' : ' before you save'}.` };
    const here = { font: now.font, glyph, layer: found.layer, id: found.id }, meant = typeof place.used === 'number' || place.file.endsWith('kerning.plist') ? readAs(place.was) : null;
    // A record's kerning names its glyphs as they were called then, which can be others by now.
    const step = meant && (found.sure || place.file.endsWith('.glif')) && repairOf(place, meant.value, here);
    if (step) {
      const why = `Set ${what.what} to ${meant.value}`;
      return { ...out, suggests: meant.value, because: `${meant.how}`, repair: [step], run: `edit ${JSON.stringify([step])} -- ${why}` };
    }
    // Nothing shows the value, so the designer is asked, with what the other masters have to choose from.
    const others = valuesElsewhere(place, here), can = repairOf(place, 0, here);
    const notes = [
      ...(!found.sure && !place.file.endsWith('.glif') ? ['The record has the glyphs by the names they had then. Check that they are still called so.'] : []),
      ...(can ? [] : ['No step is offered for this one: set it by hand, or in the file and open the project again.']),
    ];
    return {
      ...out, ...(meant ? { suggests: meant.value, because: meant.how } : {}),
      ask: `What should ${what.what} be?${place.was === undefined ? '' : ` The file had ${JSON.stringify(place.was)}.`}${place.used === undefined ? '' : ` It is ${place.used} now.`}`,
      ...(Object.keys(others).length ? { otherMasters: others } : {}),
      ...(can ? { with: can.op } : {}),
      ...(notes.length ? { note: notes.join(' ') } : {}),
    };
  }

  return { triage };
}
