// triage: what opening the font found, in this open and in the records that saves left in originals/, each place with how
// it is now, and for one place the step that mends it (docs/design/triage.md). It changes nothing of the font: settle and
// reopen, and a save that remembers what is mended, write a word on a place into its record (triageWords.js), and empty
// takes the records and the kept files out of originals/ (triageEmpty.js).
//
// Exports: triageTools.

import { basename } from '../formats/filePaths.js';
import { problemIds, shownProblemIds, findProblemIds } from '../core/problemIds.js';
import { stuckText } from './originalsJoin.js';
import { sameToEmpty } from './triageEmpty.js';
import { ORIGINALS, RECORD, emptiedIds, isRecord, keptPath, parsed } from './originals.js';
import { readGlif } from './glif.js';
import { isSharedId, ownIdAmong } from './masterIds.js';
import { heardOf, asValue, isMemory, latest } from './triageWords.js';
import { SAMPLES_FILE, BUILDS_FILE } from './samples.js';
import { stateOfPlace, heldAt, isOnDrawing, asNamedNow, layerInFont, layerOfRecord, placeWords, valueKey, readAs, valuesElsewhere, repairOf } from './triagePlaces.js';

/** @import { Font, Glyph, Layer } from '../core/types.js' */
/** @typedef {import('./openingReport.js').OpeningProblem} OpeningProblem */
/** @typedef {import('./openingReport.js').ReadPlace} ReadPlace */
/** @typedef {import('./triagePlaces.js').AsRead} AsRead */
/** @typedef {import('./triagePlaces.js').Found} Found */
/** @typedef {import('./triageWords.js').Word} Word */
/** What an open found, as the save state holds it: font: as it was read; saved: whether a save has landed since; seen: the numbers a triage saw mended, by the place's id; said: the words this open wrote, by wordKey. @typedef {{ problems: OpeningProblem[], font: Font | null, saved: boolean, seen: Map<string, number>, said: Set<string> }} Opened */
/** name: of its file, without the ending; said: its words by the place's id. @typedef {{ name: string, said: Map<string, Word[]>, id: string, places: ReadPlace[], files: { file: string, sha256: string, kept: boolean }[], settled: Word[], morePlaces?: number }} OriginalsRecord */
/** @typedef {import('./triageEmpty.js').ToEmpty} ToEmpty */
/** @typedef {import('./originalsJoin.js').Emptied} Emptied */
/** 'kept': nothing in Stemma mends it. @typedef {import('./triagePlaces.js').PlaceState | 'kept' | 'settled'} State */
/** One place to list. original: its file as it was, in the project's folder; lists: the records that list it, the newest first, each with the place as it has it. @typedef {{ id: string, place: ReadPlace, here: boolean, lists: { record: OriginalsRecord, place: ReadPlace }[], original?: string }} Entry */
/** place: the entry's, by the names the font has now, gone when a name is; drawn: its state by the font alone, before any word; value: as a word would hold it; heard: what the words on it come to. @typedef {{ state: State, drawn: State, place: ReadPlace, gone: boolean, glyph?: Glyph, found: Found, value?: import('./triageWords.js').WordValue, heard?: ReturnType<typeof heardOf> }} Judged */

/** How many places a list shows. */
const SHOWN = 20;
/** The states in the order they are listed: what needs somebody first. @type {State[]} */
const ORDER = ['open', 'not known', 'kept', 'mended', 'settled'];
/** The kinds with a value, or a file, that can be put back. */
const MENDABLE = ['unread', 'missing'];
/** Files beside the font, whose entries no edit sets: kept, whatever is wrong with them. */
const PROOF = [SAMPLES_FILE, BUILDS_FILE];
const NOT_KNOWN = 'Not known: the drawing it is on was changed since, or nothing is left to compare it with. It may be mended, or be another point now, so there is no step for it. triage settle ID takes it off the list, once you have looked.';

/** Whether a record has the shape that the list reads: more than a save asks of it. @param {unknown} r @returns {r is OriginalsRecord} */
function isWhole(r) {
  if (!isRecord(r)) return false;
  const { files, places } = /** @type {{ files?: unknown, places: ReadPlace[] }} */ (r);
  return Array.isArray(files) && files.every((f) => typeof f?.file === 'string' && typeof f.sha256 === 'string')
    && places.every((p) => p.at.every((x) => typeof x === 'string') && [p.glyph, p.master, p.layer, p.point, p.anchor, p.component].every((x) => x === undefined || typeof x === 'string') && ['undefined', 'number', 'string'].includes(typeof p.used));
}

