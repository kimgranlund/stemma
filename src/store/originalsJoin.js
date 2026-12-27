// Two or more copies of a project's originals/ folder made one (docs/design/originals.md, "The folder"): the store's and
// the linked folder's at each sync (storeLinked.js), and an opened project's and those that opening it put in the trash
// (storeImport.js). What a list says was emptied is not brought back, and goes from every copy once each has the list
// (`triage empty`, docs/design/triage.md, the decision of 27 December 2026).
//
// Exports: isJoined, originalsIn, joinOriginals, finishEmptied, withoutEmptied, waitingIn, stuckText.

import { join, basename, sha256Hex, toText } from '../formats/filePaths.js';
import { createMemoryFS, eachFile } from './fs.js';
import { goesBefore } from './triageWords.js';
import { ORIGINALS, RECORD, isOriginals, isRecord, keptDigest, nameTakenText, saysItsFiles, takesName, emptiedIds, withEmptied } from './originals.js';

const UNFINISHED = '.stemma-tmp';
const IGNORE = '.gitignore', LIST = 'emptied.json', JOURNAL = 'cache/journal.jsonl';

/** Whether a path, from the project's folder, is one that a join sees to: a file of originals/, or a file that stands where that folder goes. @param {string} path */
export const isJoined = (path) => takesName(path) || (path.startsWith(`${ORIGINALS}/`) && path.split('/').length === 2 && isOriginals(path));

/** @typedef {import('./triageWords.js').Word} Word */
/** @import { ProjectFS } from './project.js' */

/**
 * One copy. taken: the file that stands where the folder goes. notes: kept file -> the stamp (fs.js) it had when its bytes were last found whole, so a join looks at the stamp
 * and not at the bytes; one with another stamp, or with none, is read. trusted: written whole or not at all, so not read.
 * alone: nobody else writes there meanwhile. remove: how a file that was emptied goes.
 * @typedef {{ fs: any, root: string, names: Set<string>, taken: string | null, into: boolean, trusted: boolean, alone: boolean, notes: Map<string, string>, put: (path: string, data: string | Uint8Array) => Promise<void>, remove: (path: string) => Promise<void> }} Copy
 */
/**
 * What an emptying came to in a join. records, files: how many went; waiting: records that lists name and
 * that are still in a copy; stuck: why nothing went, with the file in originals/ that it is about; failed: what a removal said.
 * @typedef {{ records: number, files: number, waiting: number, stuck: { why: 'list' | 'record' | 'save' | 'new record', file: string } | null, failed: string | null }} Emptied
 */

/**
 * @param {any} fs @param {string | null} root the project's folder in it
 * @param {{ paths?: string[] | null, into?: boolean, trusted?: boolean, alone?: boolean, notes?: Record<string, string>, whole?: boolean, remove?: (path: string) => Promise<void> }} [opts]
 *   paths: its files, when they are listed already; into: whether it gets what it lacks; whole: a write to it that stops
 *   can leave a part, so a file is written under another name first; alone: as trusted, unless said; remove: as the fs does, unless said
 * @returns {Promise<Copy>}
 */
export async function originalsIn(fs, root, { paths = null, into = true, trusted = false, alone = trusted, notes = {}, whole = false, remove = (p) => fs.remove(p) } = {}) {
  const at = join(root ?? '', ORIGINALS), start = `${at}/`;
  const top = root ? `${root}/` : '';
  const taken = (paths ? paths.filter((p) => p.startsWith(top)).map((p) => p.slice(top.length)) : await fs.children(root ?? '')).find(takesName) ?? null;
  const all = taken ? [] : paths ?? await fs.list(at);
  const names = new Set(all.filter((/** @type {string} */ p) => p.startsWith(start) && !p.endsWith(UNFINISHED) && isJoined(`${ORIGINALS}/${p.slice(start.length)}`)).map((/** @type {string} */ p) => p.slice(start.length)));
  const put = whole
    ? async (/** @type {string} */ p, /** @type {string | Uint8Array} */ d) => { await fs.write(p + UNFINISHED, d); await fs.rename(p + UNFINISHED, p); }
    : (/** @type {string} */ p, /** @type {string | Uint8Array} */ d) => fs.write(p, d);
  return { fs, root: root ?? '', names, taken, into, trusted, alone, notes: new Map(Object.entries(notes)), put, remove };
}

