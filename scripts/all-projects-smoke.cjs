// A browser check of Download all projects: the Open window downloads one file with every project of an address, and the
// same window at another address, which is another origin with its own storage, takes it back (docs/design/stemma-project-folder.md,
// "All projects in one file"). Needs Playwright's browsers; run on a published build, or on a server that replays so no key
// is needed: npm start -- --replay gateway/replay
//   SMOKE_BROWSER=chromium|webkit|firefox node scripts/all-projects-smoke.cjs [url] [the same page at another origin]
// With unsaved changes nothing is made, and the window says to save first. At the other address the unsaved edits of the
// open font stay, no question comes, and a project of the file opens. Nor does what came of it cover a question about another file. A picture of each window with --picture FILE.

const playwright = require('playwright');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const args = process.argv.slice(2), at = args.indexOf('--picture'), picture = at < 0 ? null : args.splice(at, 2)[1];
const [one = 'http://localhost:5173/', two = one.replace('localhost', '127.0.0.1')] = args;
const engine = /** @type {'chromium' | 'webkit' | 'firefox'} */ (process.env.SMOKE_BROWSER ?? 'chromium');
const fail = (/** @type {string} */ msg) => { console.error('FAIL', msg); process.exitCode = 1; };
const check = (/** @type {unknown} */ cond, /** @type {string} */ msg) => (cond ? console.log('ok', `${engine}: ${msg}`) : fail(`${engine}: ${msg}`));