/**
 * The records of a project, the newest first. unread: the names of those that could not be read; later: whether the newest is of another shape, so that it may say of a place what nobody here can read; waiting: how many are still there though they were emptied.
 * @param {[string, string][]} files the .json files of originals/ @param {import('./masterIds.js').OwnId} ownId @returns {{ records: OriginalsRecord[], unread: string[], later: boolean, waiting: number }}
 */
function recordsIn(files, ownId) {
  const emptied = new Set(emptiedIds(files.find(([p]) => basename(p) === 'emptied.json')?.[1] ?? null)?.ids);
  const all = files.filter(([p]) => RECORD.test(p)), read = all.filter(([p]) => !emptied.has(basename(p).slice(0, -'.json'.length))).sort(([a], [b]) => (a < b ? 1 : -1)).map(([p, text]) => ({ name: basename(p).slice(0, -'.json'.length), r: parsed(text) }));
  const records = read.flatMap(({ name, r }) => (isWhole(r) ? [{ ...r, places: r.places.map((p) => (isSharedId(p.master) ? { ...p, master: ownId(p.master) } : p)), name, said: Map.groupBy(r.settled, (s) => s.id) }] : [])), newest = read.find(({ r }) => r !== undefined);
  return { records, unread: read.flatMap(({ name, r }) => (isWhole(r) ? [] : [name])), later: !!newest && !isRecord(newest.r), waiting: all.length - read.length };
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

/** A path as one word of a shell line. @param {string} path */
const shellWord = (path) => (/^[\w./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`);

/** One word of this open, so that another tab's is told from it. @param {Word} w */
const wordKey = (w) => `${w.id} ${w.t}`;

/**
 * triage, settle and reopen over a file service's store and session, and the memories of a save (remember).
 * @param {{ session: { font: Font }, store: { readFiles?: (ask: { projectId: string, prefix?: string, ending?: string, paths?: string[] }) => Promise<[string, string][]>, sayOfPlaces?: (ask: { projectId: string, words: import('./triageWrite.js').ToWrite[], now: number }) => Promise<{ said: (Word | null)[], refused?: 'later' | 'emptied' }>, joinLinked?: (ask: { projectId: string, handle: unknown }) => Promise<{ restored: string[], emptied: Emptied } | undefined>, emptyOriginals?: (ask: { projectId: string, handle?: unknown, expect?: ToEmpty }) => Promise<{ facts: ToEmpty, wasLinked: boolean, emptied?: Emptied | null, unjoined?: string }>, noTrash?: boolean }, projectId: () => string | null, opened: () => Opened, linked?: () => { handle: unknown, name: string } | null, now?: () => number }} parts
 */
export function triageTools({ session, store, projectId, opened, linked = () => null, now: clock = () => Date.now() }) {
  /** Text files of the project. @param {{ prefix?: string, ending?: string, paths?: string[] }} ask */
  async function read(ask) {
    const id = projectId();
    return id && store.readFiles ? store.readFiles({ projectId: id, ...ask }) : [];
  }

  /** Every place of this open and of the records, once. */
  async function gather() {
    const open = opened(), { records, unread, later, waiting } = recordsIn(await read({ prefix: `${ORIGINALS}/`, ending: '.json' }), ownIdAmong(session.font.masters.map((m) => m.id)));
    const altered = open.problems.flatMap((p) => (p.altered ? /** @type {ReadPlace[]} */ (p.places ?? []) : []));
    /** @type {Map<string, Entry>} */
    const entries = new Map();
    const ids = await problemIds(altered), spots = new Set(altered.map(spotOf));
    ids.forEach((id, i) => { if (!entries.has(id)) entries.set(id, { id, place: altered[i], here: true, lists: [] }); });
    for (const record of records) {
      const theirs = await problemIds(record.places);
      theirs.forEach((id, i) => {
        const place = record.places[i], held = entries.get(id), spot = spotOf(place);
        if (held) { held.lists.push({ record, place }); held.original ??= originalOf(record, held.place.file); }
        else if (spot === null || !spots.has(spot)) entries.set(id, { id, place, here: false, lists: [{ record, place }], original: originalOf(record, place.file) });
      });
    }
    return { open, entries: [...entries.values()], unread, later, waiting, past: records.reduce((n, r) => n + (Number(r.morePlaces) || 0), 0) };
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
      const state = !MENDABLE.includes(place.kind) || PROOF.includes(place.file) ? 'kept' : !called.place ? 'not known' : stateOfPlace(called.place, { font, glyph, found, read: was });
      out.set(e, { glyph, found, place: called.place ?? place, gone: !called.place, state, drawn: state });
    }
    return out;
  }

  /**
   * The words that may count for a place. One with an old text: those of every record that has it with the same value used, as
   * one copy can save while another settles. One without keeps its id when the fault is another one, so only the newest
   * record's, and while an open finds it, none.
   * @param {Entry} e
   */
  function recordsFor({ place, here, lists }) {
    if (place.was === undefined) return here ? [] : lists.slice(0, 1);
    return lists.filter((l) => l.place.used === place.used && (!here || spotOf(l.place) === spotOf(place)));
  }
  /** @param {Entry} e */
  const wordsOn = (e) => recordsFor(e).flatMap(({ record }) => record.said.get(e.id) ?? []);

  /** Put what was said of each place into how it is. @param {Map<Entry, Judged>} judged @param {Opened} open @param {Font} font */
  async function hear(judged, open, font) {
    for (const [e, j] of judged) {
      const words = wordsOn(e);
      if (!words.length) continue;
      if (words.some((w) => w.as)) j.value = await valueOf(j, font);
      j.heard = heardOf(words, { open: j.drawn === 'open', value: j.value, saidHere: (w) => !e.here || open.said.has(wordKey(w)) });
      if (j.heard === 'settled') j.state = 'settled';
      else if (j.heard === 'mended' && j.drawn === 'not known') j.state = 'mended';
    }
    return judged;
  }
  /** @param {Judged} j @param {Font} font */
  const valueOf = ({ gone, place, glyph, found }, font) => asValue(gone ? null : heldAt(place, { font, glyph, found }));

  /** Every place and how it is, by one font. @param {Font} [sent] the font to judge; without it the one there once all is read */
  async function look(sent) {
    const project = projectId(), found = await gather(), { open, entries } = found, kept = await drawings(entries);
    const same = () => { if (projectId() !== project || opened().problems !== open.problems) throw new Error('triage: another project was opened meanwhile. Run triage again.'); };
    same();
    const font = sent ?? session.font, judged = await hear(judge(entries, open, kept, font), open, font);
    same();
    return { ...found, project, font, judged };
  }

  /** The one place an id names. @param {string} id @param {Entry[]} entries @param {Map<string, string>} shown */
  function named(id, entries, shown) {
    const ids = entries.map((e) => e.id), hits = findProblemIds(id, ids), entry = entries.find((e) => e.id === hits[0]);
    if (!entry) throw new Error(`triage: no problem ${id}. ${ids.length ? 'triage lists them with their ids, such as ' + shown.get(ids[0]) : 'This project has none'}.`);
    if (hits.length > 1) throw new Error(`triage: ${id} is the beginning of ${hits.length} ids. Give more of it: ${hits.slice(0, 5).map((h) => shown.get(h)).join(', ')}${hits.length > 5 ? ', …' : ''}`);
    return entry;
  }
  /** @param {Entry[]} entries */
  const shownIds = (entries) => { const ids = entries.map((e) => e.id); return new Map(shownProblemIds(ids).map((s, i) => [ids[i], s])); };

  /** Write words, and note them as this open's. @param {string} project @param {Opened} open @param {import('./triageWrite.js').ToWrite[]} words */
  async function write(project, open, words) {
    if (!store.sayOfPlaces) throw new Error('triage: there is no project store here to keep it in.');
    const r = await store.sayOfPlaces({ projectId: project, words, now: clock() });
    for (const w of r.said) if (w) open.said.add(wordKey(w));
    return r;
  }

  /** The person's word on one place. @param {string | undefined} id @param {boolean} settle */
  async function say(id, settle) {
    const verb = settle ? 'settle' : 'reopen';
    if (!id) throw new Error(`triage ${verb}: give the id of one place, as triage lists it, such as triage ${verb} x3f9a2c1e`);
    const { project, open, entries, later, font, judged } = await look(), shown = shownIds(entries), e = named(id, entries, shown);
    const j = /** @type {Judged} */ (judged.get(e)), called = shown.get(e.id) ?? e.id, what = placeWords(j.place, { font, glyph: j.glyph, id: j.found.id });
    const no = (/** @type {string} */ why) => new Error(`triage ${verb}: ${called}, ${what}, ${why}`);
    if (!project) throw no('is in a font that was never saved. Save it first.');
    if (later) throw no(`was not ${verb === 'settle' ? 'settled' : 'reopened'}: the newest record in ${ORIGINALS}/ is from another version of Stemma, and may say otherwise. Use that version, or empty the folder.`);
    if (!settle && j.heard !== 'settled' && j.heard !== 'mended') throw no(`is not settled. It is ${j.state}.`);
    if (settle) {
      if (j.state === 'settled') throw no('is settled already.');
      if (j.state === 'kept') throw no('is on record only: nothing in Stemma holds a value for it, so there is nothing to settle.');
      if (j.state === 'mended') throw no('is mended, so there is nothing to settle.');
      if (e.here && e.place.was === undefined) throw no('is still as this open found it, and the file has no text to know it by. Save, open the project again, and settle it then.');
    }
    const word = !settle ? { id: e.id, settled: false } : j.drawn === 'open' ? { id: e.id, settled: true } : { id: e.id, settled: false, as: 'settled', value: await valueOf(j, font) };
    const { refused } = await write(project, open, [{ word, place: e.place, record: recordsFor(e)[0]?.record.name ?? null, seen: latest(wordsOn(e)) ?? null }]);
    if (refused === 'emptied') throw no(`was not ${settle ? 'settled' : 'reopened'}: its record was emptied meanwhile.`);
    if (refused) throw no(`was not ${settle ? 'settled' : 'reopened'}: another version of Stemma has written a record meanwhile.`);
    const folder = linked();
    /** @type {string | undefined} */
    let note;
    if (folder && projectId() === project) await store.joinLinked?.({ projectId: project, handle: folder.handle }).then((r) => { if (r?.restored?.length) note = `${r.restored.length === 1 ? '1 file' : `${r.restored.length} files`} in ${ORIGINALS}/ had been changed in the folder ${folder.name} and ${r.restored.length === 1 ? 'is' : 'are'} there again as before.`; }).catch((err) => { note = `The folder ${folder.name} does not have this yet (${/** @type {Error} */ (err).message}). The next save gives it.`; });
    return { [settle ? 'settled' : 'reopened']: called, what, ...(settle && 'as' in word ? { until: 'its value is another' } : {}), ...(note ? { note } : {}) };
  }

  /** What the last `triage empty` told, in which open. @type {{ problems: OpeningProblem[], facts: ToEmpty, open: number, notKnown: number } | null} */
  let told = null;

  /**
   * Take the records and kept files out of originals/. Without permanently it only tells what would go; with it, it does so
   * when that is still what it told last in this open, and else tells again.
   * @param {{ permanently?: boolean }} [ask]
   */
  async function empty({ permanently = false } = {}) {
    const project = projectId();
    if (!project || !store.emptyOriginals) throw new Error(`triage empty: this font was never saved, so ${ORIGINALS}/ holds nothing.`);
    if (session.font.project?.readOnly) throw new Error('triage empty: this project is open read-only.');
    const { open, entries, judged } = await look().catch((err) => {
      const { message } = /** @type {Error} */ (err);
      throw message.startsWith('triage') ? err : new Error(`triage empty: ${ORIGINALS}/ could not be read (${message}), so nothing was emptied.`, { cause: err });
    });
    // Places that no list has any more afterwards. One that this open found gets a new record with its first save, and none after that.
    const lost = entries.filter((e) => !e.here || open.saved).map((e) => judged.get(e)?.state);
    const now = { open: lost.filter((s) => s === 'open').length, notKnown: lost.filter((s) => s === 'not known').length };
    const folder = linked(), { facts, wasLinked } = await store.emptyOriginals({ projectId: project, ...(folder ? { handle: folder.handle } : {}) });
    const again = !!told && told.problems === open.problems && told.open === now.open && told.notKnown === now.notKnown && sameToEmpty(told.facts, facts);
    if (permanently && again && (facts.ids.length || facts.waiting)) {
      const r = await store.emptyOriginals({ projectId: project, ...(folder ? { handle: folder.handle } : {}), expect: facts });
      if (r.emptied !== undefined || r.unjoined) { told = null; return emptied(r, folder); }
      return tell({ ...r, changed: true });
    }
    return tell({ facts, wasLinked, changed: permanently && !!told });

    /** @param {{ facts: ToEmpty, wasLinked: boolean, changed: boolean }} what */
    function tell({ facts: { ids, ...counts }, wasLinked: once, changed }) {
      told = { problems: open.problems, facts: { ids, ...counts }, ...now };
      const some = Object.fromEntries(Object.entries({ open: now.open, notKnown: now.notKnown, settled: counts.settled, unread: counts.unread, unnamed: counts.unnamed, waiting: counts.waiting }).filter(([, n]) => n));
      const unseen = counts.unseen === undefined || !folder ? [] : [`The folder ${folder.name} could not be looked at (${counts.unseen}), so what it still holds is not in this.`];
      if (!ids.length && !counts.waiting) return { records: 0, files: 0, ...some, note: [`There is nothing to empty in ${ORIGINALS}/.`, ...unseen].join(' ') };
      return {
        records: ids.length, files: counts.files, ...some,
        note: [
          ...(changed ? ['This is not what was told last, so nothing was emptied.'] : permanently ? ['Nothing was emptied yet: this is what would go.'] : []),
          ...(now.open || now.notKnown ? [`${now.open + now.notKnown} place${now.open + now.notKnown === 1 ? '' : 's'} that ${now.open + now.notKnown === 1 ? 'is' : 'are'} open or not known would be on no list any more.`] : []),
          ...(counts.unread ? [`${counts.unread} record${counts.unread === 1 ? '' : 's'} could not be read; ${counts.unread === 1 ? 'it goes' : 'they go'}, and the files ${counts.unread === 1 ? 'it kept stay' : 'they kept stay'}.`] : []),
          ...(counts.waiting ? [`${counts.waiting} record${counts.waiting === 1 ? '' : 's'} emptied before ${counts.waiting === 1 ? 'is still there and goes' : 'are still there and go'} too.`] : []),
          ...unseen,
          ...(once && !folder ? ['This project was in step with a folder that is not linked now. That folder is not asked, and keeps its copy until it is linked again.'] : []),
          ...(store.noTrash ? [`triage empty --permanently removes them from the disk for good. Each run of stemma is a new open, so give both in one: stemma ${shellWord(/** @type {{ root?: string } | undefined} */ (folder?.handle)?.root ?? folder?.name ?? 'FONT')} -e 'triage empty' -e 'triage empty --permanently'.`]
            : [counts.here ? `triage empty --permanently empties it. The files go to the trash until storage free${folder ? `, and in the folder ${folder.name} they are removed for good` : ''}.` : `triage empty --permanently removes them from the folder ${folder?.name} for good. This browser has no copy of them.`]),
        ].join(' '),
      };
    }
  }
  /** @param {{ facts: ToEmpty, emptied?: Emptied | null, unjoined?: string }} r @param {{ name: string } | null} folder */
  function emptied({ facts, emptied: went, unjoined }, folder) {
    if (unjoined) return { emptied: 0, listed: facts.ids.length + facts.waiting, note: `The folder ${folder?.name} could not be reached (${unjoined}), so no file was removed yet. The next save removes them here and there.` };
    if (went?.waiting) throw new Error(`triage empty: ${went.records} record${went.records === 1 ? '' : 's'} and ${went.files} file${went.files === 1 ? '' : 's'} went${folder && !store.noTrash ? ` from both this browser and the folder ${folder.name}` : ''}. ${stuckText(went)}. ${went.stuck ? 'Once that is mended, the next save takes them out.' : 'Run triage empty, and then triage empty --permanently, again.'}`);
    return { emptied: went?.records ?? 0, files: went?.files ?? 0, note: store.noTrash ? 'They are gone from the disk.' : [...(facts.here ? ['The files are in the trash until storage free.'] : []), ...(folder ? [`In the folder ${folder.name} they are gone.`] : [])].join(' ') };
  }

  /**
   * After a save: remember each number on a drawing that is mended in the font it wrote, so that drawing on does not make it
   * not known, and one that a triage of this open saw mended and that has that value still.
   * @param {{ font: Font, projectId: string }} saved
   */
  async function remember({ font, projectId: project }) {
    const now = opened();
    if (!now.seen.size && !now.problems.some((p) => p.altered && p.places?.some(isOnDrawing))) return;
    const { open, entries, later, judged } = await look(font);
    if (later || projectId() !== project) return;
    /** @type {import('./triageWrite.js').ToWrite[]} */
    const words = [];
    for (const e of entries) {
      const j = /** @type {Judged} */ (judged.get(e)), to = recordsFor(e)[0];
      if (!to || !isOnDrawing(e.place) || j.heard || (j.drawn !== 'mended' && !(j.drawn === 'not known' && open.seen.has(e.id)))) continue;
      const value = await valueOf(j, font), had = wordsOn(e);
      if (typeof value !== 'number' || (j.drawn === 'not known' && open.seen.get(e.id) !== value)) continue;
      words.push({ word: { id: e.id, settled: false, as: 'mended', value }, place: e.place, record: to.record.name, seen: latest(had.filter((w) => !isMemory(w))) ?? latest(had) ?? null });
    }
    if (words.length) await write(project, open, words);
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
    const { open, entries, unread, waiting, past, font, judged } = await look(), now = { font, open }, shown = shownIds(entries);
    const at = (/** @type {Entry} */ e) => /** @type {Judged} */ (judged.get(e));
    for (const e of entries) {
      const { drawn, place, found } = at(e), value = isOnDrawing(e.place) && drawn === 'mended' ? heldAt(place, { font, glyph: at(e).glyph, found }) : null;
      if (typeof value === 'number') open.seen.set(e.id, value);
      else if (drawn === 'open') open.seen.delete(e.id);
    }
    if (id !== undefined) { const entry = named(id, entries, shown); return one(entry, at(entry), shown.get(entry.id) ?? entry.id, now); }
    const rank = (/** @type {Entry} */ e) => ORDER.indexOf(at(e).state) * 2 + (e.place.was === undefined ? 1 : 0);
    const sorted = entries.map((e, i) => ({ e, i, r: rank(e) })).sort((a, b) => a.r - b.r || a.i - b.i).map(({ e }) => e);
    const counts = Object.fromEntries(ORDER.map((s) => [s, entries.filter((e) => at(e).state === s).length]).filter(([, n]) => n));
    if (!Number.isInteger(from) || from < 1 || (from > 1 && from > sorted.length)) throw new Error(`triage: --from is the number of a place in the list, 1 to ${Math.max(1, sorted.length)}, such as triage --from 21`);
    const page = sorted.slice(from - 1, from - 1 + SHOWN), after = sorted.length - (from - 1) - page.length, only = listedOnly(open.problems);
    // Places there are and the list has not: --strict fails on them too.
    const incomplete = [
      ...(past ? [`The records count ${past} more that they do not list.`] : []),
      ...(unread.length ? [`${unread.length} record${unread.length === 1 ? '' : 's'} in ${ORIGINALS}/ could not be read, damaged or of another version of Stemma: ${unread.slice(0, 3).map((n) => `${n}.json`).join(', ')}${unread.length > 3 ? ` and ${unread.length - 3} more` : ''}.`] : []),
    ];
    return {
      problems: entries.length, ...counts, places: page.map((e) => listed(e, at(e), shown.get(e.id) ?? e.id, now)),
      ...(after ? { more: `${after} more: triage --from ${from + SHOWN}` } : {}),
      ...(only.length ? { listedOnly: only } : {}), ...(incomplete.length ? { incomplete } : {}),
      notes: [
        ...(page.some((e) => at(e).state === 'open') ? ['triage ID gives the step that mends an open one, or what to ask.'] : []),
        ...(page.some((e) => at(e).state === 'not known') ? [NOT_KNOWN] : []),
        ...(waiting ? [`${waiting} emptied record${waiting === 1 ? ' is' : 's are'} still in ${ORIGINALS}/. triage empty tells what would go.`] : []),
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
    const others = valuesElsewhere(place, here), can = (found.sure || place.file.endsWith('.glif')) && repairOf(place, 0, here);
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

  return { triage, settle: (/** @type {{ id?: string }} */ { id } = {}) => say(id, true), reopen: (/** @type {{ id?: string }} */ { id } = {}) => say(id, false), empty, remember };
}