const parsed = (/** @type {string} */ text) => { try { return JSON.parse(text); } catch { return null; } };
const isPart = (/** @type {string} */ text, /** @type {string} */ of) => text !== of && of.startsWith(text) && parsed(text) === null;
const canonical = (/** @type {Word[]} */ settled) => JSON.stringify([...settled].sort((a, b) => (a.id < b.id ? -1 : 1)).map((s) => [s.id, s.t, s.settled, s.as ?? null, s.value ?? null]));

/** The words of one record in several copies: for one id the one that goes before the others (triageWords.js). @param {{ settled: Word[] }[]} records */
function settledIn(records) {
  /** @type {Map<string, Word>} */
  const by = new Map();
  for (const s of records.flatMap((r) => r.settled)) {
    const was = by.get(s.id);
    if (!was || goesBefore(s, was)) by.set(s.id, s);
  }
  return [...by.values()];
}

/**
 * The texts that copies have under one record's name, as one text under that name and one under a name of its own for each
 * that says something else. A text that is no JSON and that another one starts with is a part of it, left by a write that stopped.
 * @param {string} name @param {string[]} texts @returns {Promise<[string, string][]>}
 */
async function recordsOf(name, texts) {
  const whole = [...new Set(texts)].filter((t, _, all) => !all.some((o) => isPart(t, o))).sort();
  /** @type {Map<string, { text: string, record: any }[]>} what they say apart from what is settled -> those that say it */
  const groups = new Map();
  for (const text of whole) {
    const record = parsed(text), key = isRecord(record) ? `0${JSON.stringify({ ...record, settled: [] })}` : `1${text}`;
    (groups.get(key) ?? groups.set(key, []).get(key))?.push({ text, record });
  }
  /** @type {[string, string][]} */
  const out = [];
  for (const [key, same] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
    let { text } = same[0];
    if (same.length > 1) {
      const settled = settledIn(same.map((s) => s.record)), all = canonical(settled);
      text = same.find((s) => canonical(s.record.settled) === all)?.text ?? recordText({ ...same[0].record, settled });
    }
    if (!out.length) { out.push([name, text]); continue; }
    // The time stays in the name, and the rest is from what it says, so that every copy and every join gives the same one.
    const id = name.slice(0, 10) + (await sha256Hex(key)).slice(0, 16).toUpperCase();
    out.push([`${id}.json`, key[0] === '0' ? recordText({ ...parsed(text), id }) : text]);
  }
  return out;
}
const recordText = (/** @type {any} */ record) => `${JSON.stringify(record, null, 1)}\n`;

/**
 * Give each copy what it lacks of the others, except the records that a list names and the files that only those name.
 * Then take those from each copy, when all that any copy says could be read (emptyOut).
 * Into each copy the .gitignore goes first, then the kept files, the records that name them, and the list, so one that
 * stops leaves no record without its files; the next join does the rest. A file that cannot be read is left as it is.
 * replacing: files about to be replaced or removed in the last copy, with their bytes. Where a record names those bytes,
 * the kept file is read and made whole whatever its note says; when that copy has no room for it, this throws before any write.
 * @param {Copy[]} copies @param {{ replacing?: Map<string, Uint8Array>, where?: string }} [opts]
 * @returns {Promise<{ written: string[], wrote: string[], restored: string[], spoiled: string[], guards: Map<string, [string, Uint8Array]>, emptied: Emptied }>} written: the paths written in the last copy, from the project's folder; wrote: those in the others;
 *   restored: the kept files of the last copy that were no part of the original but something else, and are the original again; spoiled: those that are not whole there or anywhere;
 *   guards: a file about to be replaced -> the kept file that has its bytes, for another look just before
 */