(async () => {
  if (new URL(one).origin === new URL(two).origin) throw new Error('The two addresses are one origin');
  // Storage in WebKit needs a profile on disk, and it holds nothing of an earlier run.
  const dir = mkdtempSync(join(tmpdir(), 'stemma-all-projects-')), file = join(dir, 'stemma-projects.zip');
  const browser = await playwright[engine].launchPersistentContext(join(dir, 'profile'), { viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  try {
    const asked = /** @type {string[]} */ ([]), stamp = Date.now(), names = ['One', 'Two'].map((n) => `All ${n} ${stamp}`);
    /** A page at an address, and what its Open window shows. @param {string} url */
    const open = async (url) => {
      const page = await browser.newPage();
      page.on('dialog', async (d) => { if (d.type() === 'beforeunload') return d.accept(); asked.push(d.message()); await d.dismiss(); });
      await page.goto(url);
      await page.waitForFunction(() => /** @type {any} */ (window).stemma?.session?.font);
      const part = (/** @type {string} */ act) => page.locator(`[data-act="${act}"]`);
      return {
        page, part,
        show: async () => { await page.click('[data-menu="app"] > summary'); await page.click('[data-act="show-open"]'); },
        said: () => part('open-said').innerText(),
        lines: () => part('all-said').locator('li').allInnerTexts(),
        /** Wait until the window's own line says something else than that it works. */
        done: () => page.waitForFunction(() => !/^(|Working…|Opening…)$/.test(document.querySelector('[data-act="open-said"]')?.textContent ?? '')),
        width: () => page.evaluate(() => { const { font } = /** @type {any} */ (window).stemma.session; return font.glyphs.n.layers[font.masters[0].id].width; }),
        widen: (/** @type {number} */ to) => page.evaluate((w) => /** @type {any} */ (window).stemma.session.tools.edit([{ op: 'setWidth', args: { width: w } }], { why: 'Wider', glyph: 'n' }), to),
      };
    };
    const a = await open(one);
    await a.show();
    check(!await a.part('download-all').isVisible(), 'a browser with no project has no Download all projects');
    await a.part('open-close').click();
    for (const [i, name] of names.entries()) {
      await a.widen(600 + i * 10);
      await a.page.evaluate((n) => /** @type {any} */ (window).stemma.session.files.saveAs({ familyName: n }), name);
    }
    const saved = await a.width();
    await a.widen(777);
    await a.show();
    await a.part('download-all').waitFor();
    const downloads = /** @type {unknown[]} */ ([]);
    a.page.on('download', (d) => downloads.push(d));
    await a.part('download-all').click();
    await a.done();
    check(!downloads.length && /^No file was made\. Save the open font first/.test(await a.said()), `with unsaved changes no file is made: ${await a.said()}`);
    await a.page.evaluate(() => /** @type {any} */ (window).stemma.session.tools.edit([{ op: 'setWidth', args: { width: 610 } }], { why: 'Back', glyph: 'n' }));
    await a.page.evaluate(() => /** @type {any} */ (window).stemma.session.files.save());
    const [got] = await Promise.all([a.page.waitForEvent('download'), a.part('download-all').click()]);
    await got.saveAs(file);
    await a.done();
    check(got.suggestedFilename() === 'stemma-projects.zip' && /^Downloaded stemma-projects\.zip with \d+ projects$/.test(await a.said()), `once saved, one file: ${await a.said()}`);
    const listed = (await a.lines()).join('\n');
    check(names.every((n) => listed.includes(n)), `the window names what is in it: ${JSON.stringify(listed)}`);
    if (picture) await a.page.screenshot({ path: picture });

    const b = await open(two);
    await b.widen(655);
    await b.show();
    const [chooser] = await Promise.all([b.page.waitForEvent('filechooser'), b.part('open-zip').click()]);
    await chooser.setFiles(file);
    await b.done();
    check(/^Brought \d+ projects from stemma-projects\.zip into this browser$/.test(await b.said()), `the other address takes it back: ${await b.said()}`);
    check(!asked.length && await b.width() === 655, `the open font keeps its unsaved edit, and no question came: ${await b.width()}, ${JSON.stringify(asked)}`);
    const row = b.part('projects').locator('[data-project]').filter({ hasText: names[1] });
    await row.waitFor();
    if (picture) await b.page.screenshot({ path: picture.replace(/\.png$/, '-back.png') });
    const [again] = await Promise.all([b.page.waitForEvent('filechooser'), b.part('open-zip').click()]);
    await again.setFiles(file);
    await b.page.waitForFunction(() => /already$/.test(document.querySelector('[data-act="open-said"]')?.textContent ?? ''));
    check(true, `a second time it finds them here: ${await b.said()}`);
    await row.click(); // the question about the unsaved edit is answered with no
    check(asked.length === 1 && await b.width() === 655, 'opening one asks about the unsaved edit first');
    await b.page.reload();
    await b.page.waitForFunction(() => /** @type {any} */ (window).stemma?.session?.font);
    await b.show();
    await row.click();
    await b.page.waitForFunction((n) => /** @type {any} */ (window).stemma.session.font.familyName === n, names[1]);
    check(await b.width() === 610 && saved === 610, `a project of the file opens with its own drawing: ${await b.width()}`);
    await b.part('open-form').waitFor({ state: 'hidden' });
    // Two files picked with the window shut, where the first has to ask: what comes of the second leaves the question on top.
    // The first is of a project made here, so that in WebKit, where runs share their storage, the next run finds the others as they were.
    await b.page.evaluate((n) => /** @type {any} */ (window).stemma.session.files.saveAs({ familyName: n }), `Own ${stamp}`);
    const own = join(dir, 'own.stemma.zip');
    writeFileSync(own, Buffer.from(await b.page.evaluate(async () => { const { files, session } = /** @type {any} */ (window).stemma; return [...(await files.store.exportZip({ projectId: session.files.projectId })).bytes]; })));
    await b.widen(630);
    await b.page.evaluate(() => /** @type {any} */ (window).stemma.session.files.save());
    await b.part('zip-input').setInputFiles(own);
    await b.part('place-cancel').waitFor();
    await b.part('glyphs-input').setInputFiles(file);
    await b.page.waitForFunction(() => /is in this browser already/.test(document.body.innerText)); // the status line, as the window is shut
    const answered = await b.part('place-cancel').click({ timeout: 5000 }).then(() => true, () => false);
    check(answered && !await b.part('open-form').isVisible() && await b.width() === 630, 'a question that is open can still be answered when the file of all projects comes in behind it');
  } finally { await browser.close(); rmSync(dir, { recursive: true, force: true }); }
})().catch((err) => fail(err.message));
