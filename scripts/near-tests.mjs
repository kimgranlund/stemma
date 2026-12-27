// The unit tests near a change, for scripts/land.mjs: those that import a changed file, by however many steps, those whose text names one, and SCANS.
// It says so where it cannot tell, and then all of them are run (docs/design/delivery.md). Exports: SCANS and near, which reads nothing itself.

import { posix } from 'node:path';

/** What a script names of another file: an import, a require or a URL beside it. */
const NAMES = /(?:\b(?:from|import)\s*\(?|\brequire\s*\(|\bnew\s+URL\s*\()\s*['"](\.{1,2}\/[^'"]+)['"]/g;
/**
 * Tests that read whole folders, or a document by way of a script, so that no import shows what they need. They are near every change: about two seconds.
 * Found by noting every file each test read (delivery.md, 26 December 2026). One that is missing here is left to CI.
 */
export const SCANS = ['about', 'caller', 'gateway', 'icons', 'loosened', 'phraseSuite', 'preview'].map((name) => `test/${name}.test.js`);
const TEST = /^test\/.*\.test\.js$/;

/**
 * @param {Map<string, string>} texts the text of each script and test, by its path in the repository
 * @param {string[]} changed the paths a change touches, also those it takes away
 * @param {(path: string) => boolean} isDoc
 * @returns {{ tests: string[], reached: Set<string>, unseen: string[] }} the test files in order; every script a change reaches; and the changed files, but for
 * documentation, whose tests cannot be told: not a script, gone, or imported by no test
 */
export function near(texts, changed, isDoc) {
  /** @type {Map<string, string[]>} */
  const usedBy = new Map();
  for (const [file, text] of texts) {
    for (const [, to] of text.matchAll(NAMES)) {
      const path = posix.join(posix.dirname(file), to);
      usedBy.set(path, [...(usedBy.get(path) ?? []), file]);
    }
  }
  const from = (/** @type {string} */ path) => {
    const seen = new Set([path]), next = [path];
    for (let at; (at = next.pop());) for (const file of usedBy.get(at) ?? []) if (!seen.has(file)) { seen.add(file); next.push(file); }
    return seen;
  };
  const reached = new Set(changed.flatMap((path) => [...from(path)])), names = changed.map((p) => posix.basename(p));
  const tests = [...texts].filter(([file, text]) => TEST.test(file) && (reached.has(file) || SCANS.includes(file) || names.some((n) => text.includes(n)))).map(([file]) => file).sort();
  const unseen = changed.filter((path) => !isDoc(path) && !(texts.has(path) && [...from(path)].some((f) => TEST.test(f))));
  return { tests, reached, unseen };
}