export async function joinOriginals(copies, { replacing = new Map(), where = 'the folder' } = {}) {
  const at = (/** @type {Copy} */ c, /** @type {string} */ name) => join(c.root, ORIGINALS, name);
  const digestOf = (/** @type {string} */ name) => keptDigest(`${ORIGINALS}/${name}`);
  const last = copies[copies.length - 1];

  /** @type {Map<string, Map<Copy, string>>} each small file's texts */
  const texts = new Map();
  /** Names with a file that could not be read. */
  const unread = new Set(), noList = new Set();
  await eachFile(copies.flatMap((c) => [...c.names].filter((n) => !digestOf(n)).map((n) => /** @type {[Copy, string]} */ ([c, n]))), async ([c, n]) => {
    const text = await c.fs.read(at(c, n)).then(toText, () => null);
    if (text == null) { unread.add(n); if (n === LIST) noList.add(c); }
    else (texts.get(n) ?? texts.set(n, new Map()).get(n))?.set(c, text);
  });

  const lists = [...new Set(texts.get(LIST)?.values() ?? [])].sort(), emptied = new Set(lists.flatMap((t) => emptiedIds(t)?.ids ?? []));
  /** Those of them that this version may remove. */
  const mine = new Set(lists.flatMap((t) => emptiedIds(t)?.mine ?? [])), later = [...emptied].filter((id) => !mine.has(id));
  /** @type {Map<string, string>} */
  const records = new Map(), listed = new Map();
  const names = [...texts.keys()].filter((n) => n !== LIST && n !== IGNORE);
  const made = (await Promise.all(names.map((n) => recordsOf(n, [...texts.get(n)?.values() ?? []])))).flat();
  // A name made here can be there from a join before this one, with a settle since.
  const others = new Map();
  for (const [n, text] of made) (others.get(n) ?? others.set(n, []).get(n)).push(text);
  for (const [n, all] of others) (emptied.has(n.slice(0, -'.json'.length)) ? listed : records).set(n, all.length > 1 ? (await recordsOf(n, all))[0][1] : all[0]);

  // An import's record names the person's own files, of which there is no copy here.
  const filesOf = (/** @type {Map<string, string>} */ of) => [...of.values()].flatMap((t) => { const r = parsed(t); return isRecord(r) && Array.isArray(r.files) ? r.files.filter((/** @type {any} */ f) => typeof f?.sha256 === 'string' && typeof f.file === 'string' && f.kept !== false) : []; });
  const named = filesOf(records), inUse = new Set(named.map((f) => f.sha256));
  const gone = new Set(filesOf(listed).map((f) => f.sha256).filter((d) => !inUse.has(d)));

  /** @type {Map<string, Uint8Array>} the kept files whose source is about to be replaced */
  const needed = new Map();
  for (const f of named) {
    const bytes = replacing.get(f.file);
    if (!bytes || f.kept !== true || await sha256Hex(bytes) !== f.sha256) continue;
    if (last.taken) throw new Error(nameTakenText(last.taken, f.file, where));
    needed.set(f.sha256 + (/\.[^.]+$/.exec(basename(f.file))?.[0] ?? ''), bytes);
  }

  const kept = new Set([...copies.flatMap((c) => [...c.names]).filter((n) => digestOf(n) && !gone.has(digestOf(n))), ...needed.keys()]);
  const isWhole = async (/** @type {Uint8Array | null} */ d, /** @type {string} */ name) => !!d && await sha256Hex(d) === digestOf(name);
  const readFrom = (/** @type {Copy} */ c, /** @type {string} */ name) => (c.names.has(name) ? c.fs.read(at(c, name)).catch(() => null) : null);
  const stamp = async (/** @type {Copy} */ c, /** @type {string} */ name) => (await c.fs.stamp?.(at(c, name)).catch(() => null)) ?? null;

  /** @type {Map<string, [string, Uint8Array]>} */
  const guards = new Map();
  for (const f of named) { const bytes = replacing.get(f.file), name = f.sha256 + (/\.[^.]+$/.exec(basename(f.file))?.[0] ?? ''); if (bytes && needed.get(name) === bytes) guards.set(f.file, [`${ORIGINALS}/${name}`, bytes]); }

  /** @type {string[]} */
  const restored = [];
  /** @type {string[]} */
  const spoiled = [];
  /** @type {Map<Copy, string[]>} */
  const written = new Map(copies.map((c) => [c, []]));
  for (const c of copies) {
    if (!c.into || c.taken) continue;
    const put = async (/** @type {string} */ name, /** @type {string | Uint8Array} */ data) => { await c.put(at(c, name), data); written.get(c)?.push(`${ORIGINALS}/${name}`); };
    const has = (/** @type {string} */ n) => texts.get(n)?.get(c);
    if ((kept.size || records.size) && !unread.has(IGNORE) && has(IGNORE)?.trim() !== '*') await put(IGNORE, '*\n');
    await eachFile(kept, async (name) => {
      const must = needed.get(name);
      // A list that could not be read may name the record of a file that is new here, so neither is brought in this time.
      if (noList.has(c) && !must && !c.names.has(name)) return;
      const now = c.names.has(name) && !c.trusted ? await stamp(c, name) : null; // before the bytes, so a change in between shows
      if (c.names.has(name) && (c.trusted || (!must && now != null && c.notes.get(name) === now))) return;
      const there = await readFrom(c, name);
      if (await isWhole(there, name)) { if (now != null) c.notes.set(name, now); else c.notes.delete(name); return; }
      c.notes.delete(name);
      let bytes = must ?? null;
      for (const o of copies) { if (bytes) break; if (o !== c) { const d = await readFrom(o, name); if (await isWhole(d, name)) bytes = d; } }
      if (!bytes) { if (c === last && there) spoiled.push(`${ORIGINALS}/${name}`); return; } // no copy has it whole, so what is there stays
      await put(name, bytes);
      const whole = bytes;
      if (c === last && there && !there.every((/** @type {number} */ b, /** @type {number} */ i) => b === whole[i])) restored.push(`${ORIGINALS}/${name}`);
      const then = await stamp(c, name);
      if (then != null) c.notes.set(name, then);
    });
    // A name made here goes before the record it was under, which is written over.
    for (const [name, text] of [...records].sort(([a], [b]) => Number(names.includes(a)) - Number(names.includes(b)))) if (!noList.has(c) && !unread.has(name) && has(name) !== text) await put(name, text);
    if (!emptied.size || noList.has(c)) continue;
    // A copy without a list gets one of a later version as it is, when that names them all.
    const newer = has(LIST) == null ? lists.find((t) => { const l = emptiedIds(t); return l?.later && [...emptied].every((id) => l.ids.includes(id)); }) : null;
    const list = newer ?? withEmptied(has(LIST) ?? null, [...emptied], later);
    if (has(LIST) !== list) await put(LIST, list);
  }
  const gave = { restored, spoiled, guards, written: written.get(last) ?? [], wrote: copies.slice(0, -1).flatMap((c) => written.get(c) ?? []) };
  return { ...gave, emptied: await emptyOut(copies, { texts, unread, mine, lists, records: [...records], listed: [...listed], keep: needed, wrote: written }) };
}

