// A file system that stops part way, for the tests of a save that was cut short.

/**
 * A file system that stops for good before its step number `at`. A rename over a file takes two, as in the browser
 * (createDirectoryFS in src/store/fs.js): the old file goes, then the new one takes its name.
 * @param {any} fs @param {number} at @param {string[]} [log] each step taken
 */
export function stopping(fs, at, log = []) {
  const step = (/** @type {string} */ what) => { if (log.length >= at) throw new Error('stopped'); log.push(what); };
  return {
    ...fs,
    async write(/** @type {string} */ p, /** @type {any} */ d) { step(`write ${p}`); return fs.write(p, d); },
    async remove(/** @type {string} */ p) { step(`remove ${p}`); return fs.remove(p); },
    async rename(/** @type {string} */ a, /** @type {string} */ b) {
      if (fs.files.has(b)) { step(`clear ${b}`); await fs.remove(b); }
      step(`rename ${b}`);
      return fs.rename(a, b);
    },
  };
}
