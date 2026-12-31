#!/usr/bin/env node
// Opening the file of a project that was saved here since: the browser asks before the one here is replaced (#1349,
// docs/design/stemma-project-folder.md, "Opening a project that is here already"). Needs Playwright's browsers; run on a
// published build, or on a server that replays so no key is needed: npm start -- --replay gateway/replay
//   SMOKE_BROWSER=chromium|webkit|firefox node scripts/open-asks-smoke.cjs [url]
// It opens a .stemma.zip through the menu's own file input, widens the n and saves, and opens the same file again: a no
// keeps the wider n, on the page and after a reload, and a yes brings the file's.

const playwright = require('playwright');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const url = process.argv[2] ?? 'http://localhost:5173/';
const engine = /** @type {'chromium' | 'webkit' | 'firefox'} */ (process.env.SMOKE_BROWSER ?? 'chromium');
const fail = (/** @type {string} */ msg) => { console.error('FAIL', msg); process.exitCode = 1; };
const check = (/** @type {unknown} */ cond, /** @type {string} */ msg) => (cond ? console.log('ok', msg) : fail(msg));

(async () => {
  const { createProjectStore } = await import('../src/store/store.js'), { createMemoryFS } = await import('../src/store/fs.js'), { createSampleFont } = await import('../src/data/sampleFont.js');
  const store = createProjectStore(createMemoryFS(), { locks: null });
  const { projectId } = await store.save({ font: { ...createSampleFont(), familyName: `Asks Smoke ${Date.now()}` } });
  // Storage in WebKit needs a profile on disk.
  const profile = mkdtempSync(join(tmpdir(), 'stemma-open-asks-')), file = join(profile, 'Exp.stemma.zip');
  writeFileSync(file, (await store.exportZip({ projectId })).bytes);
  const browser = await playwright[engine].launchPersistentContext(join(profile, 'browser'), {});
  try {
    const page = await browser.newPage(), asked = /** @type {string[]} */ ([]);
    let yes = false;
    // Playwright answers no to a dialog that nothing listens to.
    page.on('dialog', async (d) => { asked.push(d.message()); if (yes) await d.accept(); else await d.dismiss(); });
    const ready = () => page.waitForFunction(() => /** @type {any} */ (window).stemma?.session?.font);
    const width = () => page.evaluate(() => /** @type {any} */ (window).stemma.session.font.glyphs.n.layers['m-light'].width);
    const said = () => page.evaluate(() => document.querySelector('[data-act="open-said"]')?.textContent ?? '');
    /** Pick the file, and wait until the open has ended one way or the other. */
    const open = async () => {
      await page.click('[data-menu="app"] > summary');
      await page.click('[data-act="show-open"]');
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act="open-zip"]')]);
      await chooser.setFiles(file);
      await page.waitForFunction(() => { const d = /** @type {HTMLDialogElement} */ (document.querySelector('[data-act="open-dialog"]')); return !d.open || /^Not opened/.test(document.querySelector('[data-act="open-said"]')?.textContent ?? ''); });
    };
    await page.goto(url);
    await ready();
    await open();
    check(!asked.length && await width() === 560, `${engine}: a project that is not here opens with no question`);
    await page.evaluate(() => /** @type {any} */ (window).stemma.session.tools.edit([{ op: 'setWidth', args: { width: 640 } }], { why: 'Wider', glyph: 'n' }));
    check(await width() === 640, `${engine}: the n is wider`);
    await page.evaluate(() => /** @type {any} */ (window).stemma.session.files.save());

    await open();
    check(asked.length === 1 && /Asks Smoke \d+ in this browser is not the same as the one in Exp\.stemma\.zip\. 1 glyph /.test(asked[0]) && /Last edit here: /.test(asked[0]), `${engine}: the same file asks: ${JSON.stringify(asked)}`);
    check(await width() === 640 && /^Not opened\. .* is as it was\.$/.test(await said()), `${engine}: a no keeps the project, and says so: ${await said()}`);
    await page.reload();
    await ready();
    await page.evaluate((id) => /** @type {any} */ (window).stemma.session.files.open({ project: id, discard: true }), projectId);
    check(await width() === 640, `${engine}: the saved work is there after a reload`);

    yes = true; asked.length = 0;
    await open();
    check(asked.length === 1 && await width() === 560, `${engine}: a yes opens the file`);
    await open();
    check(asked.length === 1 && await width() === 560, `${engine}: and the same file again asks nothing`);
  } finally { await browser.close(); rmSync(profile, { recursive: true, force: true }); }
})().catch((err) => fail(err.stack ?? String(err)));
