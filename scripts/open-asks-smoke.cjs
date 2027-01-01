#!/usr/bin/env node
// Opening the file of a project that was saved here since: the browser asks before the one here is replaced (#1349,
// docs/design/stemma-project-folder.md, "Opening a project that is here already"). Needs Playwright's browsers; run on a
// published build, or on a server that replays so no key is needed: npm start -- --replay gateway/replay
//   SMOKE_BROWSER=chromium|webkit|firefox node scripts/open-asks-smoke.cjs [url]
// It opens a .stemma.zip through the menu's own file input, widens the n and saves, and opens the same file again. The window
// that asks: Escape and Cancel open nothing, also after a reload; Keep both opens the file as a second project, and both
// are in the list, told apart; Replace brings the file's; and, in Chromium, a linked folder has no Keep both. ⌘K opens nothing meanwhile, and the browser's own question
// never comes. A picture of the window with the argument --picture FILE.

const playwright = require('playwright');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const url = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'http://localhost:5173/';
const picture = process.argv.includes('--picture') ? process.argv[process.argv.indexOf('--picture') + 1] : null;
const engine = /** @type {'chromium' | 'webkit' | 'firefox'} */ (process.env.SMOKE_BROWSER ?? 'chromium');
const fail = (/** @type {string} */ msg) => { console.error('FAIL', msg); process.exitCode = 1; };
const check = (/** @type {unknown} */ cond, /** @type {string} */ msg) => (cond ? console.log('ok', msg) : fail(msg));