/**
 * Remove the records that lists name and the files that only those name from each copy that is written into: the files first,
 * so a record stays while one of its own does, and the next join finds it. When something in any copy leaves it unknown which
 * files are needed, nothing goes from any. A removal that fails is counted and never thrown: no save or open fails for one.
 * @param {Copy[]} copies
 * @param {{ texts: Map<string, Map<Copy, string>>, unread: Set<string>, mine: Set<string>, lists: string[], records: [string, string][], listed: [string, string][], keep: Map<string, Uint8Array>, wrote: Map<Copy, string[]> }} read
 *   records, listed: as the join leaves them, by name; keep: kept files that are to stay whatever names them
 * @returns {Promise<Emptied>}
 */
async function emptyOut(copies, { texts, unread, mine, lists, records, listed, keep, wrote }) {
  const idOf = (/** @type {string} */ name) => name.slice(0, -'.json'.length), goes = (/** @type {string} */ name) => mine.has(idOf(name));
  const into = copies.filter((c) => c.into && !c.taken), here = (/** @type {Copy} */ c) => [...c.names].filter((n) => RECORD.test(`${ORIGINALS}/${n}`) && goes(n));
  /** @type {Emptied} */
  const out = { records: 0, files: 0, waiting: 0, stuck: null, failed: null };
  const waiting = () => new Set(into.flatMap(here)).size;
  if (!waiting()) return out;
  const stay = [...records, ...listed.filter(([n]) => !goes(n))];
  const badList = unread.has(LIST) || lists.some((t) => !emptiedIds(t)?.whole), badRecord = [...unread].find((n) => n !== LIST && n !== IGNORE && !goes(n)) ?? stay.find(([, t]) => !saysItsFiles(parsed(t)))?.[0];
  if (badList) out.stuck = { why: 'list', file: LIST };
  else if (badRecord) out.stuck = { why: 'record', file: badRecord };
  // A save that stopped may have a record still to be put in place, which names a file that is there.
  for (const c of into) if (!out.stuck && await c.fs.read(join(c.root, JOURNAL)).then((/** @type {unknown} */ d) => d != null, () => true)) out.stuck = { why: 'save', file: JOURNAL };
  // Another program may have written a record since the copies were read.
  for (const c of into) if (!out.stuck && !c.alone) {
    const known = new Set([...c.names, ...(wrote.get(c) ?? []).map((p) => basename(p))]), now = await c.fs.list(join(c.root, ORIGINALS)).catch(() => null);
    const fresh = now?.map((/** @type {string} */ p) => basename(p)).find((/** @type {string} */ n) => RECORD.test(`${ORIGINALS}/${n}`) && !known.has(n));
    if (!now || fresh) out.stuck = { why: 'new record', file: fresh ?? '' };
  }
  if (out.stuck) return { ...out, waiting: waiting() };
  const filesOf = (/** @type {[string, string][]} */ of) => of.flatMap(([n, t]) => { const r = parsed(t); return saysItsFiles(r) ? r.files.filter((f) => f.kept).map((f) => ({ record: n, sha256: f.sha256 })) : []; });
  const needed = new Set([...filesOf(stay).map((f) => f.sha256), ...[...keep.keys()].map((n) => keptDigest(`${ORIGINALS}/${n}`))]);
  /** A digest -> the listed records that name it. @type {Map<string, Set<string>>} */
  const by = new Map();
  // Every text a copy had under a listed name, since each may name files of its own.
  for (const { record, sha256 } of filesOf([...listed, ...[...texts].flatMap(([n, of]) => [...of.values()].map((t) => /** @type {[string, string]} */ ([n, t])))].filter(([n]) => goes(n)))) if (!needed.has(sha256)) (by.get(sha256) ?? by.set(sha256, new Set()).get(sha256))?.add(record);
  const gone = new Set();
  for (const c of [...into].reverse()) {
    const left = new Set();
    const take = async (/** @type {string} */ name) => {
      try { await c.remove(join(c.root, ORIGINALS, name)); } catch (err) { out.failed ??= String(/** @type {Error | undefined} */ (err)?.message ?? err); return false; }
      c.names.delete(name);
      c.notes.delete(name);
      gone.add(name);
      return true;
    };
    for (const n of [...c.names]) {
      const names = by.get(keptDigest(`${ORIGINALS}/${n}`) ?? '');
      if (!names) continue;
      if (!await take(n)) for (const r of names) left.add(r);
    }
    for (const n of here(c)) if (!left.has(n)) await take(n);
  }
  const still = new Set(into.flatMap((c) => [...c.names])), went = [...gone].filter((n) => !still.has(n)), count = went.filter((n) => RECORD.test(`${ORIGINALS}/${n}`)).length;
  return { ...out, records: count, files: went.length - count, waiting: waiting() };
}

