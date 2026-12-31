// A file system that stops part way, for the tests of a save or an import that was cut short, and the locks of several tabs.

/**
 * A file system that stops for good before its step number `at`. A rename over a file takes two, as in the browser
 * (createDirectoryFS in src/store/fs.js): the old file goes, then the new one takes its name. A folder goes file by file.
 * @param {any} fs @param {number} at @param {string[]} [log] each step taken
 */
export function stopping(fs, at, log = []) {
  const step = (/** @type {string} */ what) => { if (log.length >= at) throw new Error('stopped'); log.push(what); };
  return {
    ...fs,
    async write(/** @type {string} */ p, /** @type {any} */ d) { step(`write ${p}`); return fs.write(p, d); },
    async remove(/** @type {string} */ p) { step(`remove ${p}`); return fs.remove(p); },
    async removeTree(/** @type {string} */ p) { for (const f of await fs.list(p)) { step(`remove ${f}`); await fs.remove(f); } },
    async rename(/** @type {string} */ a, /** @type {string} */ b) {
      if (fs.files.has(b)) { step(`clear ${b}`); await fs.remove(b); }
      step(`rename ${b}`);
      return fs.rename(a, b);
    },
  };
}

/**
 * Web Locks as tabs share them: one holder of a name at a time, the others wait, and ifAvailable gets null instead of a
 * wait. asked: each name asked for. A name that its own holder asks for again waits for ever, as in a browser.
 */
export function tabLocks() {
  /** @type {Map<string, Promise<unknown>>} */
  const held = new Map();
  /** @type {string[]} */
  const asked = [];
  return {
    asked, held,
    async request(/** @type {string} */ name, /** @type {any} */ a, /** @type {any} */ b) {
      const fn = b ?? a;
      asked.push(name);
      if (b && a.ifAvailable && held.has(name)) return fn(null);
      while (held.has(name)) await held.get(name);
      const run = Promise.resolve().then(() => fn({ name })), done = run.then(() => {}, () => {}).then(() => { held.delete(name); });
      held.set(name, done);
      return run.finally(() => done);
    },
  };
}