(async () => {
  const { createProjectStore } = await import('../src/store/store.js'), { createMemoryFS } = await import('../src/store/fs.js'), { createSampleFont } = await import('../src/data/sampleFont.js');
  const store = createProjectStore(createMemoryFS(), { locks: null });
  const name = `Asks Smoke ${Date.now()}`, { projectId } = await store.save({ font: { ...createSampleFont(), familyName: name } });
  // Storage in WebKit needs a profile on disk.
  const profile = mkdtempSync(join(tmpdir(), 'stemma-open-asks-')), file = join(profile, 'Exp.stemma.zip');
  writeFileSync(file, (await store.exportZip({ projectId })).bytes);
  const browser = await playwright[engine].launchPersistentContext(join(profile, 'browser'), {});
  try {
    const page = await browser.newPage(), native = /** @type {string[]} */ ([]);
    page.on('dialog', async (d) => { native.push(d.message()); await d.dismiss(); });
    const ready = () => page.waitForFunction(() => /** @type {any} */ (window).stemma?.session?.font);
    const width = () => page.evaluate(() => /** @type {any} */ (window).stemma.session.font.glyphs.n.layers['m-light'].width);
    const said = () => page.evaluate(() => document.querySelector('[data-act="open-said"]')?.textContent ?? '');
    // By name: what else this browser has of the address, from an earlier run, does not count.
    const ids = () => page.evaluate(async (n) => (await /** @type {any} */ (window).stemma.session.files.list()).filter((/** @type {{ name: string }} */ p) => p.name === n).map((/** @type {{ id: string }} */ p) => p.id), name);
    const asks = page.locator('[data-act="place-dialog"]'), focused = () => page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.dataset.act ?? '');
    /** Pick the file, and wait until the window asks or the font has landed. Answers the window's words, or null. */
    const open = async () => {
      if (!await page.locator('[data-act="open-dialog"]').isVisible()) { await page.click('[data-menu="app"] > summary'); await page.click('[data-act="show-open"]'); }
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act="open-zip"]')]);
      await chooser.setFiles(file);
      await page.waitForFunction(() => { const [d, a] = ['open', 'place'].map((n) => /** @type {HTMLDialogElement} */ (document.querySelector(`[data-act="${n}-dialog"]`))); return !d.open || a?.open; });
      return await asks.isVisible() ? asks.innerText() : null;
    };
    /** After an answer that opens nothing. */
    const declined = () => page.waitForFunction(() => /^Not opened/.test(document.querySelector('[data-act="open-said"]')?.textContent ?? ''));
    const landed = () => page.waitForFunction(() => !(/** @type {HTMLDialogElement} */ (document.querySelector('[data-act="open-dialog"]')).open));
    const wider = async (/** @type {number} */ to) => { await page.evaluate((w) => /** @type {any} */ (window).stemma.session.tools.edit([{ op: 'setWidth', args: { width: w } }], { why: 'Wider', glyph: 'n' }), to); await page.evaluate(() => /** @type {any} */ (window).stemma.session.files.save()); };
    await page.goto(url);
    await ready();
    check(await open() === null && await width() === 560, `${engine}: a project that is not here opens with no question`);
    await wider(640);
    check(await width() === 640, `${engine}: the n is wider, and saved`);

    const words = await open() ?? '';
    check(/Asks Smoke \d+ in this browser is not the same as the one in Exp\.stemma\.zip\. 1 glyph /.test(words) && /Last edit here: /.test(words), `${engine}: the same file asks: ${JSON.stringify(words)}`);
    const order = await asks.locator('button:visible').evaluateAll((b) => b.map((x) => /** @type {HTMLElement} */ (x).dataset.act).join());
    check(order === 'place-both,place-replace,place-cancel' && await focused() === 'place-both', `${engine}: Keep both is first and has the focus: ${order}, ${await focused()}`);
    if (picture) await page.screenshot({ path: picture });
    await page.keyboard.press('Meta+k'); await page.keyboard.press('Control+k');
    check(await page.locator('dialog:modal').count() === 2 && await asks.isVisible(), `${engine}: ⌘K opens nothing meanwhile`);
    await page.keyboard.press('Escape');
    await declined();
    check(!await asks.isVisible() && await width() === 640 && / is as it was\.$/.test(await said()), `${engine}: Escape keeps the project, and says so: ${await said()}`);
    // Safari gives a clicked button no focus, so there it goes back to the window that had it.
    check(await focused() === (engine === 'webkit' ? 'open-dialog' : 'open-zip'), `${engine}: the focus is back in the Open window: ${await focused()}`);
    await open();
    await page.click('[data-act="place-cancel"]');
    await declined();
    check(await width() === 640 && (await ids()).length === 1, `${engine}: so does Cancel: ${await width()}, ${(await ids()).length} projects`);
    await page.reload();
    await ready();
    await page.evaluate((id) => /** @type {any} */ (window).stemma.session.files.open({ project: id, discard: true }), projectId);
    check(await width() === 640, `${engine}: the saved work is there after a reload`);

    await open();
    await page.keyboard.press('Enter');
    await landed();
    const both = await ids(), copy = both.find((/** @type {string} */ i) => i !== projectId);
    check(both.length === 2 && await width() === 560, `${engine}: Keep both opens the file as another project`);
    await wider(700);
    await page.click('[data-menu="app"] > summary'); await page.click('[data-act="show-open"]');
    const listed = page.locator('[data-act="projects"] [data-project]').filter({ hasText: name });
    await listed.nth(1).waitFor();
    const rows = await listed.allInnerTexts();
    check(new Set(rows.map((x) => x.replace(/ \(open\)$/, ''))).size === 2 && rows.every((x) => /\(made /.test(x)), `${engine}: the list tells the two apart: ${JSON.stringify(rows)}`);
    await page.click(`[data-act="projects"] [data-project="${projectId}"]`);
    await landed();
    check(await width() === 640, `${engine}: the first has its own work`);
    await page.reload();
    await ready();
    await page.evaluate((id) => /** @type {any} */ (window).stemma.session.files.open({ project: id, discard: true }), copy);
    check(await width() === 700, `${engine}: and the second its own, after a reload`);

    check(await open() !== null, `${engine}: the file asks about the first again`);
    await page.click('[data-act="place-replace"]');
    await landed();
    check(await width() === 560 && (await ids()).length === 2, `${engine}: Replace opens the file in place of the first`);
    check(await open() === null && await width() === 560, `${engine}: and the same file again asks nothing`);
    if (engine === 'chromium') {
      // A folder that stays linked. No test can answer the browser's folder picker, so it gives a folder of the page's own storage.
      const { unzipTree } = await import('../src/store/zip.js');
      const files = [...await unzipTree((await store.exportZip({ projectId })).bytes)].map(([p, d]) => [p.slice(p.indexOf('/') + 1), new TextDecoder().decode(d)]);
      await page.evaluate(async (all) => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Linked.stemma', { create: true });
        for (const [path, text] of all) {
          const names = path.split('/'), last = /** @type {string} */ (names.pop());
          let dir = folder;
          for (const n of names) dir = await dir.getDirectoryHandle(n, { create: true });
          const out = await (await dir.getFileHandle(last, { create: true })).createWritable();
          await out.write(text); await out.close();
        }
        Object.assign(window, { showDirectoryPicker: async () => folder });
      }, files);
      await wider(720);
      await page.click('[data-menu="app"] > summary'); await page.click('[data-act="show-open"]'); await page.click('[data-act="open-folder"]');
      await asks.waitFor();
      const text = await asks.innerText(), buttons = await asks.locator('button:visible').evaluateAll((b) => b.map((x) => /** @type {HTMLElement} */ (x).dataset.act).join());
      check(buttons === 'place-replace,place-cancel' && await focused() === 'place-cancel' && /A linked folder has no Keep both/.test(text), `${engine}: a linked folder has no Keep both, and Cancel has the focus: ${buttons}, ${await focused()}`);
      if (picture) await page.screenshot({ path: picture.replace(/\.png$/, '-linked.png') });
      await page.click('[data-act="place-cancel"]');
      await declined();
      check(await width() === 720, `${engine}: and Cancel keeps the project`);
    }
    check(!native.length, `${engine}: the browser's own question never came: ${JSON.stringify(native)}`);
  } finally { await browser.close(); rmSync(profile, { recursive: true, force: true }); }
})().catch((err) => fail(err.stack ?? String(err)));