/** The records of a copy that its own list says are to go and that are there still. @param {ProjectFS} fs @param {string} root @returns {Promise<{ waiting: string[], names: string[] }>} */
export async function waitingIn(fs, root) {
  const text = await fs.read(join(root, ORIGINALS, LIST)).then(toText, () => null);
  const mine = new Set(emptiedIds(text)?.mine ?? []);
  if (!mine.size) return { waiting: [], names: [] };
  const names = await fs.children(join(root, ORIGINALS));
  return { names, waiting: names.filter((n) => RECORD.test(`${ORIGINALS}/${n}`) && mine.has(n.slice(0, -'.json'.length))) };
}

/**
 * Do what is left of an emptying in one copy, whose list is there: null when there is nothing left. It costs one read where there is no list.
 * @param {ProjectFS} fs @param {string} root @param {{ remove?: (path: string) => Promise<void> }} [opts] @returns {Promise<Emptied | null>}
 */
export async function finishEmptied(fs, root, { remove } = {}) {
  const { waiting, names } = await waitingIn(fs, root);
  if (!waiting.length) return null;
  const copy = await originalsIn(fs, root, { paths: names.map((n) => join(root, ORIGINALS, n)), trusted: true, whole: true, ...(remove ? { remove } : {}) });
  return (await joinOriginals([copy])).emptied;
}

/**
 * A project's tree without the emptied records that wait in it, and the files only they name; the same tree when none does.
 * @param {Map<string, Uint8Array>} tree @param {string} root @returns {Promise<Map<string, Uint8Array>>}
 */
export async function withoutEmptied(tree, root) {
  const mem = createMemoryFS(tree, { copies: false });
  return await finishEmptied(mem, root) ? mem.files : tree;
}

/** Why emptied records are still there, and what to do. @param {Emptied} emptied @returns {string} */
export function stuckText({ waiting, stuck, failed }) {
  const many = waiting === 1 ? '1 emptied record is' : `${waiting} emptied records are`, at = stuck && `${ORIGINALS}/${stuck.file}`;
  const why = !stuck ? failed ?? 'a file could not be removed'
    : stuck.why === 'list' ? `${at} is from another version of Stemma or could not be read`
      : stuck.why === 'record' ? `${at} could not be read, so the files it needs are not known`
        : stuck.why === 'save' ? 'a save that stopped is still to be finished' : `another program wrote ${stuck.file ? at : 'there'} meanwhile`;
  return `${many} still in ${ORIGINALS}/: ${why}`;
}
