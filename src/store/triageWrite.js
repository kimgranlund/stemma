// The words on places (triageWords.js) written into the records of originals/ (docs/design/triage.md, "How it is stored").
// The caller holds the project's lock. No save has to know of a word, so the save token stays as it is.
//
// Exports: writeWords.

import { join, basename, toText } from '../formats/filePaths.js';
import { ORIGINALS, RECORD, emptiedIds, forRecord, isRecord, nameTakenText, parsed, recordFile, takesName, writeRecord } from './originals.js';
import { goesBefore, isMemory, latest } from './triageWords.js';

/** @typedef {import('./triageWords.js').Word} Word */
/** @typedef {import('../core/problemIds.js').ProblemPlace} ProblemPlace */
/**
 * One word to write. record: the id of the record that takes it, or null for a new one that lists its place alone. seen: the
 * word that counted when it was made up, which it goes over.
 * @typedef {{ word: Omit<Word, 't'>, place: ProblemPlace, record: string | null, seen: Word | null }} ToWrite
 */

/** As much of a project's folder (fs.js) as this asks for. @typedef {{ read: (path: string) => Promise<Uint8Array | null>, list: (prefix?: string) => Promise<string[]>, children: (prefix?: string) => Promise<string[]> }} RecordFS */

/** The time of a word that goes over others: now, or just after the last of them when a clock is behind. @param {number} now @param {(Word | null | undefined)[]} before */
const after = (now, before) => new Date(Math.max(now, ...before.map((w) => (Date.parse(w?.t ?? '') || 0) + 1))).toISOString();

/**
 * Write words, each into its record as that is now, changing nothing else in it. A memory goes over no word of the person's
 * that it was not made up from, and is dropped when its record is gone; a person's word gets a record of its own then.
 * @param {RecordFS} fs @param {string} root the project's folder @param {{ words: ToWrite[], now: number }} ask
 * @returns {Promise<{ paths: string[], said: (Word | null)[], refused?: 'later' | 'emptied' }>} paths: the files written; said: each word as it was written, or null;
 *   refused: why nothing was written: 'later', the newest record is of another shape, which may say otherwise; 'emptied', the record of a person's word was emptied meanwhile
 */
export async function writeWords(fs, root, { words, now }) {
  const taken = (await fs.children(root)).find(takesName);
  if (taken) throw new Error(nameTakenText(taken, 'what was said of a place', 'originals/'));
  const read = async (/** @type {string} */ name) => parsed(toText(await fs.read(join(root, ORIGINALS, name)).catch(() => null)));
  const names = (await fs.list(join(root, ORIGINALS))).filter((p) => RECORD.test(p)).map((p) => basename(p)).sort().reverse();
  const emptied = new Set(emptiedIds(toText(await fs.read(join(root, ORIGINALS, 'emptied.json')).catch(() => null)))?.ids ?? []);
  const there = names.filter((n) => !emptied.has(n.slice(0, -'.json'.length)));
  if (words.some(({ word, record }) => record !== null && emptied.has(record) && !isMemory({ ...word, t: '' }))) return { paths: [], said: words.map(() => null), refused: 'emptied' };
  for (const n of there) {
    const r = await read(n);
    if (r === undefined) continue; // a part of one, left by a write that stopped
    if (!isRecord(r)) return { paths: [], said: words.map(() => null), refused: 'later' };
    break;
  }
  /** @type {Map<string | null, number[]>} */
  const byRecord = new Map();
  words.forEach(({ record }, i) => { const at = record !== null && there.includes(`${record}.json`) ? record : null; (byRecord.get(at) ?? byRecord.set(at, []).get(at))?.push(i); });
  /** @type {string[]} */
  const paths = [];
  /** @type {(Word | null)[]} */
  const said = words.map(() => null);
  for (const [id, own] of byRecord) {
    const record = id === null ? null : await read(`${id}.json`);
    if (!record || !isRecord(record)) {
      for (const i of own) {
        const { word, place, seen } = words[i];
        if (isMemory({ ...word, t: '' })) continue;
        said[i] = { ...word, t: after(now, [seen]) };
        paths.push(...await writeRecord(fs, root, recordFile({ now, from: null, files: [], places: [forRecord(place)], morePlaces: 0, settled: [/** @type {Word} */ (said[i])] })));
      }
      continue;
    }
    /** @type {Map<string, Word[]>} */
    const settled = Map.groupBy(record.settled, (/** @type {Word} */ s) => s.id);
    let changed = false;
    for (const i of own) {
      const { word, seen } = words[i], had = latest(settled.get(word.id) ?? []);
      // Another tab may have said something since this one looked.
      if (had && isMemory({ ...word, t: '' }) && !isMemory(had) && (!seen || goesBefore(had, seen))) continue;
      said[i] = { ...word, t: after(now, [seen, had]) };
      settled.set(word.id, [/** @type {Word} */ (said[i])]);
      changed = true;
    }
    if (changed) paths.push(...await writeRecord(fs, root, { name: `${id}.json`, text: `${JSON.stringify({ ...record, settled: [...settled.values()].flat() }, null, 1)}\n` }));
  }
  return { paths, said };
}
